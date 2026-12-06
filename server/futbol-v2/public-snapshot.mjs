import {publicMatch} from './public-release.mjs';
import {istanbulDate} from './providers.mjs';
import {publicationMatchKey} from './publication-key.mjs';
export const SNAPSHOT_SCHEMA='erenim-public-v2.1';
export async function buildPublicSnapshot(service,now=Date.now()){
  service.refreshFixtures();await service.bridge();
  const start=istanbulDate(now),until=istanbulDate(now+7*86400000),byMatch=new Map();
  const eligibleLeagues=new Set(service.modelReports().filter(r=>r.scope.provider==='pitchapi').map(r=>r.scope.leagueId));
  const nativeNames=new Set(service.modelReports().filter(r=>r.scope.provider==='pitchapi'&&r.eligible).map(r=>r.scope.league));
  const nativeForCode={PL:'Premier League',PD:'LaLiga',SA:'Serie A',BL1:'Bundesliga',FL1:'Ligue 1',DED:'Eredivisie',PPL:'Liga Portugal'};
  // A league uses one source, instead of guessing cross-provider team identities or duplicating fixtures.
  const replacedCodes=new Set(Object.entries(nativeForCode).filter(([,name])=>nativeNames.has(name)).map(([code])=>code));
  for(const fixture of [...service.fixtures.values()].filter(f=>(f.provider==='football-data'&&!replacedCodes.has(f.leagueCode)||f.provider==='pitchapi'&&eligibleLeagues.has(f.leagueId))&&f.date>=start&&f.date<until).sort((a,b)=>(a.kickoff??'').localeCompare(b.kickoff??'')).slice(0,600)){
    const {analysis}=await service.analysis(fixture.id),match=publicMatch(fixture,analysis,now),key=publicationMatchKey(fixture),prior=byMatch.get(key);
    if(!prior||match.approved&&!prior.approved)byMatch.set(key,match);
  }
  const matches=[...byMatch.values()].slice(0,300);
  const models=service.modelReports().map(r=>({id:r.id,provider:r.scope.provider,league:r.scope.league,model:r.selectedModel,testCount:r.testCount,calibrationCount:r.calibrationCount,eligible:r.eligible,reasons:r.reasons,logLoss:r.calibrated.logLoss,baselineLogLoss:r.baseline.logLoss,brier:r.calibrated.brier,baselineBrier:r.baseline.brier,ece:r.calibrated.ece,lower95:r.lower95,testStart:r.testStart,testEnd:r.testEnd,checks:r.checks??[]}));
  const momentumById=new Map();
  const records=[...service.store.events('pitch-momentum',200),...service.store.events('pitch-details',200).filter(e=>e.details?.momentum?.points?.length).map(e=>({...e,points:e.details.momentum.points,fetchedAt:e.createdAt}))].sort((a,b)=>Date.parse(b.fetchedAt)-Date.parse(a.fetchedAt));
  for(const e of records){if(momentumById.has(e.fixtureId)||now-Date.parse(e.fetchedAt)>86400000||Date.parse(e.fetchedAt)>now)continue;const fixture=service.fixtures.get(e.fixtureId);if(!fixture)continue;const points=(e.points??[]).filter(p=>Number.isFinite(p.minute)&&p.minute>=0&&p.minute<=130&&Number.isFinite(p.value)&&Math.abs(p.value)<=100).slice(0,400).map(p=>({minute:p.minute,value:p.value}));if(!points.length)continue;momentumById.set(e.fixtureId,{id:e.fixtureId,home:fixture.home,away:fixture.away,points,fetchedAt:e.fetchedAt,live:Number.isFinite(Date.parse(e.sourceAt))&&now-Date.parse(e.sourceAt)>=0&&now-Date.parse(e.sourceAt)<=90000&&now-Date.parse(e.fetchedAt)<=90000});}
  const momentumMatches=[...momentumById.values()].slice(0,12);
  const snapshot={schema:SNAPSHOT_SCHEMA,generatedAt:new Date(now).toISOString(),matches,models,radar:{eligible:false,momentumMatches,reasons:service.radarOverview().reasons,requirements:service.radarOverview().requirements},scoreFeed:null};
  validatePublicSnapshot(snapshot);
  const serialized=JSON.stringify(snapshot);
  for(const [key,value]of Object.entries(service.env))if(/KEY|TOKEN|SECRET/.test(key)&&typeof value==='string'&&value.length>12&&serialized.includes(value))throw new Error('Yayın verisinde özel değer tespit edildi; aktarım engellendi.');
  return snapshot;
}
export function validatePublicSnapshot(snapshot){
  if(snapshot?.schema!==SNAPSHOT_SCHEMA||!Number.isFinite(Date.parse(snapshot.generatedAt))||!Array.isArray(snapshot.matches)||snapshot.matches.length>300||!Array.isArray(snapshot.models)||!snapshot.radar||snapshot.radar.eligible!==false)throw new Error('Kamusal veri şeması geçersiz.');
  const text=JSON.stringify(snapshot);if(Buffer.byteLength(text)>1500000||/"(?:token|secret|settings|env|details|rawStats|homeForm|outbox)"\s*:/i.test(text))throw new Error('Kamusal veri boyutu veya alanları uygun değil.');
  for(const m of snapshot.matches){if(!m.id||typeof m.home!=='string'||typeof m.away!=='string'||!m.date||!Array.isArray(m.missing))throw new Error('Kamusal maç alanları geçersiz.');if(m.probability&&(!m.approved||!m.expiresAt||!['home','draw','away'].every(k=>Number.isFinite(m.probability[k])&&m.probability[k]>=0&&m.probability[k]<=1)||Math.abs(Object.values(m.probability).reduce((a,b)=>a+b,0)-1)>.00001))throw new Error('Doğrulanmamış kamusal olasılık.');}
  return snapshot;
}
export function currentPublicSnapshot(snapshot,now=Date.now()){
  validatePublicSnapshot(snapshot);const age=now-Date.parse(snapshot.generatedAt),stale=age<0||age>1800000;
  return {...snapshot,stale,matches:snapshot.matches.map(m=>m.probability&&(stale||Date.parse(m.expiresAt)<=now)?{...m,approved:false,probability:null,missing:['Güncellik süresi doldu; yeniden doğrulama bekleniyor.']}:m)};
}
