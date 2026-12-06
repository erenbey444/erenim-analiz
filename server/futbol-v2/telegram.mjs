import { createHash } from 'node:crypto';
export function telegramStatus(env = process.env) {
  const same = Boolean(env.FOOTBALL_V2_TELEGRAM_PREMATCH_CHAT_ID && env.FOOTBALL_V2_TELEGRAM_PREMATCH_CHAT_ID === env.FOOTBALL_V2_TELEGRAM_RADAR_CHAT_ID);
  return { mode:env.FOOTBALL_V2_TELEGRAM_BOT_TOKEN?'validated-only':'not-configured', realSendingEnabled:false,radarSendingEnabled:false,tokenConfigured: Boolean(env.FOOTBALL_V2_TELEGRAM_BOT_TOKEN),
    prematchConfigured: Boolean(env.FOOTBALL_V2_TELEGRAM_PREMATCH_CHAT_ID), radarConfigured: Boolean(env.FOOTBALL_V2_TELEGRAM_RADAR_CHAT_ID),
    distinctChannels: !same, warning: same ? 'İki kanalın ID değeri farklı olmalı.' : null };
}
export function queueTelegram(store, channel, message) {
  if (!['prematch', 'radar'].includes(channel)) throw new Error('Geçersiz Telegram kanalı');
  if (message.channel && message.channel !== channel) throw new Error('Kanal ve mesaj türü uyuşmuyor.');
  if(message.kind==='coupon'&&!couponAllowed(message))throw new Error('Kupon için doğrulanmış seçimler, güncel gerçek bahis oranları ve en az 2,00 toplam oran gerekir.');
  const text = String(message.text ?? '').trim(); if (!text || text.length > 4000) throw new Error('Mesaj 1–4000 karakter olmalı.');
  if (message.kind !== 'connection-test' && !message.publishEligible) throw new Error('Doğrulanmamış tahmin Telegram kuyruğuna alınamaz.');
  const key = createHash('sha256').update(`${channel}|${message.fixtureId ?? ''}|${message.kind}|${text}`).digest('hex');
  const inserted = store.event('telegram-outbox', { channel, kind: message.kind, text, status: 'simulated', fixtureId: message.fixtureId ?? null }, `telegram:${key}`);
  return { mode: 'simulation', sent: false, inserted, channel };
}

export function couponAllowed(message,now=Date.now()){
 const legs=message.legs;if(!message.publishEligible||!Array.isArray(legs)||!legs.length)return false;
 const matches=new Set();let total=1;
 for(const leg of legs){const age=now-Date.parse(leg.quote?.at);if(!leg.fixtureId||matches.has(leg.fixtureId)||leg.publishEligible!==true||!leg.validationId||leg.quote?.kind!=='bookmaker'||typeof leg.quote.provider!=='string'||!leg.quote.provider.trim()||!Number.isFinite(leg.quote.decimal)||leg.quote.decimal<=1||!Number.isFinite(age)||age<0||age>60000)return false;matches.add(leg.fixtureId);total*=leg.quote.decimal;}
 return Number.isFinite(total)&&total>=2;
}
