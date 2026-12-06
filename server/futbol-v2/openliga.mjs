// ODbL source remains isolated; never joins the calibrated Football-data history.
export const OPENLIGA_ATTRIBUTION='Veri: OpenLigaDB (www.openligadb.de), ODbL 1.0';
export function normalizeOpenLiga(row,receivedAt=new Date().toISOString()){
  if(!Number.isInteger(row.matchID)||!row.team1?.teamName||!row.team2?.teamName||!Number.isFinite(Date.parse(row.matchDateTimeUTC)))return null;
  const score=row.matchResults?.find(r=>r.resultTypeKind==='After90Minutes'||r.resultTypeID===2);
  // Provider's unzoned update timestamp has an unspecified DST offset: never guess UTC.
  const sourceAt=typeof row.lastUpdateDateTime==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(row.lastUpdateDateTime)&&Number.isFinite(Date.parse(row.lastUpdateDateTime))?new Date(row.lastUpdateDateTime).toISOString():null;
  const age=sourceAt?Date.parse(receivedAt)-Date.parse(sourceAt):null;
  return {id:`openliga:${row.matchID}`,home:row.team1.teamName,away:row.team2.teamName,league:row.leagueName,kickoff:new Date(row.matchDateTimeUTC).toISOString(),status:row.matchIsFinished?'FT':'SCHEDULE_UNCONFIRMED',homeGoals:Number.isInteger(score?.pointsTeam1)?score.pointsTeam1:null,awayGoals:Number.isInteger(score?.pointsTeam2)?score.pointsTeam2:null,receivedAt,sourceAt,latencySeconds:age!==null&&age>=0?Math.round(age/1000):null,radarEligible:false};
}
export class OpenLiga {
  constructor(store,{fetcher=fetch,clock=Date.now,random=Math.random}={}){this.store=store;this.fetcher=fetcher;this.clock=clock;this.random=random;this.failures=0;this.nextAt=0;this.pending=null;}
  async poll(){
    if(this.pending)return this.pending;
    const previous=this.store.events('openliga-feed',1)[0];
    if(this.clock()<this.nextAt)return previous??{matches:[],status:'waiting',attribution:OPENLIGA_ATTRIBUTION};
    this.pending=this.retrieve(previous).finally(()=>{this.pending=null;});return this.pending;
  }
  nextPoll(matches){
    const now=this.clock(),pending=matches.filter(m=>m.status!=='FT');
    const active=pending.some(m=>now-Date.parse(m.kickoff)>=0&&now-Date.parse(m.kickoff)<10800000);
    const next=pending.map(m=>Date.parse(m.kickoff)-now+30000).filter(ms=>ms>0);
    return now+(active?60000:Math.min(21600000,...next))+Math.floor(this.random()*15000);
  }
  async retrieve(previous){
    const fetchJSON=async endpoint=>{const r=await this.fetcher(`https://api.openligadb.de/${endpoint}`,{headers:{'User-Agent':'ErenimAI-FutbolV2/2 (+https://erenimanaliz.com)'},redirect:'error',signal:AbortSignal.timeout(12000)});if(!r.ok)throw new Error('Kaynak geçici olarak erişilemiyor.');return r.json();};
    try{
      const season=new Date(this.clock()).getUTCFullYear()-(new Date(this.clock()).getUTCMonth()<6?1:0);
      let changed=null;
      if(Number.isInteger(previous?.round)&&this.clock()-Date.parse(previous.receivedAt)<21600000){
        changed=await fetchJSON(`getlastchangedate/bl1/${previous.season}/${previous.round}`);
        if(typeof changed!=='string')throw new Error('Değişiklik zamanı geçersiz.');
        if(previous.changeMarker===changed){this.nextAt=this.nextPoll(previous.matches);return previous;}
      }
      const raw=await fetchJSON('getmatchdata/bl1');if(!Array.isArray(raw))throw new Error('Maç yanıtı geçersiz.');
      const round=raw[0]?.group?.groupOrderID??null,leagueSeason=raw[0]?.leagueSeason??season;
      if(Number.isInteger(round)&&(!changed||previous?.round!==round))changed=await fetchJSON(`getlastchangedate/bl1/${leagueSeason}/${round}`);
      const receivedAt=new Date(this.clock()).toISOString(),matches=raw.map(r=>normalizeOpenLiga(r,receivedAt)).filter(Boolean);
      const value={matches,receivedAt,round,season:leagueSeason,changeMarker:changed,status:'score-only',attribution:OPENLIGA_ATTRIBUTION,license:'https://www.openligadb.de/lizenz',warning:'Topluluk skor kaynağı; maçın canlı durumu ve kesin veri gecikmesi doğrulanamayabilir. Şut, xG ve baskı verisi yok; Radar sinyali üretmez.'};
      this.store.event('openliga-feed',value);this.failures=0;this.nextAt=this.nextPoll(matches);return value;
    }catch{
      this.failures++;this.nextAt=this.clock()+Math.min(21600000,600000*2**Math.min(this.failures,5));
      this.store.event('openliga-status',{status:'unavailable',checkedAt:new Date(this.clock()).toISOString()});
      return {...(previous??{matches:[],attribution:OPENLIGA_ATTRIBUTION}),status:'cached-or-unavailable',warning:'Kaynağa erişilemedi; varsa önceki kayıt gösteriliyor. Radar kapalı.'};
    }
  }
}
