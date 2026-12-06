import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LocalStore } from '../../server/futbol-v2/store.mjs';
import { FootballService } from '../../server/futbol-v2/service.mjs';
import { createLocalApi } from '../../server/futbol-v2/http.mjs';
import { createServer } from 'node:http';
import { once } from 'node:events';
test('unchanged fetch timestamps refresh cache without inflating audit history',t=>{
  const store=new LocalStore(':memory:');t.after(()=>store.close());
  store.event('fixture',{fixture:{id:'TEST',fetchedAt:'2026-01-01',homeGoals:1}});
  const revision=store.fixtureFeatureRevision();
  store.event('fixture',{fixture:{id:'TEST',fetchedAt:'2026-01-02',homeGoals:1}});
  assert.equal(store.events('fixture',100).length,1);assert.equal(store.fixtures()[0].fetchedAt,'2026-01-02');
  assert.equal(store.fixtureFeatureRevision(),revision);
  store.event('fixture',{fixture:{id:'TEST',fetchedAt:'2026-01-03',homeGoals:2}});assert.equal(store.events('fixture',100).length,2);
});
test('database closure during a request cannot crash error logging or the server',async t=>{
  const store=new LocalStore(':memory:');
  const service={store,bootstrap:async()=>{store.close();throw new Error('Synthetic reload test');}};
  const {middleware}=createLocalApi('TEST_ONLY',{service});
  const server=createServer((req,res)=>{void middleware(req,res,()=>res.end());});t.after(()=>server.close());
  server.listen(0,'127.0.0.1');await once(server,'listening');const url=`http://127.0.0.1:${server.address().port}/api/futbol-v2/bootstrap`;
  const first=await fetch(url);assert.equal(first.status,400);await first.text();
  const second=await fetch(url);assert.equal(second.status,503);await second.text();assert.equal(store.event('error',{}),false);
});
test('legacy events migrate completely and another store refreshes service fixtures',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'v2-fixture-cache-')),file=path.join(root,'test.sqlite');let a,b;
  try{
    const old=new DatabaseSync(file);old.exec('CREATE TABLE events(id INTEGER PRIMARY KEY,kind TEXT NOT NULL,dedupe TEXT UNIQUE,created_at TEXT NOT NULL,payload TEXT NOT NULL)');
    const insert=old.prepare('INSERT INTO events(kind,created_at,payload) VALUES(?,?,?)');
    for(const fixture of [{id:'OLD',homeGoals:1},{id:'NEW',homeGoals:0},{id:'OLD',homeGoals:2}])insert.run('fixture','2026-01-01',JSON.stringify({fixture}));old.close();
    a=new LocalStore(file);assert.equal(a.fixtures().length,2);assert.equal(a.fixtures().find(f=>f.id==='OLD').homeGoals,2);
    const service=new FootballService(root,{store:a,env:{}});b=new LocalStore(file);b.event('fixture',{fixture:{id:'EXTERNAL',homeGoals:3}});service.refreshFixtures();
    assert.equal(service.fixtures.size,3);assert.equal(a.events('fixture',1).length,1);
  }finally{b?.close();a?.close();assert.equal(path.dirname(path.resolve(root)),path.resolve(tmpdir()));assert.ok(path.basename(root).startsWith('v2-fixture-cache-'));await rm(root,{recursive:true,force:true});}
});
