import { randomBytes, timingSafeEqual } from 'node:crypto';
import { FootballService } from './service.mjs';
import { queueTelegram } from './telegram.mjs';
import { telegramConnection } from './telegram-connect.mjs';
import { saveSecret } from './secrets.mjs';
const PREFIX = '/api/futbol-v2';
export function createLocalApi(root, options = {}) {
  const service = options.service ?? new FootballService(root, options);
  const token = randomBytes(32).toString('hex');
  const send = (res, status, data) => { if(res.destroyed||res.writableEnded)return;res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(data)); };
  const middleware = async (req, res, next) => {
    const host = req.headers.host ?? '';
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host)) return send(res, 403, { error: 'Yalnız localhost erişimi izinli.' });
    const pathname = new URL(req.url, `http://${host}`).pathname;
    let decoded;
    try { decoded = decodeURIComponent(pathname); } catch { return send(res, 400, { error: 'Geçersiz URL.' }); }
    if (/(?:^|\/)(?:\.local|\.git|\.env[^/]*)(?:\/|$)/.test(decoded)) return send(res, 403, { error: 'Özel yerel dosyalara HTTP erişimi kapalı.' });
    if (!pathname.startsWith('/api/')) return next();
    if (!pathname.startsWith(`${PREFIX}/`)) return send(res, 403, { error: 'İzole V2 sunucusunda eski/üretim API yolları kapalı.' });
    const origin = req.headers.origin;
    if (origin && origin !== `http://${host}`) return send(res, 403, { error: 'Farklı origin isteği engellendi.' });
    if (req.headers['sec-fetch-site'] === 'cross-site') return send(res, 403, { error: 'Cross-site istek engellendi.' });
    const route = pathname.slice(PREFIX.length), url = new URL(req.url, `http://${host}`);
    if(service.store.closed)return send(res,503,{error:'Yerel servis yeniden başlatılıyor; kısa süre sonra yenileyin.'});
    try {
      if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { error: 'Yöntem izinli değil.' });
      if (req.method === 'GET') {
        if (route === '/bootstrap') return send(res, 200, { ...await service.bootstrap(), token });
        if (route === '/fixtures') return send(res, 200, await service.listFixtures(url.searchParams.get('date'), Number(url.searchParams.get('days') ?? 1), url.searchParams.get('provider') ?? 'auto'));
        if (route === '/analysis') return send(res, 200, await service.analysis(url.searchParams.get('id'), url.searchParams.get('details') === '1'));
        if (route === '/research') return send(res, 200, await service.researchExample());
        return send(res, 404, { error: 'Uç nokta bulunamadı.' });
      }
      const supplied = Buffer.from(String(req.headers['x-futbol-v2-token'] ?? ''));
      const expected = Buffer.from(token);
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return send(res, 403, { error: 'Yerel oturum anahtarı gerekiyor.' });
      if (!req.headers['content-type']?.startsWith('application/json')) return send(res, 415, { error: 'JSON gerekiyor.' });
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += Buffer.byteLength(chunk); if (size > 32768) throw new Error('İstek boyutu sınırı aşıldı.'); chunks.push(Buffer.from(chunk)); }
      const text = Buffer.concat(chunks).toString('utf8');
      let input; try {input=JSON.parse(text || '{}');} catch {throw new Error('Geçersiz JSON; istek içeriği yazdırılmadı.');}
      if (route === '/connections/save') return send(res,200,await saveSecret(root,input.provider,input.secret,service.env));
      if (route === '/football-data/verify') return send(res,200,await service.footballData.verify());
      if (route === '/pitchapi/verify') return send(res,200,await service.pitch.verify());
      if (route === '/football-data/history') {
        const result=await service.footballData.history(input.code);
        for(const fixture of result.fixtures) service.fixtures.set(fixture.id,fixture);
        return send(res,200,{count:result.fixtures.length,provider:result.provider,warning:result.warning});
      }
      if (route === '/settings') return send(res, 200, { settings: service.configure(input) });
      if (route === '/models/validate') return send(res,202,service.startValidation());
      if (route === '/telegram/dispatch-validated') return send(res,200,await service.publishValidated());
      if (route === '/provider/status') return send(res, 200, await service.providers.accountStatus());
      if (route === '/telegram/verify') {
        const result=await telegramConnection(service.env);service.store.event('telegram-connection',{verified:result.verified,botUsername:result.botUsername});
        return send(res,200,result);
      }
      if (route === '/telegram/send-test') return send(res, 200, await telegramConnection(service.env, { sendTest: true, channel: input.channel }));
      if (route === '/open-data/sync') return send(res, 200, await service.syncOpenData());
      if (route === '/reports/run') return send(res, 200, await service.scheduledReports());
      if (route === '/notifications/read') {
        const notes = service.store.notifications();
        for (const note of notes) if (input.all === true || note.id === input.id) service.store.event('notification-read', { notificationId: note.id }, `read:${note.id}`);
        return send(res, 200, { notifications: service.store.notifications() });
      }
      if (route === '/telegram/test') {
        const result = queueTelegram(service.store, input.channel, { kind: 'connection-test', text: `[YEREL GÖNDERİM SİMÜLASYONU] ${input.channel === 'prematch' ? 'Maç Öncesi Analiz' : 'Canlı Gol Radarı'} kanalı bağlantı testi. Tahmin değildir.` });
        service.store.addNotification({ title: 'Telegram kanal simülasyonu', body: `${input.channel === 'prematch' ? 'Maç öncesi' : 'Gol Radarı'} test mesajı yerel kuyruğa alındı. Gerçek gönderim yapılmadı.`, kind: 'system', fixtureId: null }, `telegram-test:${input.channel}`);
        return send(res, 200, result);
      }
      if (route === '/backfill/plan') return send(res, 200, service.backfillPlan(input));
      if (route === '/backfill/run') return send(res, 200, await service.backfill(input));
      if (route === '/worker/tick') {const result=await service.tick();const publication=await service.syncPublic();service.store.event('worker-heartbeat',{status:result.status,sent:result.delivery?.sent??0});return send(res,200,{...result,publication});}
      return send(res, 404, { error: 'Uç nokta bulunamadı.' });
    } catch (e) {
      // No stack, headers, credentials or third-party raw error bodies are returned.
      try{service.store.event('error', { module: route, message: String(e.message).slice(0, 300) });}catch{}
      return send(res, 400, { error: String(e.message).slice(0, 300) });
    }
  };
  return { middleware, service };
}
