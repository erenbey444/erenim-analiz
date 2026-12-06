import seed from '../public/futbol-v2/seed.json' with {type:'json'};
import {currentPublicSnapshot} from '../server/futbol-v2/public-snapshot.mjs';
import {renderPublicRelease} from '../server/futbol-v2/public-release.mjs';
const FEED='https://raw.githubusercontent.com/erenbey444/erenim-analiz/futbol-v2-feed/data.json';
let cached=null,pending=null;
async function snapshot(){
  if(cached&&cached.until>Date.now())return cached.value;
  if(pending)return pending;
  pending=(async()=>{try{
    const response=await fetch(`${FEED}?minute=${Math.floor(Date.now()/60000)}`,{cache:'no-store',signal:AbortSignal.timeout(6000),redirect:'error'});if(!response.ok)throw new Error();
    const data=await response.json();const value=currentPublicSnapshot(data);cached={value,until:Date.now()+60000};return value;
  }catch{return {...currentPublicSnapshot(cached?.value??seed),delivery:'cached-or-seed'};}finally{pending=null;}})();return pending;
}
export default async function handler(req,res){
  if(req.method!=='GET'&&req.method!=='HEAD'){res.setHeader('Allow','GET, HEAD');res.statusCode=405;res.end();return;}
  const data=currentPublicSnapshot(await snapshot());
  const url=new URL(req.url,'https://erenimanaliz.com');
  res.setHeader('Cache-Control','public, max-age=30, s-maxage=60, stale-while-revalidate=60');
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');
  if(url.searchParams.get('view')==='page'){
    res.setHeader('Content-Type','text/html; charset=utf-8');res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
    res.end(req.method==='HEAD'?undefined:renderPublicRelease({...data,liveMode:true}));
  }else{res.setHeader('Content-Type','application/json; charset=utf-8');res.end(req.method==='HEAD'?undefined:JSON.stringify(data));}
}
