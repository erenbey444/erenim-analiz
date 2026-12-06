export class TelegramDelivery {
  constructor(store,env,{fetcher=fetch}={}){this.store=store;this.env=env;this.fetcher=fetcher;this.verified=null;this.busy=false;}
  queue(predictionId,channel='prematch') {
    const prediction=this.store.predictions().find(p=>p.id===predictionId);
    if(channel!=='prematch' || !prediction?.analysis.publishEligible || !prediction.analysis.validationId || !prediction.analysis.prediction) throw new Error('Doğrulanmış, kayıtlı maç öncesi analiz gerekiyor.');
    return this.store.event('telegram-auto-outbox',{predictionId,channel},`telegram-auto:${channel}:${predictionId}`);
  }
  async flush() {
    // No bookmaker quote feed is connected. Never turn a probability into a coupon price.
    return {status:'coupon-only-waiting-real-odds',sent:0,reason:'Tekli analiz gönderimi kapalı. Gerçek bahis oranları ve en az 2,00 toplam oranlı doğrulanmış kupon bekleniyor.'};
  }
}
