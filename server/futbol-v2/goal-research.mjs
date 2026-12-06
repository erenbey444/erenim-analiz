import{createHash}from'node:crypto';
const sigmoid=z=>1/(1+Math.exp(-Math.max(-30,Math.min(30,z)))),logit=p=>Math.log(p/(1-p));
export function historicalGoalWindows(fixture,shots,events){
  if(!Array.isArray(shots?.periods)||shots.periods.length<2||!Array.isArray(events?.events))return [];
  const goals=events.events.filter(e=>e.event_type==='goal');
  if(goals.length!==fixture.homeGoals+fixture.awayGoals)return [];
  const all=shots.periods.flatMap(p=>p.shots??[]);
  if(!all.length||all.some(s=>!Number.isFinite(s.expected_goals)||s.expected_goals<0||s.expected_goals>1||!Number.isInteger(s.minute)))return [];
  const samples=[];
  for(const minute of [10,15,20,25,30,35,40,55,60,65,70,75,80]){
    // A shot in the same minute is deliberately excluded: its second-level order is unknown.
    const recent=all.filter(s=>s.minute>=minute-5&&s.minute<minute);
    const y=Number(goals.some(g=>g.minute+(g.minute_added??0)>minute&&g.minute+(g.minute_added??0)<=minute+5));
    samples.push({fixtureId:fixture.id,date:fixture.date,minute,x:[recent.length/5,recent.filter(s=>s.is_on_target===true).length/3,recent.reduce((n,s)=>n+s.expected_goals,0)/.5],y,corners:null});
  }
  return samples;
}
function metrics(samples,fn){if(!samples.length)return {logLoss:null,brier:null,ece:null};const bins=Array.from({length:10},()=>[]);let ll=0,brier=0;for(const s of samples){const p=Math.max(1e-9,Math.min(1-1e-9,fn(s)));ll-=s.y*Math.log(p)+(1-s.y)*Math.log(1-p);brier+=(p-s.y)**2;bins[Math.min(9,Math.floor(p*10))].push({p,y:s.y});}const ece=bins.reduce((n,b)=>n+(b.length?Math.abs(b.reduce((a,s)=>a+s.p-s.y,0))/samples.length:0),0);return {logLoss:ll/samples.length,brier:brier/samples.length,ece};}
export function trainGoalResearch(rows){
  const groups=new Map();for(const row of rows){const g=groups.get(row.fixtureId)??[];g.push(row);groups.set(row.fixtureId,g);}
  const matches=[...groups.values()].sort((a,b)=>a[0].date.localeCompare(b[0].date)||a[0].fixtureId.localeCompare(b[0].fixtureId));
  const first=Math.floor(matches.length*.4),second=Math.floor(matches.length*.65),train=matches.slice(0,first).flat(),cal=matches.slice(first,second).flat(),test=matches.slice(second).flat();
  const base=(train.reduce((n,s)=>n+s.y,0)+1)/(train.length+2),beta=[logit(base),0,0,0];
  if(train.length)for(let iteration=0;iteration<350;iteration++){const grad=[0,0,0,0];for(const s of train){const x=[1,...s.x],p=sigmoid(x.reduce((n,v,i)=>n+v*beta[i],0));for(let i=0;i<4;i++)grad[i]+=(p-s.y)*x[i];}for(let i=0;i<4;i++)beta[i]-=.2*(grad[i]/train.length+(i?.01*beta[i]:0));}
  let parameters={temperature:1,bias:0},best=Infinity;
  const predict=(s,p=parameters)=>sigmoid(beta.reduce((n,v,i)=>n+v*(i?s.x[i-1]:1),0)/p.temperature+p.bias);
  for(const temperature of [.75,1,1.5,2])for(const bias of [-.25,0,.25]){const p={temperature,bias},m=metrics(cal,s=>predict(s,p));if(m.logLoss!==null&&m.logLoss<best){best=m.logLoss;parameters=p;}}
  const model=metrics(test,s=>predict(s)),baseline=metrics(test,()=>base),loss=(p,y)=>-(y*Math.log(Math.max(1e-9,p))+(1-y)*Math.log(Math.max(1e-9,1-p)));
  const deltas=matches.slice(second).map(g=>g.reduce((n,s)=>n+loss(base,s.y)-loss(predict(s),s.y),0)/g.length),mean=deltas.length?deltas.reduce((a,b)=>a+b,0)/deltas.length:0;
  const variance=deltas.length>1?deltas.reduce((n,v)=>n+(v-mean)**2,0)/(deltas.length-1):null,lower95=variance===null?null:mean-1.96*Math.sqrt(variance/deltas.length);
  const researchReasons=[];if(first<60)researchReasons.push('En az 60 eğitim maçı gerekli.');if(second-first<60)researchReasons.push('En az 60 ayrı kalibrasyon maçı gerekli.');if(matches.length-second<100)researchReasons.push('En az 100 bağımsız test maçı gerekli.');if(new Set(test.map(s=>s.date.slice(0,7))).size<3)researchReasons.push('Test dönemi en az 3 ay olmalı.');if(!(lower95>0))researchReasons.push('Maç bazında güven aralığı taban modelden iyileşmeyi doğrulamadı.');if(!(model.brier!==null&&model.brier<=baseline.brier))researchReasons.push('Brier tabanı geçmedi.');if(!(model.ece!==null&&model.ece<=.1))researchReasons.push('Kalibrasyon hatası %10 koşulunu geçmedi.');
  return {version:'shot-xg-logistic-research-v1',datasetHash:createHash('sha256').update(JSON.stringify(rows)).digest('hex'),matches:matches.length,trainMatches:first,calibrationMatches:second-first,testMatches:matches.length-second,windows:rows.length,parameters,beta,model,baseline,lower95,researchEligible:!researchReasons.length,researchReasons,publishEligible:false,calibrated:false,reasons:['Bu çalışma yalnız şut/xG araştırmasıdır. Geçmiş korner zaman serisi ve canlı özellik sözleşmesinin eşdeğerliği doğrulanmadığı için Radar yayınına kayıt edilmedi.']};
}
