const BASE = 'https://v3.football.api-sports.io';
export function istanbulDate(now = Date.now()) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now); }
export function validDate(value) { return /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value; }
export function normalizeApiFixture(r, fetchedAt) {
  if (!Number.isInteger(r.fixture?.id) || !Number.isInteger(r.league?.id) || !Number.isInteger(r.teams?.home?.id) || !Number.isInteger(r.teams?.away?.id) || !Number.isFinite(Date.parse(r.fixture.date))) return null;
  const kickoff = new Date(r.fixture.date).toISOString();
  const finished = r.fixture.status?.short === 'FT';
  const goals = finished ? r.score?.fulltime : r.goals;
  return { id: `api-football:${r.fixture.id}`, providerId: r.fixture.id, provider: 'api-football', date: istanbulDate(Date.parse(kickoff)), kickoff,
    leagueId: r.league.id, league: r.league.name, country: r.league.country, season: r.league.season,
    homeId: r.teams.home.id, awayId: r.teams.away.id, home: r.teams.home.name, away: r.teams.away.name,
    status: r.fixture.status?.short ?? 'UNKNOWN', minute: Number.isFinite(r.fixture.status?.elapsed) ? r.fixture.status.elapsed : null,
    homeGoals: Number.isInteger(goals?.home) ? goals.home : null, awayGoals: Number.isInteger(goals?.away) ? goals.away : null,
    fetchedAt, sourceAt: null, sourceTimeNote: 'Toplama zamanı kaynak güncelleme zamanı değildir.' };
}
export class Providers {
  constructor(store, { env = process.env, fetcher = fetch } = {}) { this.store = store; this.env = env; this.fetcher = fetcher; this.cache = new Map(); this.pending = new Map(); }
  get configured() { return this.env.FOOTBALL_V2_API_FOOTBALL_PAUSED !== 'true' && Boolean(this.env.FOOTBALL_V2_API_FOOTBALL_KEY); }
  usage() { const today = new Date().toISOString().slice(0, 10); return this.store.events('provider-request', 100000).filter(r => r.createdAt.startsWith(today)).length; }
  async api(endpoint, params, ttl = 60000) {
    if (!this.configured) throw new Error('V2 API-Football anahtarı tanımlı değil. Üretim anahtarı otomatik kopyalanmaz.');
    if (!['fixtures', 'fixtures/statistics', 'fixtures/events', 'fixtures/lineups', 'injuries', 'coachs', 'leagues', 'standings', 'status'].includes(endpoint)) throw new Error('Sağlayıcı uç noktası izinli değil.');
    const url = `${BASE}/${endpoint}?${new URLSearchParams(params)}`, cached = this.cache.get(url);
    if (cached && cached.expires > Date.now()) return cached.value;
    if (this.pending.has(url)) return this.pending.get(url);
    // The provider's status endpoint is free and must remain usable at the local cap.
    if (endpoint !== 'status' && this.usage() >= this.store.settings().dailyBudget) throw new Error('Yerel günlük API bütçesi doldu.');
    if (endpoint !== 'status') this.store.event('provider-request', { endpoint });
    const task = (async () => {
      const response = await this.fetcher(url, { method: 'GET', headers: { 'x-apisports-key': this.env.FOOTBALL_V2_API_FOOTBALL_KEY }, signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(`API-Football HTTP ${response.status}`);
      const data = await response.json();
      if (data.errors && Object.keys(data.errors).length) throw new Error('Sağlayıcı plan, kota veya parametre hatası bildirdi.');
      if (!Array.isArray(data.response) && endpoint !== 'status') throw new Error('Sağlayıcı yanıt sözleşmesi geçersiz.');
      if (data.paging?.total > 1) throw new Error('Çok sayfalı yanıt: eksik veri kaydetmemek için bu sorgu reddedildi. Lig/tarih aralığını daraltın.');
      this.cache.set(url, { expires: Date.now() + ttl, value: data.response });
      if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value);
      return data.response;
    })();
    this.pending.set(url, task);
    try { return await task; } finally { this.pending.delete(url); }
  }
  async accountStatus() {
    const result = await this.api('status', {}, 300000);
    const subscription = result?.subscription, requests = result?.requests;
    if (typeof subscription?.plan !== 'string' || !Number.isInteger(requests?.limit_day) || !Number.isInteger(requests?.current)) throw new Error('Abonelik yanıtı doğrulanamadı.');
    // Deliberately exclude identity, credentials and the original provider response.
    return { checkedAt: new Date().toISOString(), plan: subscription.plan,
      active: subscription.active === true, dailyLimit: requests.limit_day,
      dailyUsed: requests.current, scopeVerified: false,
      note: 'Paket bilgisi lig/sezon ve xG kapsamının doğrulandığı anlamına gelmez.' };
  }
  async fixtures(date, leagueId) {
    if (!validDate(date)) throw new Error('Geçersiz tarih');
    const params = { date, timezone: 'Europe/Istanbul' };
    if (leagueId) params.league = String(leagueId);
    const rows = await this.api('fixtures', params), fetchedAt = new Date().toISOString();
    const fixtures = rows.map(r => normalizeApiFixture(r, fetchedAt)).filter(Boolean);
    for (const fixture of fixtures) this.store.event('fixture', { fixture });
    return { fixtures, provider: 'api-football', fetchedAt, warning: null };
  }
  async sahadan(date) {
    if (!validDate(date)) throw new Error('Geçersiz tarih');
    const key = `sahadan:${date}`, cached = this.cache.get(key);
    if (cached && cached.expires > Date.now()) return cached.value;
    const url = new URL('https://www.sahadan.com/api/index/betting-service-bulletin-soccer');
    url.search = new URLSearchParams({ a: 'bs', e: 'bsbp', u: 'soccer', application: 'mackolik.com', language: 'tr', country: 'tr', date }).toString();
    const response = await this.fetcher(url, { method: 'GET', headers: { Accept: 'application/json', Referer: 'https://www.sahadan.com/iddaa-programi' }, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Sahadan HTTP ${response.status}; örnek veri gösterilmedi.`);
    const payload = await response.json(), groups = payload?.data?.soccer;
    if (!Array.isArray(groups)) throw new Error('Sahadan gerçek veri sözleşmesi doğrulanamadı.');
    const fetchedAt = new Date().toISOString();
    const fixtures = groups.flatMap(g => (g.matches ?? []).map(m => ({ id: `sahadan:${String(m.id ?? m.uuid ?? '')}`, provider: 'sahadan', providerId: String(m.id ?? m.uuid ?? ''),
      date, kickoff: null, displayTime: String(g.time ?? ''), league: String(g.title ?? ''), home: String(m.team_A ?? ''), away: String(m.team_B ?? ''),
      status: Number(m.status) === 3 ? 'FT' : Number(m.status) === 2 ? 'LIVE' : Number(m.status) === 1 ? 'NS' : 'UNKNOWN',
      minute: Number(m.status) === 2 && Number.isFinite(Number(m.second)) ? Math.floor(Number(m.second) / 60) : null,
      homeGoals: m.ft_A != null && Number.isInteger(Number(m.ft_A)) ? Number(m.ft_A) : null,
      awayGoals: m.ft_B != null && Number.isInteger(Number(m.ft_B)) ? Number(m.ft_B) : null, fetchedAt, sourceAt: null
    }))).filter(f => f.providerId && f.home && f.away);
    const value = { fixtures, provider: 'sahadan', fetchedAt, warning: 'Salt okunur kaynak önizlemesi. Lisans, kesin başlama zamanı ve kimlik eşlemesi doğrulanmadan tahmin yayımlanmaz.' };
    this.cache.set(key, { expires: Date.now() + 60000, value });
    return value;
  }
  async details(fixture) {
    if (fixture.provider !== 'api-football') return { missing: ['lineups', 'statistics', 'injuries', 'coaches'], note: 'Bu kaynak için lisanslı ayrıntı adaptörü yok.' };
    const results = await Promise.allSettled(['fixtures/lineups', 'fixtures/statistics', 'fixtures/events', 'injuries'].map(endpoint => this.api(endpoint, { fixture: String(fixture.providerId) })));
    const output = { errors: [] };
    ['lineups', 'statistics', 'events', 'injuries'].forEach((key, i) => {
      const r = results[i]; if (r.status === 'fulfilled') output[key] = r.value.length ? r.value : null; else output.errors.push(`${key}: ${r.reason.message}`);
    });
    // Injuries do not establish a complete suspensions list; coach is evidenced by lineup only.
    output.coaches = output.lineups?.map(l => l.coach).filter(Boolean) ?? null;
    return output;
  }
}
