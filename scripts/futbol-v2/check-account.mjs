// Read-only account verification. Never prints the key or provider identity fields.
import { Providers } from '../../server/futbol-v2/providers.mjs';
const store = { events: () => [], settings: () => ({ dailyBudget: 0 }), event: () => {} };
const provider = new Providers(store);
if (!provider.configured) {
  console.log('Paket doğrulanamadı: FOOTBALL_V2_API_FOOTBALL_KEY yerelde tanımlı değil. Ücretli servis başlatılmadı.');
  process.exitCode = 2;
} else {
  try { console.log(JSON.stringify(await provider.accountStatus(), null, 2)); }
  catch { console.error('Hesap doğrulaması başarısız. Anahtar veya sağlayıcı yanıtı yazdırılmadı.'); process.exitCode = 1; }
}
