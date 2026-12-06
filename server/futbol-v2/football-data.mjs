import { istanbulDate, validDate } from './providers.mjs';
export const FREE_COMPETITIONS = ['PL','BL1','PD','SA','FL1','PPL','DED','ELC','BSA','CL','EC','WC'];
export function normalizeFootballData(row, fetchedAt = new Date().toISOString()) {
  if (![row.id,row.competition?.id,row.homeTeam?.id,row.awayTeam?.id].every(Number.isInteger) || !Number.isFinite(Date.parse(row.utcDate)) || !row.homeTeam.name || !row.awayTeam.name) return null;
  const kickoff = new Date(row.utcDate).toISOString();
  const status = { SCHEDULED:'NS', TIMED:'NS', IN_PLAY:'LIVE', PAUSED:'HT', FINISHED:'FT', POSTPONED:'PST', CANCELLED:'CANC', SUSPENDED:'SUSP' }[row.status] ?? 'UNKNOWN';
  // Extra-time / penalty totals cannot silently become regular-time training scores.
  const score = row.score?.duration === 'REGULAR' && Date.parse(kickoff)<=Date.parse(fetchedAt) ? row.score.fullTime : null;
  return { id:`football-data:${row.id}`, provider:'football-data', providerId:row.id, leagueId:row.competition.id, leagueCode:row.competition.code, league:row.competition.name,
    season:row.season?.startDate?.slice(0,4), homeId:row.homeTeam.id, awayId:row.awayTeam.id, home:row.homeTeam.name, away:row.awayTeam.name,
    date:istanbulDate(Date.parse(kickoff)), kickoff, status, minute:null,
    homeGoals:status === 'FT' && Number.isInteger(score?.home) && score.home >= 0 ? score.home : null,
    awayGoals:status === 'FT' && Number.isInteger(score?.away) && score.away >= 0 ? score.away : null,
    fetchedAt, sourceAt:Number.isFinite(Date.parse(row.lastUpdated)) ? new Date(row.lastUpdated).toISOString() : null,
    warning:'Ücretsiz sonuçlar gecikmelidir; canlı Radar kaynağı değildir.' };
}
export class FootballData {
  constructor(store, { env = process.env, fetcher = fetch } = {}) { this.store=store; this.env=env; this.fetcher=fetcher; this.cache=new Map(); this.pending=new Map(); this.cooldown=0; }
  get configured() { return Boolean(this.env.FOOTBALL_V2_FOOTBALL_DATA_KEY); }
  async request(endpoint, params = {}, ttl = 300000) {
    if (!this.configured) throw new Error('Football-data.org anahtarı tanımlı değil.');
    if (endpoint !== 'competitions' && endpoint !== 'matches' && !/^competitions\/(PL|BL1|PD|SA|FL1|PPL|DED|ELC|BSA|CL|EC|WC)\/matches$/.test(endpoint)) throw new Error('Football-data uç noktası izinli değil.');
    const url=`https://api.football-data.org/v4/${endpoint}?${new URLSearchParams(params)}`;
    const cached=this.cache.get(url); if(cached?.until>Date.now()) return cached.data;
    if(this.pending.has(url)) return this.pending.get(url);
    if(Date.now()<this.cooldown) throw new Error('Sağlayıcı bekleme süresi dolmadı; tekrar istek gönderilmedi.');
    const recent=this.store.events('football-data-request',100).filter(e=>Date.now()-Date.parse(e.createdAt)<60000);
    if(recent.length>=8) throw new Error('Ücretsiz dakika bütçesi doldu (yerel sınır 8/dk).');
    this.store.event('football-data-request',{endpoint});
    const task=(async()=>{
      let response; try {response=await this.fetcher(url,{headers:{'X-Auth-Token':this.env.FOOTBALL_V2_FOOTBALL_DATA_KEY},redirect:'error',signal:AbortSignal.timeout(15000)});} catch {throw new Error('Football-data bağlantısı başarısız; otomatik tekrar yapılmadı.');}
      const available=response.headers?.get('X-RequestsAvailable'), reset=response.headers?.get('X-RequestCounter-Reset');
      if(available!==null&&available!==undefined&&Number.isFinite(Number(available))&&Number(available)<=0)this.cooldown=Math.max(this.cooldown,Date.now()+Math.min(3600,Math.max(60,Number(reset)||60))*1000);
      if(!response.ok) {if([401,403,429].includes(response.status)) this.cooldown=Date.now()+(response.status===429?60000:3600000); throw new Error(`Football-data HTTP ${response.status}; yetki/kota kontrolü gerekli, otomatik tekrar yok.`);}
      let data; try {data=await response.json();} catch {throw new Error('Football-data JSON yanıtı geçersiz.');}
      if(data.errorCode || data.message) throw new Error('Football-data veri sorgusunu kabul etmedi.');
      this.cache.set(url,{data,until:Date.now()+ttl});return data;
    })();this.pending.set(url,task);try{return await task;}finally{this.pending.delete(url);}
  }
  async verify() {
    const data=await this.request('competitions');
    if(!Array.isArray(data.competitions)) throw new Error('Organizasyon yanıtı geçersiz.');
    return {connected:true, competitions:data.competitions.filter(c=>c.plan==='TIER_ONE' && FREE_COMPETITIONS.includes(c.code)).map(c=>({id:c.id,code:c.code,name:c.name})), liveStatsAvailable:false, note:'Erişim doğrulandı; hesap paket adı ve canlı istatistik erişimi çıkarımı yapılmadı.'};
  }
  async fixtures(from, days=1) {
    if(!validDate(from) || !Number.isInteger(days) || days<1 || days>7) throw new Error('Football-data tarih aralığı geçersiz.');
    const dateTo=new Date(Date.parse(from)+days*86400000).toISOString().slice(0,10);
    const dateFrom=new Date(Date.parse(from)-86400000).toISOString().slice(0,10);
    const data=await this.request('matches',{dateFrom,dateTo});
    return this.persist(data, f=>f.date>=from && f.date<dateTo);
  }
  persist(data, filter=()=>true) {
    if(!Array.isArray(data.matches)) throw new Error('Football-data maç yanıtı geçersiz.');
    const fetchedAt=new Date().toISOString();
    const fixtures=data.matches.map(r=>normalizeFootballData(r,fetchedAt)).filter(f=>f && filter(f));
    for(const fixture of fixtures) this.store.event('fixture',{fixture});
    return {fixtures,fetchedAt,provider:'football-data',errors:[],warning:'Football-data.org ücretsiz verisi: sonuçlar gecikmelidir. Data provided by football-data.org.'};
  }
  async history(code) {
    if(!FREE_COMPETITIONS.includes(code)) throw new Error('Ücretsiz organizasyon kodu seçin.');
    return this.persist(await this.request(`competitions/${code}/matches`,{status:'FINISHED'},21600000));
  }
}
