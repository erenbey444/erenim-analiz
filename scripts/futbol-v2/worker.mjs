// This worker calls only the loopback V2 server; validated deliveries are handled there.
const base = 'http://127.0.0.1:5174/api/futbol-v2';
const once = process.argv.includes('--once');
let running = true;
process.once('SIGINT', () => { running = false; });
process.once('SIGTERM', () => { running = false; });
do {
  let seconds = 60;
  try {
    const boot = await fetch(`${base}/bootstrap`, { signal: AbortSignal.timeout(15000) }).then(r => r.json());
    if (!boot.token) throw new Error('Yerel V2 sunucusu doğrulanamadı.');
    seconds = boot.settings.pollSeconds;
    const response = await fetch(`${base}/worker/tick`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-futbol-v2-token': boot.token }, body: '{}', signal: AbortSignal.timeout(180000) });
    const result = await response.json();
    console.log(JSON.stringify({ at: new Date().toISOString(), ...result }));
  } catch (e) { console.error(`Yerel worker: ${e.message}`); }
  if (!once && running) for (let i = 0; i < seconds && running; i++) await new Promise(resolve => setTimeout(resolve, 1000));
} while (!once && running);
