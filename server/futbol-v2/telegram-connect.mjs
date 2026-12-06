// Explicit connection operations only. Never logs token-bearing Telegram URLs.
export async function telegramConnection(env, { fetcher = fetch, sendTest = false, channel } = {}) {
  const token = env.FOOTBALL_V2_TELEGRAM_BOT_TOKEN;
  const ids = { prematch: env.FOOTBALL_V2_TELEGRAM_PREMATCH_CHAT_ID, radar: env.FOOTBALL_V2_TELEGRAM_RADAR_CHAT_ID };
  if (!token || !/^\d+:[A-Za-z0-9_-]+$/.test(token)) throw new Error('Telegram bot tokenı yerelde tanımlı değil veya geçersiz.');
  if (Object.values(ids).some(id => !id || !/^(@[A-Za-z0-9_]{5,}|-100\d+)$/.test(id)) || ids.prematch === ids.radar) throw new Error('İki farklı kanal @kullanıcıadı veya -100 ile başlayan kanal ID değeri gerekiyor.');
  const api = async (method, body = {}) => {
    try {
      const response = await fetcher(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
      const data = await response.json(); if (!response.ok || !data.ok) throw new Error(); return data.result;
    } catch { throw new Error(`Telegram ${method} başarısız; bot ve kanal izinlerini kontrol edin.`); }
  };
  const bot = await api('getMe');
  if (!Number.isInteger(bot.id) || !bot.is_bot) throw new Error('Telegram bot kimliği doğrulanamadı.');
  if (env.FOOTBALL_V2_TELEGRAM_EXPECTED_BOT && bot.username?.toLowerCase() !== env.FOOTBALL_V2_TELEGRAM_EXPECTED_BOT.replace(/^@/, '').toLowerCase()) throw new Error('Token beklenen Telegram botuna ait değil; gönderim yapılmadı.');
  const channels = {};
  for (const [kind, chat_id] of Object.entries(ids)) {
    const chat = await api('getChat', { chat_id });
    if (chat.type !== 'channel' || !Number.isInteger(chat.id)) throw new Error('Hedef bir Telegram kanalı değil.');
    const member = await api('getChatMember', { chat_id: chat.id, user_id: bot.id });
    if (member.status !== 'administrator' || member.can_post_messages !== true) throw new Error('Bot iki kanalda da mesaj gönderme yetkili yönetici olmalı.');
    channels[kind] = { id: chat.id, title: chat.title, canPost: true };
  }
  if (channels.prematch.id === channels.radar.id) throw new Error('İki hedef aynı kanala yönleniyor.');
  let sent = false;
  if (sendTest) {
    if (!['prematch', 'radar'].includes(channel)) throw new Error('Test kanalı seçin.');
    await api('sendMessage', { chat_id: channels[channel].id, text: `ERENİM AI V2 — ${channel === 'prematch' ? 'Maç öncesi' : 'Gol Radarı'} bağlantı testi. Bu mesaj tahmin değildir.` }); sent = true;
  }
  return { verified: true, botUsername: bot.username, channels, sent, automaticPredictionsEnabled: false };
}
