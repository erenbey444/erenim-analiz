import { createHash } from 'node:crypto';
export function telegramStatus(env = process.env) {
  const same = Boolean(env.FOOTBALL_V2_TELEGRAM_PREMATCH_CHAT_ID && env.FOOTBALL_V2_TELEGRAM_PREMATCH_CHAT_ID === env.FOOTBALL_V2_TELEGRAM_RADAR_CHAT_ID);
  return { mode:env.FOOTBALL_V2_TELEGRAM_BOT_TOKEN?'validated-only':'not-configured', realSendingEnabled:Boolean(env.FOOTBALL_V2_TELEGRAM_BOT_TOKEN&&env.FOOTBALL_V2_TELEGRAM_PREMATCH_CHAT_ID&&env.FOOTBALL_V2_TELEGRAM_RADAR_CHAT_ID&&!same),radarSendingEnabled:false,tokenConfigured: Boolean(env.FOOTBALL_V2_TELEGRAM_BOT_TOKEN),
    prematchConfigured: Boolean(env.FOOTBALL_V2_TELEGRAM_PREMATCH_CHAT_ID), radarConfigured: Boolean(env.FOOTBALL_V2_TELEGRAM_RADAR_CHAT_ID),
    distinctChannels: !same, warning: same ? 'İki kanalın ID değeri farklı olmalı.' : null };
}
export function queueTelegram(store, channel, message) {
  if (!['prematch', 'radar'].includes(channel)) throw new Error('Geçersiz Telegram kanalı');
  if (message.channel && message.channel !== channel) throw new Error('Kanal ve mesaj türü uyuşmuyor.');
  const text = String(message.text ?? '').trim(); if (!text || text.length > 4000) throw new Error('Mesaj 1–4000 karakter olmalı.');
  if (message.kind !== 'connection-test' && !message.publishEligible) throw new Error('Doğrulanmamış tahmin Telegram kuyruğuna alınamaz.');
  const key = createHash('sha256').update(`${channel}|${message.fixtureId ?? ''}|${message.kind}|${text}`).digest('hex');
  const inserted = store.event('telegram-outbox', { channel, kind: message.kind, text, status: 'simulated', fixtureId: message.fixtureId ?? null }, `telegram:${key}`);
  return { mode: 'simulation', sent: false, inserted, channel };
}
