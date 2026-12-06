// Offline preparation only. Never invokes a deployment CLI, git push, production DB or provider API.
import {execFileSync} from 'node:child_process';
import {mkdir,readFile,writeFile,copyFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {FootballService} from '../../server/futbol-v2/service.mjs';
import {istanbulDate} from '../../server/futbol-v2/providers.mjs';
import {publicMatch,renderPublicRelease,RELEASE_CSS,RELEASE_JS} from '../../server/futbol-v2/public-release.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));
const target=path.join(root,'.local/futbol-v2/releases',new Date().toISOString().replace(/[:.]/g,'-'));
await mkdir(target,{recursive:true});
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const protectedFiles=execFileSync('git',['ls-files','-z','src','api','public','scripts','vercel.json','package.json','package-lock.json','vite.config.ts','index.html'],{cwd:root}).toString().split('\0').filter(Boolean);
const manifest=[];
for(const file of protectedFiles){const bytes=await readFile(path.join(root,file)),destination=path.join(target,'rollback-source',file);await mkdir(path.dirname(destination),{recursive:true});await writeFile(destination,bytes);if(hash(await readFile(destination))!==hash(bytes))throw new Error('Yedek doğrulanamadı.');manifest.push({path:file,sha256:hash(bytes)});}
const service=new FootballService(root),now=Date.now(),today=istanbulDate(now),until=istanbulDate(now+7*86400000),matches=[];
try{
  await service.bridge();
  for(const fixture of [...service.fixtures.values()].filter(f=>f.provider==='football-data'&&f.status==='NS'&&f.date>=today&&f.date<until&&Date.parse(f.kickoff)>now).sort((a,b)=>a.kickoff.localeCompare(b.kickoff)).slice(0,300)){
    const {analysis}=await service.analysis(fixture.id);matches.push(publicMatch(fixture,analysis,now));
  }
  const models=service.modelReports().map(r=>({league:r.scope.league,model:r.selectedModel,testCount:r.testCount,eligible:r.eligible,reasons:r.reasons}));
  const snapshot={generatedAt:new Date(now).toISOString(),matches,models,scoreFeed:service.store.events('openliga-feed',1)[0]??null};
  const overlay=path.join(target,'overlay/futbol');await mkdir(overlay,{recursive:true});
  await writeFile(path.join(overlay,'index.html'),renderPublicRelease(snapshot));await writeFile(path.join(overlay,'release.css'),RELEASE_CSS);await writeFile(path.join(overlay,'release.js'),RELEASE_JS);
  // No snapshot JSON with research probabilities, private history, admin token or settings is published.
  const site=path.join(target,'site');
  execFileSync(process.execPath,[path.join(root,'node_modules/vite/bin/vite.js'),'build','--outDir',site],{cwd:root,stdio:'pipe'});
  await mkdir(path.join(site,'futbol-legacy'),{recursive:true});await copyFile(path.join(site,'index.html'),path.join(site,'futbol-legacy/index.html'));
  await copyFile(path.join(root,'public/greyhound/index.html'),path.join(site,'index.html'));
  await mkdir(path.join(site,'futbol'),{recursive:true});for(const name of await readdir(overlay))await copyFile(path.join(overlay,name),path.join(site,'futbol',name));
  const original=JSON.parse(await readFile(path.join(root,'vercel.json'),'utf8'));
  const proposed={...original,rewrites:original.rewrites.map(r=>r.source==='/uno'?{...r,destination:'/futbol-legacy/index.html'}:r),headers:[...(original.headers??[]),{source:'/futbol/(.*)',headers:[{key:'X-Content-Type-Options',value:'nosniff'},{key:'Content-Security-Policy',value:"default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"}]}]};
  await writeFile(path.join(target,'vercel.proposed.json'),JSON.stringify(proposed,null,2));
  const protectedChanged=[];for(const file of manifest)if(hash(await readFile(path.join(root,file.path)))!==file.sha256)protectedChanged.push(file.path);
  if(protectedChanged.length)throw new Error('Hazırlık sırasında korunan kaynak değişti.');
  const homepageMatches=hash(await readFile(path.join(site,'index.html')))===hash(await readFile(path.join(root,'public/greyhound/index.html')));
  const release={target,preparedAt:new Date().toISOString(),matches:matches.length,approvedPredictions:matches.filter(m=>m.approved).length,protectedFiles:manifest,protectedSourceUnchanged:true,homepagePreserved:homepageMatches,productionDeployed:false,mode:'static-public-preview',limitations:['Bu kesit kendiliğinden güncellenmez. Yayın anında yeniden oluşturulmalı.','PC kapalıyken analiz ve Telegram durur.','Üretim API dosyaları mevcut proje kökünde korunmalı; site klasörü tek başına ayrı proje olarak yayımlanmamalı.','Güncel canlı Radar ve otomatik uzak site veri aktarımı tamamlanmış değildir.']};
  await writeFile(path.join(target,'manifest.json'),JSON.stringify(release,null,2));
  await writeFile(path.join(root,'.local/futbol-v2/release-latest.json'),JSON.stringify({target,preparedAt:release.preparedAt,matches:matches.length,mode:release.mode,productionDeployed:false}));
  console.log(JSON.stringify({target,matches:matches.length,approvedPredictions:release.approvedPredictions,backupFiles:manifest.length,homepagePreserved:homepageMatches,productionDeployed:false}));
}finally{service.store.close();}
