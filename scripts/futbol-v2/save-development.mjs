import{execFileSync}from'node:child_process';import{readFile}from'node:fs/promises';import{loadEnv}from'vite';
const git=args=>execFileSync('git',args,{windowsHide:true,maxBuffer:2000000}).toString().trim();
if(git(['branch','--show-current'])!=='futbol-v2')throw Error('Yalnız futbol-v2 geliştirme dalında çalışır.');
if(git(['diff','--cached','--name-only']))throw Error('Önceden hazırlanmış değişiklikler var; dokunulmadı.');
git(['add','--','.gitignore','package.json','vercel.json','scripts/publish-homepage.mjs','api/futbol-v2.js','public/futbol-v2','futbol-v2','server/futbol-v2','scripts/futbol-v2','docs/futbol-v2*.txt','tsconfig.futbol-v2.json','vite.futbol-v2.config.mjs']);
const files=git(['diff','--cached','--name-only']).split('\n').filter(Boolean),secrets=Object.entries(loadEnv('production',process.cwd(),'FOOTBALL_V2_')).filter(([k,v])=>/KEY|TOKEN/.test(k)&&v.length>12).map(([,v])=>v);
for(const f of files){if(/(?:^|\/)(\.env|\.local)(?:\.|\/|$)/.test(f))throw Error('Özel dosya hazırlığa girdi; commit durduruldu.');const bytes=await readFile(f);if(secrets.some(s=>bytes.includes(Buffer.from(s))))throw Error('Gizli değer tespit edildi; commit durduruldu.');}
const identity=['-c','user.name=Erenim AI','-c','user.email=automation@erenimanaliz.com'];
git([...identity,'commit','-m','Complete zero-cost football V2: native data validation, safe local runtime, public publishing and measured Radar research']);
git(['fetch','--no-tags','origin','main']);git([...identity,'merge','--no-edit','origin/main']);git(['push','-u','origin','futbol-v2']);console.log(JSON.stringify({files:files.length,branch:'futbol-v2',sha:git(['rev-parse','HEAD'])}));
