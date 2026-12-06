import { readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
export const SECRET_KEYS = { footballData:'FOOTBALL_V2_FOOTBALL_DATA_KEY', apiFootball:'FOOTBALL_V2_API_FOOTBALL_KEY', telegram:'FOOTBALL_V2_TELEGRAM_BOT_TOKEN',pitchapi:'FOOTBALL_V2_PITCHAPI_KEY' };
export function validateSecret(provider, value) {
  if(!Object.hasOwn(SECRET_KEYS,provider) || typeof value!=='string') throw new Error('Geçersiz bağlantı girişi.');
  const normalized=value.replace(/^[\s\u200B-\u200D\u2060\uFEFF]+|[\s\u200B-\u200D\u2060\uFEFF]+$/gu,'');
  if(normalized.length>256 || !(provider==='telegram'?/^[0-9]+:[A-Za-z0-9_-]+$/:/^[A-Za-z0-9_-]+$/).test(normalized)) throw new Error('Anahtar biçimi geçersiz. Yalnız anahtarı girin; değer kaydedilmedi.');
  if(provider==='pitchapi'&&!/^pk_live_[A-Za-z0-9_-]+$/.test(normalized))throw new Error('PitchAPI anahtarı pk_live_ ile başlamalı; diğer anahtarlar korunuyor.');
  return normalized;
}
let pending=Promise.resolve();
export function saveSecret(root, provider, input, env) {
  const task=pending.catch(()=>{}).then(async()=>{
    const value=validateSecret(provider,input), key=SECRET_KEYS[provider];
    const file=path.join(root,'.env.local'); let prior='';
    try {prior=await readFile(file,'utf8');} catch(e){if(e.code!=='ENOENT')throw new Error('Yerel ayarlar okunamadı.');}
    const updates={ [key]:value };
    if(provider==='telegram') Object.assign(updates,{FOOTBALL_V2_TELEGRAM_PREMATCH_CHAT_ID:'@erenim_macanaliz',FOOTBALL_V2_TELEGRAM_RADAR_CHAT_ID:'@erenim_golradar',FOOTBALL_V2_TELEGRAM_EXPECTED_BOT:'ErenimAI_Futbol_bot'});
    const lines=prior.split(/\r?\n/).filter(line=>{const match=/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);return !match || !Object.hasOwn(updates,match[1]);});
    const temp=`${file}.${randomUUID()}.tmp`;
    try {await writeFile(temp,[...lines,...Object.entries(updates).map(([k,v])=>`${k}=${v}`),''].join('\n'),{mode:0o600,flag:'wx'});await rename(temp,file);} catch {throw new Error('Anahtar dosyası kaydedilemedi.');} finally {await unlink(temp).catch(()=>{});}
    Object.assign(env,updates); return {saved:true,provider,restartMayBeRequired:true};
  });pending=task;return task;
}
