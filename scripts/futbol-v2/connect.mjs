// Explicitly authorized channel test. Credentials are read only from local env.
import { telegramConnection } from '../../server/futbol-v2/telegram-connect.mjs';
const env = { ...process.env,
  FOOTBALL_V2_TELEGRAM_PREMATCH_CHAT_ID: '@erenim_macanaliz',
  FOOTBALL_V2_TELEGRAM_RADAR_CHAT_ID: '@erenim_golradar',
  FOOTBALL_V2_TELEGRAM_EXPECTED_BOT: 'ErenimAI_Futbol_bot' };
try {
  const check = await telegramConnection(env);
  console.log(JSON.stringify(check));
  if (process.argv.includes('--send-tests')) for (const channel of ['prematch', 'radar']) {
    const result = await telegramConnection(env, { sendTest: true, channel });
    console.log(JSON.stringify({ channel, sent: result.sent }));
  }
} catch (e) { console.error(e.message); process.exitCode = 1; }
