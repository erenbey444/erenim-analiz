// Synthetic contract responses only. No real provider requests or Telegram sends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LocalStore } from '../../server/futbol-v2/store.mjs';
import { FootballData,normalizeFootballData } from '../../server/futbol-v2/football-data.mjs';
import { validateSecret,saveSecret } from '../../server/futbol-v2/secrets.mjs';
import { analyzeFixture } from '../../server/futbol-v2/model.mjs';
import { FootballService } from '../../server/futbol-v2/service.mjs';
import { istanbulDate } from '../../server/futbol-v2/providers.mjs';
const row={id:1,competition:{id:2,code:'PL',name:'Test'},homeTeam:{id:3,name:'A'},awayTeam:{id:4,name:'B'},utcDate:'2026-12-06T22:30:00Z',status:'FINISHED',score:{duration:'REGULAR',fullTime:{home:0,away:1}}};
test('football-data normalizes UTC dates and preserves absent/extra-time scores',()=>{
  const f=normalizeFootballData(row,'2027-01-01T00:00:00Z');assert.equal(f.date,'2026-12-07');assert.equal(f.homeGoals,0);assert.equal(f.sourceAt,null);
  assert.equal(normalizeFootballData(row,'2026-12-06T00:00:00Z').homeGoals,null);
  assert.equal(normalizeFootballData({...row,score:{duration:'EXTRA_TIME',fullTime:{home:3,away:2}}}).homeGoals,null);
  assert.equal(normalizeFootballData({...row,homeTeam:{name:'A'}}),null);
});
test('football-data shares concurrent requests, caches and respects minute quota',async t=>{
  const store=new LocalStore(':memory:');t.after(()=>store.close());let calls=0;
  const provider=new FootballData(store,{env:{FOOTBALL_V2_FOOTBALL_DATA_KEY:'TEST'},fetcher:async()=>{calls++;return{ok:true,json:async()=>({matches:[row]})};}});
  await Promise.all([provider.fixtures('2026-12-07'),provider.fixtures('2026-12-07')]);assert.equal(calls,1);
  for(let i=0;i<7;i++)store.event('football-data-request',{});
  await assert.rejects(provider.fixtures('2026-12-08'),/bütçesi/);assert.equal(calls,1);
});
test('forbidden access backs off without repeated requests',async t=>{
  const store=new LocalStore(':memory:');t.after(()=>store.close());let calls=0;
  const provider=new FootballData(store,{env:{FOOTBALL_V2_FOOTBALL_DATA_KEY:'TEST'},fetcher:async()=>{calls++;return{ok:false,status:403};}});
  await assert.rejects(provider.verify(),/403/);await assert.rejects(provider.verify(),/bekleme/);assert.equal(calls,1);
});
test('football-data ID history does not accept same names from another provider',()=>{
  const fixture={...normalizeFootballData({...row,status:'TIMED'}),date:'2026-12-06'};
  const history=Array.from({length:120},(_,i)=>({...fixture,provider:'api-football',date:'2026-11-01',homeGoals:i%3,awayGoals:1,status:'FT'}));
  assert.equal(analyzeFixture(fixture,history).prediction,null);
});
test('independent secrets preserve other credentials and reject injected lines',async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'v2-secrets-'));t.after(()=>{assert.equal(path.dirname(path.resolve(root)),path.resolve(tmpdir()));assert.ok(path.basename(root).startsWith('v2-secrets-'));return rm(root,{recursive:true,force:true});});const env={};
  await Promise.all([saveSecret(root,'footballData',' TEST_FD ',env),saveSecret(root,'telegram','123:TEST_ONLY',env)]);
  const lines=await readFile(path.join(root,'.env.local'),'utf8');assert.ok(lines.includes('FOOTBALL_V2_FOOTBALL_DATA_KEY=TEST_FD'));assert.ok(lines.includes('FOOTBALL_V2_TELEGRAM_BOT_TOKEN=123:TEST_ONLY'));
  assert.throws(()=>validateSecret('footballData','a\nB=x'),/biçimi/);
  assert.equal(validateSecret('telegram','\u200B123:TEST_ONLY\uFEFF'),'123:TEST_ONLY');
});
test('worker uses football-data without the legacy archive and avoids duplicate history downloads',async t=>{
  const store=new LocalStore(':memory:');t.after(()=>store.close());
  const service=new FootballService('NONEXISTENT_TEST_ROOT',{store,env:{FOOTBALL_V2_FOOTBALL_DATA_KEY:'TEST',FOOTBALL_V2_API_FOOTBALL_KEY:'TEST_PAUSED'}});
  const fixture={...normalizeFootballData({...row,status:'TIMED'}),date:istanbulDate(),status:'NS'};let historyCalls=0;
  service.footballData.fixtures=async()=>({fixtures:[fixture],errors:[]});
  service.footballData.history=async()=>{historyCalls++;return{fixtures:[]};};
  await service.tick();await service.tick();
  assert.equal(historyCalls,1);assert.equal(service.providers.configured,false);
  assert.ok(store.events('analysis-report',10).length>=1);
  assert.equal((await service.analysis(fixture.id)).analysis.prediction,null);
});
