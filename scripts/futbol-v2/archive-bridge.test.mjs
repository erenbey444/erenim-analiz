// Synthetic matching evidence only. No application fixtures or network calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildArchiveBridge,identityKey,reconcileOpenHistory } from '../../server/futbol-v2/archive-bridge.mjs';
import { alternativeForecast,MODEL_CANDIDATES } from '../../server/futbol-v2/alternative-models.mjs';
const archive=[
  {sourceRow:1,league:'İngiltere Premier Lig',date:'2026-08-01',home:'Alpha',away:'Beta',homeGoals:1,awayGoals:0},
  {sourceRow:2,league:'İngiltere Premier Lig',date:'2026-08-08',home:'Gamma',away:'Alpha',homeGoals:0,awayGoals:2},
  {sourceRow:3,league:'İngiltere Premier Lig',date:'2026-08-15',home:'Beta',away:'Gamma',homeGoals:1,awayGoals:1},
  {sourceRow:4,league:'İngiltere Premier Lig',date:'2025-01-01',home:'Alpha',away:'Beta',homeGoals:2,awayGoals:1},
  {sourceRow:5,league:'İngiltere Premier Lig',date:'2025-01-02',home:'Unknown',away:'Alpha',homeGoals:0,awayGoals:1}
];
const current=archive.slice(0,3).map((r,i)=>({...r,id:`football-data:${i}`,provider:'football-data',leagueCode:'PL',leagueId:2021,league:'Premier League',status:'FT',home:r.home+' FC',away:r.away+' FC',homeId:{Alpha:1,Beta:2,Gamma:3}[r.home],awayId:{Alpha:1,Beta:2,Gamma:3}[r.away]}));
test('archive bridge requires two dates and opponents, de-duplicates overlap, preserves unresolved identity',()=>{
  const bridge=buildArchiveBridge(archive,current,{asOf:'2026-12-06'});
  assert.equal(bridge.leagues[0].mappedTeams,3);assert.equal(bridge.leagues[0].overlap,3);
  const linked=bridge.rows.find(r=>r.sourceRow===4),unknown=bridge.rows.find(r=>r.sourceRow===5);
  assert.equal(linked.homeId,1);assert.equal(linked.awayId,2);assert.equal(linked.sourceProvider,'archive');
  assert.equal(unknown.identityValidated,false);assert.ok(String(unknown.homeId).startsWith('archive:'));
  const one=buildArchiveBridge(archive,current.slice(0,1),{asOf:'2026-12-06'});assert.equal(one.leagues[0].mappedTeams,0);
});
test('future source rows cannot influence identity mapping or cutoff',()=>{
  const a=buildArchiveBridge(archive,current,{asOf:'2026-12-06'}),b=buildArchiveBridge([...archive,{...archive[0],date:'2027-01-01'}],current,{asOf:'2026-12-06'});
  assert.equal(a.id,b.id);assert.equal(a.cutoff,b.cutoff);
  assert.notEqual(identityKey('Alpha U21'),identityKey('Alpha'));
});
test('all candidate models use only prior results and return normalized probabilities',()=>{
  const fixture={provider:'football-data',leagueId:1,homeId:1,awayId:2,home:'A',away:'B',date:'2026-12-06'};
  const history=Array.from({length:150},(_,i)=>({...fixture,date:new Date(Date.UTC(2026,6,i+1)).toISOString().slice(0,10),homeGoals:i%3,awayGoals:i%2}));
  for(const candidate of MODEL_CANDIDATES){const raw={home:.5,draw:.3,away:.2};const p=alternativeForecast(fixture,history,candidate,raw),q=alternativeForecast(fixture,[...history,{...fixture,homeGoals:20,awayGoals:0}],candidate,raw);assert.deepEqual(p,q);assert.ok(p.every(n=>n>=0&&n<=1));assert.ok(Math.abs(p.reduce((a,b)=>a+b,0)-1)<1e-12);}
});
test('open supplement needs score/date evidence and refuses contradictory source results',()=>{
  const open=current.map((r,i)=>({...r,id:`open:${i}`,provider:'openfootball',leagueCode:'en.1'}));
  const extra={...open[0],id:'open:extra',date:'2025-01-01'};
  const accepted=reconcileOpenHistory([...open,extra],current,{asOf:'2026-12-06',proofCutoff:'2026-09-15'});
  assert.equal(accepted.rows.length,1);assert.equal(accepted.rows[0].sourceProvider,'openfootball');
  const conflicting=reconcileOpenHistory([{...open[0],homeGoals:10},...open.slice(1),extra],current,{asOf:'2026-12-06',proofCutoff:'2026-09-15'});
  assert.equal(conflicting.rows.length,0);assert.equal(conflicting.reports[0].conflicts,1);
});
