import test from'node:test';import assert from'node:assert/strict';import{LocalStore}from'../../server/futbol-v2/store.mjs';import{TelegramDelivery}from'../../server/futbol-v2/delivery.mjs';
test('temporary source outage defers delivery without consuming it; new model cannot resend same match',async()=>{
 const store=new LocalStore(':memory:'),fixture={id:'pitchapi:test',provider:'pitchapi',home:'A FC',away:'B',status:'NS',kickoff:new Date(Date.now()+3600000).toISOString()},analysis={model:'test-v1',publishEligible:true,validationId:'v',prediction:{home:.4,draw:.3,away:.3}};
 const first=store.recordPrediction(fixture,analysis),env={FOOTBALL_V2_TELEGRAM_BOT_TOKEN:'test'};let calls=0;
 const sender=new TelegramDelivery(store,env,{fetcher:async()=>{calls++;return {ok:true,json:async()=>({ok:true,result:{message_id:1}})};}});sender.verified={until:Date.now()+60000,channels:{prematch:{id:-1}},token:'test'};sender.queue(first);const fixtures=new Map([[fixture.id,fixture]]);
 await sender.flush(fixtures,async()=>true,{blockedProviders:['pitchapi']});assert.equal(calls,0);assert.equal(store.events('telegram-delivery-attempt').length,0);
 assert.equal((await sender.flush(fixtures,async()=>true)).sent,1);assert.equal(calls,1);
 const second=store.recordPrediction(fixture,{...analysis,model:'test-v2'});sender.queue(second);assert.equal((await sender.flush(fixtures,async()=>true)).sent,0);assert.equal(calls,1);store.close();
});
