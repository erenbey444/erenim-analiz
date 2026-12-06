import {loadEnv} from 'vite';
import {fileURLToPath} from 'node:url';
import {startRuntime} from '../../server/futbol-v2/runtime.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));
Object.assign(process.env,loadEnv('production',root,'FOOTBALL_V2_'));
const runtime=await startRuntime(root);
console.log('V2 derlenmiş yerel sunucu hazır: http://127.0.0.1:5174/futbol-v2/');
let closing=false;
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{if(closing)return;closing=true;void runtime.close().then(()=>process.exit(0));});
