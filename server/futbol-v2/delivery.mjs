import { telegramConnection } from './telegram-connect.mjs';
import {publicationMatchKey} from './publication-key.mjs';
export class TelegramDelivery {
  constructor(store,env,{fetcher=fetch}={}){this.store=store;this.env=env;this.fetcher=fetcher;this.verified=null;this.busy=false;}
  queue(predictionId,channel='prematch') {
    const prediction=this.store.predictions().find(p=>p.id===predictionId);
    if(channel!=='prematch' || !prediction?.analysis.publishEligible || !prediction.analysis.validationId || !prediction.analysis.prediction) throw new Error('Doğrulanmış, kayıtlı maç öncesi analiz gerekiyor.');
    return this.store.event('telegram-auto-outbox',{predictionId,channel},`telegram-auto:${channel}:${predictionId}`);
  }
  async flush(fixtures, approved, {blockedProviders=[]}={}) {
    if(this.busy)return {status:'busy',sent:0};this.busy=true;
    let sent=0,skipped=0;
    try {
      const attempts=new Set(this.store.events('telegram-delivery-attempt',100000).map(e=>e.outboxId));
      const pending=this.store.events('telegram-auto-outbox',1000).reverse().filter(e=>!attempts.has(e.id));
      if(!pending.length)return {status:'idle',sent:0};
      for(const item of pending.slice(0,10)){
        const record=this.store.predictions().find(p=>p.id===item.predictionId), fixture=record&&fixtures.get(record.fixture.id);
        if(record&&blockedProviders.includes(record.fixture.provider)){skipped++;continue;}
        if(!record || item.channel!=='prematch' || !fixture || fixture.status!=='NS' || fixture.kickoff!==record.fixture.kickoff || !Number.isFinite(Date.parse(fixture.kickoff)) || Date.parse(fixture.kickoff)<=Date.now() || !await approved(fixture,record.analysis.validationId)){
          this.store.event('telegram-delivery-attempt',{outboxId:item.id,status:'skipped'},`delivery-attempt:${item.id}`);
          this.store.event('telegram-delivery',{outboxId:item.id,status:'skipped',channel:item.channel,reason:'Başlama zamanı, veri veya model doğrulaması uygun değil.'});skipped++;continue;
        }
        if(!this.verified || this.verified.until<Date.now()){
          const result=await telegramConnection(this.env,{fetcher:this.fetcher});
          this.verified={until:Date.now()+300000,channels:result.channels,token:this.env.FOOTBALL_V2_TELEGRAM_BOT_TOKEN};
        }
        if(this.verified.token!==this.env.FOOTBALL_V2_TELEGRAM_BOT_TOKEN){this.verified=null;break;}
        const matchKey=publicationMatchKey(fixture);
        if(!this.store.event('telegram-match-reservation',{matchKey,predictionId:record.id},`telegram-match:${matchKey}`)){
          this.store.event('telegram-delivery-attempt',{outboxId:item.id,status:'skipped'},`delivery-attempt:${item.id}`);skipped++;continue;
        }
        // Reserve before network I/O. An ambiguous timeout is never automatically retried.
        if(!this.store.event('telegram-delivery-attempt',{outboxId:item.id,status:'started'},`delivery-attempt:${item.id}`))continue;
        const p=record.analysis.prediction, pct=n=>(100*n).toFixed(1);
        const text=`ERENİM AI | Maç öncesi analiz\n${fixture.home} – ${fixture.away}\n${fixture.league}\nBaşlama: ${new Date(fixture.kickoff).toLocaleString('tr-TR',{timeZone:'Europe/Istanbul'})}\n1X2: Ev %${pct(p.home)} · Beraberlik %${pct(p.draw)} · Deplasman %${pct(p.away)}\nModel: ${record.model}\nKaynak: ${fixture.provider==='pitchapi'?'PitchAPI':'football-data.org (gecikmeli)'}\n${record.analysis.commentary?.sections?.slice(0,2).map(s=>s.text).join('\n')??''}\nGeçmiş testler gelecekteki başarıyı garanti etmez. Kupon veya kesin sonuç değildir.`;
        try {
          const response=await this.fetcher(`https://api.telegram.org/bot${this.env.FOOTBALL_V2_TELEGRAM_BOT_TOKEN}/sendMessage`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:this.verified.channels.prematch.id,text}),signal:AbortSignal.timeout(15000)});
          const data=await response.json();
          if(!response.ok || !data.ok || !Number.isInteger(data.result?.message_id))throw new Error();
          this.store.event('telegram-delivery',{outboxId:item.id,predictionId:record.id,channel:'prematch',status:'sent',messageId:data.result.message_id});sent++;
        }catch{this.store.event('telegram-delivery',{outboxId:item.id,predictionId:record.id,channel:'prematch',status:'unknown',reason:'Gönderim doğrulanamadı; çift mesajı önlemek için otomatik tekrar kapalı.'});}
      }
      return {status:'complete',sent,skipped};
    }finally{this.busy=false;}
  }
}
