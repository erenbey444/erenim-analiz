import { useState } from 'react';
import { request } from './api';
export default function ConnectionsPanel({token,refresh}:{token:string;refresh:()=>Promise<void>}) {
  const [provider,setProvider]=useState('footballData'), [secret,setSecret]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[code,setCode]=useState('PL');
  async function run(path:string,body:unknown) {
    setBusy(true);try {const result=await request<unknown>(path,{body,token});setMessage(JSON.stringify(result,null,2));await refresh();} catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  }
  return <section className="v2-card v2-wide"><h2>Güvenli bağlantı merkezi</h2><p>Anahtarlar yalnız bu bilgisayarda saklanır. Kayıtlı değerler geri gösterilmez; her bağlantı ayrı güncellenir.</p><form onSubmit={e=>{e.preventDefault();const value=secret;setSecret('');void run('/connections/save',{provider,secret:value});}}>
    <label>Bağlantı<select value={provider} onChange={e=>{setProvider(e.target.value);setSecret('');}}><option value="pitchapi">PitchAPI · ücretsiz anahtar</option><option value="footballData">Football-data.org · ücretsiz anahtar</option><option value="apiFootball">API-Football · bağlantı duraklatıldı</option><option value="telegram">Telegram · bot tokenı</option></select></label>
    <label>Yeni gizli anahtar<input type="password" autoComplete="new-password" spellCheck={false} value={secret} onChange={e=>setSecret(e.target.value)} required maxLength={256}/></label><button className="v2-button" disabled={busy}>Yalnız seçili bağlantıyı kaydet</button></form>
    <p className="v2-caption">Kaydetmek ağ isteği göndermez. Geliştirme sunucusu yeniden yüklenirse sayfayı yenileyin.</p>
    <button className="v2-button secondary" disabled={busy} onClick={()=>void run('/football-data/verify',{})}>Football-data erişimini doğrula</button>
    <button className="v2-button secondary" disabled={busy} onClick={()=>void run('/pitchapi/verify',{})}>PitchAPI erişimini doğrula</button><p><a href="https://pitchapi.dev/get-api-key" target="_blank" rel="noreferrer">PitchAPI ücretsiz anahtar al</a></p>
    <label>Geçmiş alınacak ücretsiz organizasyon<select value={code} onChange={e=>setCode(e.target.value)}>{['PL','BL1','PD','SA','FL1','PPL','DED','ELC','BSA','CL','EC','WC'].map(c=><option key={c}>{c}</option>)}</select></label>
    <button className="v2-button secondary" disabled={busy} onClick={()=>void run('/football-data/history',{code})}>Seçili organizasyonun mevcut sezon sonuçlarını al</button>
    <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}} role="status">{message}</pre>
    <p><a href="https://www.football-data.org/client/register" target="_blank" rel="noreferrer">Football-data.org ücretsiz hesap kaydı</a></p><small>Football data provided by the Football-Data.org API. Ücretsiz sonuçlar gecikmelidir; Gol Radarı verisi değildir.</small>
  </section>;
}
