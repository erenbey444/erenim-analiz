// Synthetic data for regressions only. No real predictions, credentials or network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { calibrateProbabilities,temporalCalibration,validateLeague,applyValidation } from '../../server/futbol-v2/validation.mjs';
import { LocalStore } from '../../server/futbol-v2/store.mjs';
import { TelegramDelivery } from '../../server/futbol-v2/delivery.mjs';
const samples=Array.from({length:240},(_,i)=>({id:String(i),date:new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10),p:[.6,.2,.2],baseline:[.4,.3,.3],y:i%3}));
test('calibration parameters are selected before holdout, not from its labels',()=>{
  const a=temporalCalibration(samples), b=temporalCalibration(samples.map((s,i)=>i<120?s:{...s,y:0}));
  assert.deepEqual(a.parameters,b.parameters);assert.ok(a.calibrationEnd<a.testStart);
  assert.notEqual(a.calibrated.logLoss,b.calibrated.logLoss);
  assert.equal(temporalCalibration(samples.slice(0,20)).eligible,false);
  assert.ok(Math.abs(calibrateProbabilities([.6,.2,.2],{temperature:1.25,weight:.5},[.4,.3,.3]).reduce((a,b)=>a+b,0)-1)<1e-12);
});
test('future results cannot change validation and conflicting duplicate fixtures are quarantined',()=>{
  const rows=Array.from({length:140},(_,i)=>({id:String(i),provider:'football-data',leagueId:1,league:'Test',homeId:1,awayId:2,home:'A',away:'B',date:new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10),homeGoals:i%3,awayGoals:i%2}));
  const options={asOf:'2026-01-01',scope:{provider:'football-data',leagueId:1}};
  const a=validateLeague(rows,options),b=validateLeague([...rows,{...rows[0],id:'future',date:'2026-02-01',homeGoals:10}],options);
  assert.equal(a.datasetHash,b.datasetHash);assert.deepEqual(a.calibrated,b.calibrated);
  const c=validateLeague([...rows,{...rows[0],homeGoals:20}],options);assert.equal(c.rows,139);assert.equal(c.excluded,2);
});
test('missing, stale or other-league validation cannot unlock publishing',()=>{
  const analysis={publishEligible:false,prediction:{home:.5,draw:.3,away:.2},missing:['not calibrated']}, fixture={provider:'football-data',leagueId:1,date:'2026-12-06'};
  assert.equal(applyValidation(analysis,fixture,[],null),analysis);
  assert.equal(applyValidation(analysis,fixture,[],{eligible:true,policy:'fake'}),analysis);
});
function deliveryFixture(t,{failure=false}={}) {
  const store=new LocalStore(':memory:');t.after(()=>store.close());
  const fixture={id:'football-data:TEST',provider:'football-data',home:'A',away:'B',league:'Test',status:'NS',kickoff:new Date(Date.now()+3600000).toISOString()};
  const analysis={model:'SYNTHETIC_TEST',publishEligible:true,validationId:'TEST_VALIDATION',prediction:{home:.5,draw:.3,away:.2}};
  const id=store.recordPrediction(fixture,analysis);let sends=0;
  const env={FOOTBALL_V2_TELEGRAM_BOT_TOKEN:'1:TEST_ONLY',FOOTBALL_V2_TELEGRAM_PREMATCH_CHAT_ID:'@test_first',FOOTBALL_V2_TELEGRAM_RADAR_CHAT_ID:'@test_second'};
  const delivery=new TelegramDelivery(store,env,{fetcher:async(url,request)=>{
    const method=url.split('/').at(-1), body=JSON.parse(request.body);
    if(method==='sendMessage'){sends++;assert.equal(body.chat_id,-1001);if(failure)throw new Error('synthetic timeout');}
    const result=method==='getMe'?{id:1,is_bot:true}:method==='getChat'?{type:'channel',id:body.chat_id==='@test_first'?-1001:-1002}:method==='getChatMember'?{status:'administrator',can_post_messages:true}:{message_id:10};
    return {ok:true,json:async()=>({ok:true,result})};
  }});
  return {store,fixture,id,delivery,sends:()=>sends};
}
test('validated delivery routes only to prematch and cannot send twice',async t=>{
  const x=deliveryFixture(t);x.delivery.queue(x.id);x.delivery.queue(x.id);assert.throws(()=>x.delivery.queue(x.id,'radar'));
  await x.delivery.flush(new Map([[x.fixture.id,x.fixture]]),async()=>true);await x.delivery.flush(new Map([[x.fixture.id,x.fixture]]),async()=>true);
  assert.equal(x.sends(),1);assert.equal(x.store.events('telegram-delivery',1)[0].status,'sent');
});
test('ambiguous delivery is not retried and invalidated analyses never send',async t=>{
  const x=deliveryFixture(t,{failure:true});x.delivery.queue(x.id);await x.delivery.flush(new Map([[x.fixture.id,x.fixture]]),async()=>true);await x.delivery.flush(new Map([[x.fixture.id,x.fixture]]),async()=>true);assert.equal(x.sends(),1);assert.equal(x.store.events('telegram-delivery',1)[0].status,'unknown');
  const y=deliveryFixture(t);y.delivery.queue(y.id);await y.delivery.flush(new Map([[y.fixture.id,y.fixture]]),async()=>false);assert.equal(y.sends(),0);
});
