import http from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {createLocalApi} from './http.mjs';
export async function startRuntime(root,{port=5174,service}={}){
  const api=createLocalApi(root,service?{service}:{}),dist=path.join(root,'dist-futbol-v2');
  const server=http.createServer((req,res)=>{void api.middleware(req,res,()=>{void serve(req,res);}).catch(()=>{if(!res.writableEnded){res.statusCode=503;res.end('Yerel servis yeniden denenmeli.');}});});
  async function serve(req,res){
    if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405);res.end();return;}
    let pathname;try{pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);}catch{res.writeHead(400);res.end();return;}
    if(pathname==='/'){res.writeHead(302,{Location:'/futbol-v2/'});res.end();return;}
    if(pathname.startsWith('/release-preview/')){
      const file=pathname.slice('/release-preview/'.length)||'index.html';
      if(!['index.html','release.css','release.js'].includes(file)){res.writeHead(404);res.end();return;}
      try{const latest=JSON.parse(await readFile(path.join(root,'.local/futbol-v2/release-latest.json'),'utf8'));const base=path.resolve(latest.target);if(!base.startsWith(path.join(root,'.local/futbol-v2/releases')+path.sep))throw new Error();const content=await readFile(path.join(base,'overlay/futbol',file));res.writeHead(200,{'Content-Type':{'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript'}[path.extname(file)],'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"});res.end(file==='index.html'?content.toString('utf8').replaceAll('/futbol/release.','/release-preview/release.'):content);}catch{res.writeHead(404);res.end('Önce yayın paketi hazırlanmalı.');}return;
    }
    if(!pathname.startsWith('/futbol-v2/')&&!pathname.startsWith('/assets/')){res.writeHead(404);res.end();return;}
    const filename=path.resolve(dist,`.${pathname.endsWith('/')?`${pathname}index.html`:pathname}`);
    if(!filename.startsWith(dist+path.sep)){res.writeHead(403);res.end();return;}
    try{
      if(!(await stat(filename)).isFile())throw new Error();
      const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml'}[path.extname(filename)]??'application/octet-stream';
      res.writeHead(200,{'Content-Type':mime,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"});
      res.end(req.method==='HEAD'?undefined:await readFile(filename));
    }catch{res.writeHead(404);res.end('V2 derleme dosyası bulunamadı. npm run build:v2');}
  }
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  return {server,service:api.service,close:()=>new Promise(resolve=>server.close(()=>{api.service.store.close();resolve();}))};
}
