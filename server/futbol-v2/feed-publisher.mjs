import {execFile} from 'node:child_process';
import {validatePublicSnapshot} from './public-snapshot.mjs';
const REF='refs/heads/futbol-v2-feed';
export async function publishFeed(root,snapshot){
  validatePublicSnapshot(snapshot);
  // Child input goes over stdin; never build a shell command from content or secrets.
  const git=async(args,input)=>new Promise((resolve,reject)=>{
    const child=execFile('git',args,{cwd:root,windowsHide:true,timeout:45000,maxBuffer:3000000,env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never',GIT_AUTHOR_NAME:'Erenim AI',GIT_AUTHOR_EMAIL:'automation@erenimanaliz.com',GIT_COMMITTER_NAME:'Erenim AI',GIT_COMMITTER_EMAIL:'automation@erenimanaliz.com'}},(error,stdout)=>error?reject(new Error(`GitHub ${args[0]} adımı başarısız; kimlik/yetki veya bağlantı kontrol edilmeli.`)):resolve(stdout.trim()));
    child.stdin.on('error',()=>{});child.stdin.end(input??'');
  });
  const remote=await git(['remote','get-url','origin']);if(!/^https:\/\/github\.com\/erenbey444\/erenim-analiz(?:\.git)?$/.test(remote))throw new Error('Yayın deposu uyuşmuyor.');
  const old=(await git(['ls-remote','--heads','origin',REF])).split(/\s/)[0]||'';
  if(old){
    await git(['fetch','--no-tags','origin',REF]);const marker=await git(['show','FETCH_HEAD:publisher.json']);
    if(JSON.parse(marker).owner!=='erenim-futbol-v2-feed')throw new Error('Bu veri dalı V2 yayıncısına ait değil; değiştirilmedi.');
  }
  const blobs=[];
  for(const [name,content]of Object.entries({'data.json':JSON.stringify(snapshot),'publisher.json':JSON.stringify({owner:'erenim-futbol-v2-feed',schema:snapshot.schema}),'vercel.json':JSON.stringify({git:{deploymentEnabled:false}})})){
    const hash=await git(['hash-object','-w','--stdin'],content);blobs.push(`100644 blob ${hash}\t${name}`);
  }
  const tree=await git(['mktree'],blobs.sort().join('\n')+'\n');
  // Only the dedicated data branch is replaced. No parent retains a growing snapshot history.
  const commit=await git(['commit-tree',tree,'-m',`Public football feed ${snapshot.generatedAt}`]);
  await git(['push',`--force-with-lease=${REF}:${old}`,'origin',`${commit}:${REF}`]);
  return {status:'published',at:new Date().toISOString(),commit,matches:snapshot.matches.length,branch:'futbol-v2-feed'};
}
