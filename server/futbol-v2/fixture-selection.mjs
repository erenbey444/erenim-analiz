const NATIVE={PL:'Premier League',PD:'LaLiga',SA:'Serie A',BL1:'Bundesliga',FL1:'Ligue 1',DED:'Eredivisie',PPL:'Liga Portugal'};
export function preferredFixtures(fixtures,reports,start,until){
  const names=new Set(reports.filter(r=>r.scope.provider==='pitchapi'&&r.eligible).map(r=>r.scope.league));
  const nativeIds=new Set(reports.filter(r=>r.scope.provider==='pitchapi'&&r.eligible).map(r=>r.scope.leagueId));
  const replaced=new Set(Object.entries(NATIVE).filter(([,name])=>names.has(name)&&fixtures.some(f=>f.provider==='pitchapi'&&f.league===name&&f.date>=start&&f.date<until)).map(([code])=>code));
  return fixtures.filter(f=>(f.provider==='football-data'&&!replaced.has(f.leagueCode)||f.provider==='pitchapi'&&nativeIds.has(f.leagueId))&&f.date>=start&&f.date<until).sort((a,b)=>(a.kickoff??a.date).localeCompare(b.kickoff??b.date));
}
