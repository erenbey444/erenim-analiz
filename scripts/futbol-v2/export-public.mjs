import {writeFile,mkdir} from 'node:fs/promises';
import {loadEnv} from 'vite';
import {FootballService} from '../../server/futbol-v2/service.mjs';
import {buildPublicSnapshot} from '../../server/futbol-v2/public-snapshot.mjs';
import {RELEASE_CSS,COMPACT_CSS,RELEASE_JS} from '../../server/futbol-v2/public-release.mjs';
const root=process.cwd(),service=new FootballService(root,{env:loadEnv('production',root,'FOOTBALL_V2_')});
try{const data=await buildPublicSnapshot(service);await mkdir('public/futbol-v2',{recursive:true});await writeFile('public/futbol-v2/seed.json',JSON.stringify(data));await writeFile('public/futbol-v2/release.css',RELEASE_CSS+COMPACT_CSS);await writeFile('public/futbol-v2/release.js',RELEASE_JS);console.log(JSON.stringify({matches:data.matches.length,approved:data.matches.filter(m=>m.approved).length,generatedAt:data.generatedAt}));}finally{service.store.close();}
