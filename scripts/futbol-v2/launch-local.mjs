// Dedicated V2 supervisor. No production deploy, credential logging or legacy modules.
import { spawn } from 'node:child_process';
import { mkdir,open,readFile,unlink,writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {supervise} from './supervision.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url)), state=path.join(root,'.local/futbol-v2');
await mkdir(state,{recursive:true});const lock=path.join(state,'launcher.json');
try{const previous=JSON.parse(await readFile(lock,'utf8'));try{process.kill(previous.pid,0);console.log('V2 supervisor zaten çalışıyor.');process.exit(0);}catch{await unlink(lock);}}catch(e){if(e.code!=='ENOENT')throw e;}
const handle=await open(lock,'wx');await handle.writeFile(JSON.stringify({pid:process.pid,startedAt:new Date().toISOString(),root}));await handle.close();
const log=await open(path.join(state,'startup.log'),'a'), supervisors=[];let stopping=false;
async function ready(){try{const r=await fetch('http://127.0.0.1:5174/api/futbol-v2/bootstrap',{signal:AbortSignal.timeout(1500)});const b=await r.json();return r.ok&&b.environment==='local-isolated'&&b.productionWrites===false&&b.providers.apiFootballPaused===true;}catch{return false;}}
function start(args){return spawn(process.execPath,args,{cwd:root,windowsHide:true,stdio:['ignore',log.fd,log.fd]});}
function managed(name,args){const monitor=supervise(()=>start(args),{onRestart:({attempt,wait})=>{void writeFile(path.join(state,`${name}-recovery.json`),JSON.stringify({at:new Date().toISOString(),attempt,wait}));}});supervisors.push(monitor);return monitor;}
async function stop(code=0){if(stopping)return;stopping=true;for(const monitor of supervisors)monitor.stop();try{if(JSON.parse(await readFile(lock,'utf8')).pid===process.pid)await unlink(lock);}catch{}await log.close();process.exit(code);}
process.once('SIGINT',()=>{void stop();});process.once('SIGTERM',()=>{void stop();});
if(!await ready()){
  managed('server',[path.join(root,'scripts/futbol-v2/serve-local.mjs')]);
  let available=false;for(let i=0;i<40;i++){if(await ready()){available=true;break;}await new Promise(resolve=>setTimeout(resolve,500));}
  if(!available){console.error('V2 localhost servisi açılamadı; başka uygulamaya müdahale edilmedi.');await stop(1);}
}
managed('worker',[path.join(root,'scripts/futbol-v2/worker.mjs')]);
await writeFile(path.join(state,'startup-status.json'),JSON.stringify({pid:process.pid,status:'running',startedAt:new Date().toISOString(),url:'http://127.0.0.1:5174/futbol-v2/'}));
console.log('Yerel V2 sunucusu ve worker hazır.');
