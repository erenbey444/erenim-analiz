import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {LocalStore} from '../../server/futbol-v2/store.mjs';
import {OpenLiga,normalizeOpenLiga} from '../../server/futbol-v2/openliga.mjs';
import {matchCommentary} from '../../server/futbol-v2/commentary.mjs';
import {publicMatch,renderPublicRelease} from '../../server/futbol-v2/public-release.mjs';
import {supervise} from './supervision.mjs';
import {startRuntime} from '../../server/futbol-v2/runtime.mjs';
test('OpenLiga does not invent a timezone, live minute or Radar eligibility',()=>{
  const row={matchID:1,team1:{teamName:'A'},team2:{teamName:'B'},matchDateTimeUTC:'2026-12-06T15:00:00Z',lastUpdateDateTime:'2026-12-06T16:00:00',matchResults:[]};
  const value=normalizeOpenLiga(row);assert.equal(value.sourceAt,null);assert.equal(value.latencySeconds,null);assert.equal(value.radarEligible,false);assert.equal(value.homeGoals,null);assert.equal(value.status,'SCHEDULE_UNCONFIRMED');
});
test('OpenLiga shares in-flight calls, polls change marker and backs off failures',async()=>{
  const store=new LocalStore(':memory:');let now=Date.now(),calls=0,fail=false;
  const source=new OpenLiga(store,{clock:()=>now,random:()=>0,fetcher:async url=>{calls++;if(fail)throw Error('private transport');if(url.includes('getlastchangedate'))assert.match(url,/\/bl1\/2026\/12$/);return {ok:true,json:async()=>url.includes('getlastchangedate')?'version1':[{matchID:1,leagueSeason:2026,group:{groupOrderID:12},team1:{teamName:'A'},team2:{teamName:'B'},matchDateTimeUTC:new Date(now-3600000).toISOString(),matchIsFinished:false}]};}});
  await Promise.all([source.poll(),source.poll()]);assert.equal(calls,2);await source.poll();assert.equal(calls,2);
  now+=60001;await source.poll();assert.equal(calls,3);now+=60001;fail=true;const result=await source.poll();assert.equal(result.status,'cached-or-unavailable');await source.poll();assert.equal(calls,4);assert.ok(source.nextAt-now>=1200000);store.close();
});
test('public projection removes research probabilities and never passes private fields',()=>{
  const now=Date.now(),fixture={id:'f',date:'2026-12-06',status:'NS',kickoff:new Date(now+3600000).toISOString(),fetchedAt:new Date(now).toISOString(),details:{secret:'PRIVATE'}},analysis={model:'m',publishEligible:false,validationId:'v',prediction:{home:.5,draw:.3,away:.2},missing:['test'],token:'PRIVATE'};
  const value=publicMatch(fixture,analysis,now);assert.equal(value.probability,null);assert.ok(!JSON.stringify(value).includes('PRIVATE'));
  analysis.publishEligible=true;assert.equal(publicMatch(fixture,analysis,now).approved,true);assert.equal(publicMatch({...fixture,fetchedAt:new Date(now-900001).toISOString()},analysis,now).approved,false);assert.equal(publicMatch({...fixture,status:'LIVE'},analysis,now).approved,false);
});
test('public HTML escapes source content and excludes admin actions',()=>{
  const html=renderPublicRelease({generatedAt:new Date().toISOString(),matches:[{home:'<script>alert(1)</script>',away:'B',league:'L',date:'2026-12-06',missing:[]}],models:[]});
  assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('/connections/save'));assert.ok(!html.includes('x-futbol-v2-token'));assert.ok(!html.includes('alert(1)</script>'));
});
test('supervision retries both worker and server exits with bounded backoff; shutdown cancels',()=>{
  const children=[],timers=[],waits=[];let killed=0;
  const monitor=supervise(()=>{const child=new EventEmitter();child.kill=()=>{killed++;};children.push(child);return child;},{schedule:(fn,wait)=>{timers.push(fn);waits.push(wait);return timers.length;},cancel:()=>{}});
  children[0].emit('error',new Error());children[0].emit('exit',1);assert.equal(timers.length,1);timers.shift()();children[1].emit('exit',1);assert.deepEqual(waits,[2000,4000]);monitor.stop();timers.shift()();assert.equal(children.length,2);assert.equal(killed,1);
});
test('commentary states observations without inventing lineups or an LLM result',()=>{
  const f={count:10,points:14,scored:1.4,conceded:1.1},analysis={evidence:{homeForm:{10:f},awayForm:{10:f},homeVenue:f,awayVenue:f},tactical:{evidence:[],missing:['lineups']}};
  const result=matchCommentary({home:'A',away:'B'},analysis);assert.equal(result.sections.length,2);assert.equal(result.engine,'evidence-templates-tr-v1');assert.ok(result.limitations.join(' ').includes('diziliş'));assert.ok(!JSON.stringify(result).includes('4-3-3'));
});
test('compiled runtime serves UI, refuses files and cross-site mutations, survives API error',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'erenim-runtime-'));await mkdir(path.join(root,'dist-futbol-v2/futbol-v2'),{recursive:true});await writeFile(path.join(root,'dist-futbol-v2/futbol-v2/index.html'),'<h1>compiled</h1>');
  const store=new LocalStore(':memory:'),service={store,bootstrap:async()=>({environment:'local-isolated'}),listFixtures:async()=>{throw new Error('source offline');}};
  const runtime=await startRuntime(root,{port:0,service}),base=`http://127.0.0.1:${runtime.server.address().port}`;
  try{
    assert.equal((await fetch(`${base}/futbol-v2/`)).status,200);assert.equal((await fetch(`${base}/.env.local`)).status,403);assert.equal((await fetch(`${base}/server/futbol-v2/service.mjs`)).status,404);
    assert.equal((await fetch(`${base}/api/futbol-v2/settings`,{method:'POST',headers:{origin:'https://foreign.invalid'}})).status,403);
    assert.equal((await fetch(`${base}/api/futbol-v2/fixtures`)).status,400);assert.equal((await fetch(`${base}/api/futbol-v2/bootstrap`)).status,200);
  }finally{await runtime.close();await rm(root,{recursive:true,force:true});}
});
