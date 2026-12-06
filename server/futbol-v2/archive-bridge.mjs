import { createHash } from 'node:crypto';
export const BRIDGE_VERSION='fixture-evidence-v1';
export const LEAGUE_BRIDGE={PL:'İngiltere Premier Lig',PD:'İspanya LaLiga',SA:'İtalya Serie A',BL1:'Almanya Bundesliga',FL1:'Fransa Ligue 1',DED:'Hollanda Eredivisie',PPL:'Portekiz Premier Lig',ELC:'İngiltere Championship',BSA:'Brezilya Serie A'};
// These are candidate hints only; every resulting ID still needs independent fixture evidence.
const NAME_HINTS={BL1:{'Bayern Münih':'FC Bayern München','Stuttgart':'VfB Stuttgart','Leipzig':'RB Leipzig',"M'gladbach":'Borussia Mönchengladbach','Frankfurt':'Eintracht Frankfurt','Dortmund':'Borussia Dortmund','Freiburg':'SC Freiburg','B. Leverkusen':'Bayer 04 Leverkusen','Wolfsburg':'VfL Wolfsburg'}};
export function identityKey(value){return String(value??'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/ı/g,'i').replace(/[^a-z0-9]+/g,' ').trim().split(' ').filter((word,i,all)=>!(['fc','cf','afc','sc','cfc'].includes(word)&&(i===0||i===all.length-1))).join(' ');}
const validScore=r=>Number.isInteger(r.homeGoals)&&Number.isInteger(r.awayGoals)&&r.homeGoals>=0&&r.awayGoals>=0;
export function reconcileOpenHistory(openRows,current,{asOf,proofCutoff}){
  const codes={'en.1':'PL','en.2':'ELC','de.1':'BL1','es.1':'PD','it.1':'SA','fr.1':'FL1'},rows=[],reports=[];
  for(const [openCode,code] of Object.entries(codes)){
    const live=current.filter(r=>r.provider==='football-data'&&r.leagueCode===code),finished=live.filter(r=>r.status==='FT'&&validScore(r)&&r.date<asOf);
    if(!live.length)continue;
    const teams=new Map();for(const r of live)for(const [id,name]of[[r.homeId,r.home],[r.awayId,r.away]]){const key=identityKey(name),ids=teams.get(key)??new Map();ids.set(id,name);teams.set(key,ids);}
    const identify=name=>{const ids=teams.get(identityKey(name));return ids?.size===1?[...ids][0]:null;};
    const candidates=[];let conflicts=0;const proof=[];
    for(const open of openRows.filter(r=>r.provider==='openfootball'&&r.leagueCode===openCode&&r.status==='FT'&&r.date<asOf&&validScore(r))){
      const home=identify(open.home),away=identify(open.away);if(!home||!away||home[0]===away[0])continue;
      const counterpart=finished.find(r=>r.date===open.date&&r.homeId===home[0]&&r.awayId===away[0]);
      if(counterpart){if(counterpart.homeGoals!==open.homeGoals||counterpart.awayGoals!==open.awayGoals){conflicts++;continue;}if(open.date<=proofCutoff)proof.push({fixtureId:counterpart.id,date:open.date});continue;}
      candidates.push({...open,provider:'football-data',sourceProvider:'openfootball',originalId:open.id,leagueCode:code,leagueId:live[0].leagueId,league:live[0].league,homeId:home[0],awayId:away[0],home:home[1],away:away[1],identityValidated:true});
    }
    const accepted=proof.length>=3&&new Set(proof.map(r=>r.date)).size>=2&&conflicts===0;
    reports.push({code,proof:proof.length,conflicts,added:accepted?candidates.length:0,accepted});
    if(accepted)rows.push(...candidates);
  }
  return {rows,reports};
}
export function buildArchiveBridge(archive,current,{asOf}={}){
  const archiveEnd=archive.filter(r=>r.date<asOf).reduce((end,r)=>r.date>end?r.date:end,'');
  const currentRows=current.filter(r=>r.provider==='football-data'&&r.status==='FT'&&validScore(r)&&r.date<asOf);
  const summaries=[],mapped=[];
  for(const [code,archiveLeague] of Object.entries(LEAGUE_BRIDGE)){
    const live=currentRows.filter(r=>r.leagueCode===code);if(!live.length)continue;
    const rows=archive.filter(r=>r.league===archiveLeague&&r.date<asOf&&validScore(r));
    const teams=new Map();for(const r of live)for(const [id,name] of [[r.homeId,r.home],[r.awayId,r.away]])teams.set(id,name);
    const canonical=new Map();for(const [id,name] of teams){const key=identityKey(name),ids=canonical.get(key)??new Set();ids.add(id);canonical.set(key,ids);}
    const dates=new Map();for(const r of live){const list=dates.get(r.date)??[];list.push(r);dates.set(r.date,list);}
    const mappings=new Map(),evidence=new Map();
    function exact(name){const ids=canonical.get(identityKey(NAME_HINTS[code]?.[name]??name));return ids?.size===1?[...ids][0]:undefined;}
    function propose(alias,id,match,row,opponent){
      const byId=evidence.get(alias)??new Map(),support=byId.get(id)??new Map();support.set(match.id,{fixtureId:match.id,date:match.date,archiveRow:row.sourceRow,opponent});byId.set(id,support);evidence.set(alias,byId);
    }
    for(let pass=0;pass<8;pass++){
      const before=mappings.size;
      for(const row of rows){
        const candidates=(dates.get(row.date)??[]).filter(r=>r.homeGoals===row.homeGoals&&r.awayGoals===row.awayGoals);
        for(const r of candidates){
          const home=mappings.get(row.home)??exact(row.home),away=mappings.get(row.away)??exact(row.away);
          if(home===r.homeId)propose(row.away,r.awayId,r,row,r.homeId);
          if(away===r.awayId)propose(row.home,r.homeId,r,row,r.awayId);
        }
      }
      for(const [alias,byId] of evidence){
        if(byId.size!==1){mappings.delete(alias);continue;}
        const [id,support]=[...byId][0], proof=[...support.values()];
        if(proof.length>=2&&new Set(proof.map(r=>r.date)).size>=2&&new Set(proof.map(r=>r.opponent)).size>=2)mappings.set(alias,id);
      }
      if(mappings.size===before)break;
    }
    // Aliases that collapse both sides of a match are never accepted.
    for(const row of rows)if(mappings.has(row.home)&&mappings.get(row.home)===mappings.get(row.away)){mappings.delete(row.home);mappings.delete(row.away);}
    const leagueId=live[0].leagueId, overlap=[],conflicts=[];let linkedRows=0,unresolvedRows=0;
    const sourceRows=[];
    for(const row of rows){
      const homeId=mappings.get(row.home),awayId=mappings.get(row.away),known=homeId!==undefined&&awayId!==undefined;
      const counterpart=known?(dates.get(row.date)??[]).find(r=>r.homeId===homeId&&r.awayId===awayId):null;
      if(counterpart){if(counterpart.homeGoals===row.homeGoals&&counterpart.awayGoals===row.awayGoals)overlap.push({archiveRow:row.sourceRow,fixtureId:counterpart.id,date:row.date});else conflicts.push({archiveRow:row.sourceRow,fixtureId:counterpart.id,date:row.date});continue;}
      if(known)linkedRows++;else unresolvedRows++;
      sourceRows.push({...row,id:`archive-linked:${row.sourceRow}`,provider:'football-data',sourceProvider:'archive',sourceRow:row.sourceRow,
        originalLeague:row.league,originalHome:row.home,originalAway:row.away,leagueId,leagueCode:code,league:live[0].league,
        homeId:homeId??`archive:${leagueId}:${identityKey(row.home)}`,awayId:awayId??`archive:${leagueId}:${identityKey(row.away)}`,
        home:teams.get(homeId)??row.home,away:teams.get(awayId)??row.away,identityValidated:known,status:'FT',kickoff:null});
    }
    const aliases=[...mappings].map(([alias,id])=>({alias,teamId:id,teamName:teams.get(id),evidence:[...(evidence.get(alias)?.get(id)?.values()??[])]}));
    const summary={code,leagueId,league:live[0].league,archiveLeague,archiveRows:rows.length,currentRows:live.length,mappedTeams:new Set(mappings.values()).size,currentTeams:teams.size,linkedRows,unresolvedRows,overlap:overlap.length,conflicts:conflicts.length,aliases,conflictRows:conflicts};
    summaries.push(summary);mapped.push(...sourceRows);
  }
  const digest=createHash('sha256').update(JSON.stringify({version:BRIDGE_VERSION,archiveEnd,asOf,summaries})).digest('hex');
  return {id:digest,version:BRIDGE_VERSION,asOf,archiveEnd,cutoff:archiveEnd,leagues:summaries,rows:mapped.map(row=>({...row,bridgeId:digest})),note:'Kimlikler aynı lig, tarih, saha ve skor üzerinden en az iki tarih ve farklı rakiple doğrulandı. Belirsiz ekipler yalnız arşiv ad alanında kalır; güncel takım kimliği atanmaz.'};
}
