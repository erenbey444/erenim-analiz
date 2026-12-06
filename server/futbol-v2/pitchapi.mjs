import {istanbulDate,validDate} from './providers.mjs';
const id=value=>typeof value==='string'&&/^m_[A-Za-z0-9]{6}$/.test(value);
const numeric=value=>value===null||value===undefined||value===''?null:(Number.isFinite(Number(value))&&Number(value)>=0?Number(value):null);
export function normalizePitchMatch(row,receivedAt=new Date().toISOString()){
  if(!id(row.id)||!row.home_team?.id||!row.away_team?.id||!row.league?.id||!row.home_team.name||!row.away_team.name||!Number.isFinite(Date.parse(row.time_utc)))return null;
  const status={finished:'FT',not_started:'NS',scheduled:'NS',started:'LIVE',postponed:'PST',cancelled:'CANC'}[row.status]??'UNKNOWN';
  return {id:`pitchapi:${row.id}`,provider:'pitchapi',providerId:row.id,home:row.home_team.name,away:row.away_team.name,homeId:row.home_team.id,awayId:row.away_team.id,leagueId:row.league.id,league:row.league.name,season:row.season??null,date:istanbulDate(Date.parse(row.time_utc)),kickoff:new Date(row.time_utc).toISOString(),status,minute:null,homeGoals:status==='FT'?numeric(row.score_home):null,awayGoals:status==='FT'?numeric(row.score_away):null,fetchedAt:receivedAt,sourceAt:null};
}
export function pitchLiveSnapshot(data,receivedAt=new Date().toISOString()){
  if(!id(data.match_id)||!data.live||data.stale!==false||!Number.isFinite(Date.parse(data.fetched_at))||!Number.isFinite(data.age_seconds)||data.age_seconds<0)return null;
  if(!Number.isFinite(Date.parse(receivedAt))||Date.parse(data.fetched_at)>Date.parse(receivedAt))return null;
  // Use the older bound when server-reported age and timestamp disagree. Never make old data fresh.
  const sourceMs=Math.min(Date.parse(data.fetched_at),Date.parse(receivedAt)-data.age_seconds*1000);
  const values={};for(const s of data.stats??[])values[s.key]={home:numeric(s.home),away:numeric(s.away),title:s.title};
  const get=(...keys)=>{const s=keys.map(k=>values[k]).find(Boolean);return s?.home!==null&&s?.away!==null&&s? s.home+s.away:null;};
  return {fixtureId:`pitchapi:${data.match_id}`,provider:'pitchapi',status:data.clock?.period??'UNKNOWN',minute:numeric(data.clock?.minute),sourceAt:new Date(sourceMs).toISOString(),receivedAt,shots:get('totalShots','total_shots','shots'),shotsOnTarget:get('shotsOnTarget','shots_on_target','ShotsOnTarget'),corners:get('cornerKicks','corner_kicks','corners'),xg:get('expectedGoals','expected_goals','xg'),dangerousAttacks:null,rawStats:values,events:data.events??[],live:true,scoreHome:numeric(data.score_home),scoreAway:numeric(data.score_away),sourceLatencyMs:Date.parse(receivedAt)-sourceMs};
}
export class PitchAPI {
  constructor(store,{env=process.env,fetcher=fetch}={}){this.store=store;this.env=env;this.fetcher=fetcher;this.cache=new Map();this.pending=new Map();this.cooldown=0;}
  get configured(){return Boolean(this.env.FOOTBALL_V2_PITCHAPI_KEY);}
  async request(endpoint,params={},ttl=60000){
    if(!this.configured)throw new Error('PitchAPI ücretsiz anahtarı bekleniyor.');
    if(!/^(leagues|date\/\d{4}-\d{2}-\d{2}|leagues\/l_[A-Za-z0-9]{6}(?:\/matches)?|matches\/m_[A-Za-z0-9]{6}(?:\/(?:live|shots|momentum|events|lineups|stats|players|advanced))?)$/.test(endpoint))throw new Error('PitchAPI yolu izinli değil.');
    const url=`https://api.pitchapi.dev/v1/${endpoint}?${new URLSearchParams(params)}`,cached=this.cache.get(url);
    if(cached?.until>Date.now())return cached.data;if(this.pending.has(url))return this.pending.get(url);
    if(Date.now()<this.cooldown)throw new Error('PitchAPI bekleme süresi sürüyor; tekrar istek yok.');
    const recent=this.store.events('pitch-request',15001),now=Date.now(),today=new Date(now).toISOString().slice(0,10);
    if(recent.filter(r=>r.createdAt.slice(0,10)===today).length>=12000||recent.filter(r=>now-Date.parse(r.createdAt)<60000).length>=120)throw new Error('PitchAPI yerel ücretsiz kota sınırı.');
    if(endpoint.endsWith('/live')&&recent.filter(r=>r.live&&now-Date.parse(r.createdAt)<60000).length>=50)throw new Error('PitchAPI canlı dakika kotası.');
    this.store.event('pitch-request',{endpoint,live:endpoint.endsWith('/live')});
    const task=(async()=>{
      let response;try{response=await this.fetcher(url,{headers:{'X-API-KEY':this.env.FOOTBALL_V2_PITCHAPI_KEY},redirect:'error',signal:AbortSignal.timeout(15000)});}catch{throw new Error('PitchAPI ağına erişilemedi; anahtar gösterilmedi.');}
      const remaining=response.headers?.get('X-Quota-Remaining');
      if(remaining!==null&&remaining!==undefined&&Number(remaining)<=0)this.cooldown=Date.now()+Math.min(86400,Math.max(60,Number(response.headers.get('X-Quota-Reset'))||3600))*1000;
      if(!response.ok){if([401,403,429].includes(response.status))this.cooldown=Date.now()+(response.status===429?Math.min(86400,Math.max(60,Number(response.headers?.get('Retry-After'))||60)):3600)*1000;throw new Error(`PitchAPI HTTP ${response.status}; yetki, plan veya kota kontrolü gerekiyor. Ücretli yükseltme yapılmadı.`);}
      const json=await response.json();if(json.error||!Object.hasOwn(json,'data'))throw new Error('PitchAPI yanıt sözleşmesi geçersiz.');
      this.cache.set(url,{data:json.data,until:Date.now()+ttl});return json.data;
    })();this.pending.set(url,task);try{return await task;}finally{this.pending.delete(url);}
  }
  async verify(){const data=await this.request('leagues',{},3600000);const leagues=Array.isArray(data)?data:data.leagues;if(!Array.isArray(leagues))throw new Error('PitchAPI lig yanıtı geçersiz.');return {connected:true,count:leagues.length,liveMeasured:false,note:'Anahtar erişimi doğrulandı. Alan kapsamı ve gecikme maç bazında ölçülür.'};}
  async day(date){if(!validDate(date))throw new Error('Geçersiz PitchAPI tarihi.');const data=await this.request(`date/${date}`,{status:'all'},60000);if(!Array.isArray(data.matches))throw new Error('PitchAPI maç listesi geçersiz.');const rows=data.matches.map(r=>normalizePitchMatch(r)).filter(Boolean);for(const fixture of rows){this.store.event('fixture',{fixture});this.store.settle(fixture);}return rows;}
  async collect(){
    if(!this.configured)return {status:'key-required',sampled:0};
    const fixtures=await this.day(istanbulDate());let sampled=0;
    for(const fixture of fixtures.filter(f=>f.status==='LIVE'||f.status==='NS'&&Date.parse(f.kickoff)<=Date.now()&&Date.now()-Date.parse(f.kickoff)<10800000).slice(0,8)){
      try{const data=await this.request(`matches/${fixture.providerId}/live`,{},15000),snapshot=pitchLiveSnapshot(data);if(snapshot){this.store.event('pitch-live',{...snapshot,leagueId:fixture.leagueId,home:fixture.home,away:fixture.away});sampled++;try{const momentum=await this.request(`matches/${fixture.providerId}/momentum`,{},60000);this.store.event('pitch-momentum',{fixtureId:fixture.id,home:fixture.home,away:fixture.away,points:momentum.points??[],fetchedAt:new Date().toISOString(),sourceAt:snapshot.sourceAt});}catch{} }else this.store.event('pitch-coverage',{fixtureId:fixture.id,status:'stale-or-unavailable'});}catch{this.store.event('pitch-coverage',{fixtureId:fixture.id,status:'unavailable'});}
    }
    const scopes=new Set(this.store.events('model-validation',100).filter(r=>r.scope.provider==='pitchapi'&&r.eligible).map(r=>r.scope.leagueId));
    for(const fixture of fixtures.filter(f=>f.status==='NS'&&scopes.has(f.leagueId)&&Date.parse(f.kickoff)>Date.now()&&Date.parse(f.kickoff)-Date.now()<10800000).filter(f=>!this.store.events('pitch-details',200).some(e=>e.fixtureId===f.id&&Date.now()-Date.parse(e.createdAt)<900000)).sort((a,b)=>a.kickoff.localeCompare(b.kickoff)).slice(0,2)){
      this.store.event('pitch-details',{fixtureId:fixture.id,details:await this.details(fixture.providerId)});
    }
    return {status:'collected',fixtures:fixtures.length,sampled};
  }
  async details(matchId){if(!id(matchId))throw new Error('PitchAPI maç kimliği geçersiz.');const result={};for(const part of ['lineups','stats','momentum','shots','events']){try{result[part]=await this.request(`matches/${matchId}/${part}`,{},300000);}catch{result[part]=null;}}return result;}
}
