import {validationChecks} from './validation-checks.mjs';
import { createHash } from 'node:crypto';
import { analyzeFixture, MODEL_VERSION } from './model.mjs';
import { alternativeForecast, candidateForecasts, MODEL_CANDIDATES, ALTERNATIVE_VERSION } from './alternative-models.mjs';
export const VALIDATION_POLICY = 'temporal-calibration-v1';
const mean = values => values.length ? values.reduce((a,b)=>a+b,0)/values.length : null;
const loss = (p,y) => -Math.log(Math.max(1e-12,p[y]));
export function calibrateProbabilities(p, { temperature, weight }, baseline) {
  if(![.75,1,1.25,1.5,2].includes(temperature) || ![0,.25,.5,.75,1].includes(weight) || p.length!==3 || baseline.length!==3 || [...p,...baseline].some(n=>!Number.isFinite(n)||n<0||n>1)) throw new Error('Kalibrasyon parametreleri geçersiz.');
  const powered=p.map(n=>Math.max(1e-12,n)**(1/temperature)), sum=powered.reduce((a,b)=>a+b,0);
  const mixed=powered.map((n,i)=>weight*n/sum+(1-weight)*baseline[i]), total=mixed.reduce((a,b)=>a+b,0);
  return mixed.map(n=>n/total);
}
export function probabilityMetrics(samples, predict) {
  if(!samples.length)return {count:0,logLoss:null,brier:null,accuracy:null,ece:null,bins:[]};
  const bins=Array.from({length:10},()=>({count:0,confidence:0,correct:0}));
  let ll=0,brier=0,correct=0;
  for(const s of samples){const p=predict(s), top=p.indexOf(Math.max(...p)), confidence=p[top], hit=Number(top===s.y);ll+=loss(p,s.y);brier+=p.reduce((a,n,i)=>a+(n-Number(i===s.y))**2,0);correct+=hit;const bin=bins[Math.min(9,Math.floor(confidence*10))];bin.count++;bin.confidence+=confidence;bin.correct+=hit;}
  const output=bins.map((b,i)=>({from:i/10,count:b.count,confidence:b.count?b.confidence/b.count:null,accuracy:b.count?b.correct/b.count:null}));
  return {count:samples.length,logLoss:ll/samples.length,brier:brier/samples.length,accuracy:correct/samples.length,ece:output.reduce((a,b)=>a+(b.count?Math.abs(b.confidence-b.accuracy)*b.count/samples.length:0),0),bins:output};
}
export function temporalCalibration(samples,{boundaryDate}={}) {
  const sorted=[...samples].sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
  const boundary=boundaryDate??sorted[Math.floor(sorted.length*.5)]?.date;
  const calibration=sorted.filter(s=>s.date<boundary), test=sorted.filter(s=>s.date>=boundary);
  let parameters={temperature:1,weight:1}, best=Infinity;
  for(const temperature of [.75,1,1.25,1.5,2])for(const weight of [0,.25,.5,.75,1]){
    const candidate={temperature,weight}, metric=probabilityMetrics(calibration,s=>calibrateProbabilities(s.p,candidate,s.baseline));
    if(metric.logLoss!==null && metric.logLoss<best){best=metric.logLoss;parameters=candidate;}
  }
  const raw=probabilityMetrics(test,s=>s.p), baseline=probabilityMetrics(test,s=>s.baseline), calibrated=probabilityMetrics(test,s=>calibrateProbabilities(s.p,parameters,s.baseline));
  const deltas=test.map(s=>loss(s.baseline,s.y)-loss(calibrateProbabilities(s.p,parameters,s.baseline),s.y));
  const improvement=mean(deltas), variance=deltas.length>1?deltas.reduce((a,n)=>a+(n-improvement)**2,0)/(deltas.length-1):null;
  const lower95=variance===null?null:improvement-1.96*Math.sqrt(variance/deltas.length);
  const reasons=[];
  if(calibration.length<60)reasons.push('En az 60 zaman sıralı kalibrasyon örneği gerekli.');
  if(test.length<100)reasons.push('En az 100 bağımsız test maçı gerekli.');
  if(new Set(test.map(s=>s.date.slice(0,7))).size<3)reasons.push('Test dönemi en az 3 takvim ayını kapsamalı.');
  if(!(lower95>0))reasons.push('Lig taban modeline karşı log-loss iyileşmesi yeterince güçlü değil (yaklaşık %95 alt sınır).');
  if(!(calibrated.brier<=baseline.brier))reasons.push('Brier skoru lig tabanından iyi değil.');
  if(!(calibrated.ece!==null && calibrated.ece<=.1))reasons.push('Kalibrasyon hatası %10 sınırını geçiyor veya ölçülemiyor.');
  return {testMonths:new Set(test.map(s=>s.date.slice(0,7))).size,parameters,selectionLogLoss:Number.isFinite(best)?best:null,calibrationCount:calibration.length,testCount:test.length,calibrationEnd:calibration.at(-1)?.date??null,testStart:test[0]?.date??null,testEnd:test.at(-1)?.date??null,raw,baseline,calibrated,improvement,lower95,reasons,eligible:reasons.length===0,uncertaintyNote:'Normal yaklaşım aralığı keşifseldir; maçların bağımsızlığını veya gelecekteki başarıyı garanti etmez.'};
}
export function validateLeague(input, { asOf, scope, bridgeCutoff=null }) {
  const groups=new Map();let excluded=0;
  for(const row of input){
    if(!row.date || row.date>=asOf || !Number.isInteger(row.homeGoals)||!Number.isInteger(row.awayGoals)||row.homeGoals<0||row.awayGoals<0||row.home===row.away){excluded++;continue;}
    const key=JSON.stringify([row.date,row.homeId??row.home,row.awayId??row.away]);const group=groups.get(key)??[];group.push(row);groups.set(key,group);
  }
  const clean=[];for(const group of groups.values()){if(new Set(group.map(r=>`${r.homeGoals}:${r.awayGoals}`)).size!==1){excluded+=group.length;continue;}clean.push(group[0]);excluded+=group.length-1;}
  const rows=clean.sort((a,b)=>a.date.localeCompare(b.date)).map(r=>({...r,_dayNumber:Date.parse(r.date)/86400000})), samples=[];
  for(const r of rows.slice(bridgeCutoff?-800:-400)){
    if(r.sourceProvider==='archive'&&!r.identityValidated)continue;
    const prior=rows.filter(p=>p.date<r.date).slice(-1800), id=r.id??`archive:${r.sourceRow}`;
    const result=analyzeFixture({...r,id,status:'NS'},prior,Date.parse(r.date),{compact:true});if(!result.prediction)continue;
    const counts=[1,1,1];for(const p of prior)counts[p.homeGoals>p.awayGoals?0:p.homeGoals===p.awayGoals?1:2]++;
    const fixture={...r,status:'NS'},variants=candidateForecasts(fixture,prior,result.prediction);
    if(Object.values(variants).some(p=>!p))continue;
    samples.push({id,date:r.date,p:variants.poisson,variants,baseline:counts.map(n=>n/(prior.length+3)),y:r.homeGoals>r.awayGoals?0:r.homeGoals===r.awayGoals?1:2});
  }
  const boundaryDate=bridgeCutoff?new Date(Date.parse(bridgeCutoff)+86400000).toISOString().slice(0,10):undefined;
  const comparisons=MODEL_CANDIDATES.map(name=>({name,...temporalCalibration(samples.map(s=>({...s,p:s.variants[name]})),{boundaryDate})}));
  const selected=[...comparisons].sort((a,b)=>(a.selectionLogLoss??Infinity)-(b.selectionLogLoss??Infinity))[0];
  const {name:selectedModel,...result}=selected;
  const datasetHash=createHash('sha256').update(JSON.stringify(rows.map(r=>[r.id??r.sourceRow,r.date,r.homeId??r.home,r.awayId??r.away,r.homeGoals,r.awayGoals]))).digest('hex');
  const id=createHash('sha256').update(JSON.stringify({policy:VALIDATION_POLICY,model:MODEL_VERSION,alternativeVersion:ALTERNATIVE_VERSION,selectedModel,scope,datasetHash,parameters:result.parameters})).digest('hex');
  const report={id,policy:VALIDATION_POLICY,baseModel:MODEL_VERSION,alternativeVersion:ALTERNATIVE_VERSION,selectedModel,comparisons,bridgeCutoff,scope,datasetHash,asOf,generatedAt:new Date().toISOString(),rows:rows.length,excluded,samples:samples.length,...result,eligible:['football-data','pitchapi'].includes(scope.provider) && result.eligible};return {...report,checks:validationChecks(report)};
}
export function applyValidation(analysis, fixture, history, report, now=Date.now()) {
  const compatible=report?.policy===VALIDATION_POLICY && report.baseModel===MODEL_VERSION && report.alternativeVersion===ALTERNATIVE_VERSION && report.scope.provider===fixture.provider && report.scope.leagueId===fixture.leagueId && (!report.scope.bridgeId||history.filter(r=>r.sourceProvider==='archive').every(r=>r.bridgeId===report.scope.bridgeId)) && report.testEnd<fixture.date && report.calibrationEnd<fixture.date && Date.parse(report.generatedAt)<=now && now-Date.parse(report.generatedAt)<30*86400000 && report.calibrationCount>=60;
  if(!compatible || !analysis.prediction || analysis.missing.length!==1)return analysis;
  const valid=report.eligible===true && report.testCount>=100 && report.lower95>0;
  const rows=history.filter(r=>r.provider===fixture.provider && r.leagueId===fixture.leagueId && r.date<fixture.date), counts=[1,1,1];for(const r of rows)counts[r.homeGoals>r.awayGoals?0:r.homeGoals===r.awayGoals?1:2]++;
  const p=alternativeForecast(fixture,history,report.selectedModel??'poisson',analysis.prediction);if(!p)return analysis;
  const [home,draw,away]=calibrateProbabilities(p,report.parameters,counts.map(n=>n/(rows.length+3)));
  return {...analysis,model:`${MODEL_VERSION}:${report.selectedModel}:${report.id.slice(0,12)}`,validationId:report.id,publishEligible:valid,status:valid?'validated':'research',missing:valid?[]:['Kalibrasyon uygulandı; bağımsız yayın koşulları henüz geçilmedi.',...report.reasons],prediction:{...analysis.prediction,home,draw,away,disclaimer:valid?'Yalnız 1X2 dağılımı geçmiş zaman testinde kalibre edildi; diğer pazarlar ham Poisson araştırma hesabıdır. Garanti değildir.':`Deneysel ${report.selectedModel} modeli: kalibrasyon geçmiş blokta seçildi; yayın koşulları geçilmedi. Diğer pazarlar ham Poisson araştırma hesabıdır.`}};
}
