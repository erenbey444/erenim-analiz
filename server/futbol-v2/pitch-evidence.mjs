export function pitchEvidence(raw){
  const lineups=[],evidence=[];
  for(const [side,team]of [['home',raw.lineups?.home_team],['away',raw.lineups?.away_team]]){
    const lineup=raw.lineups?.[side];
    if(lineup?.confirmed===true){lineups.push({team:{name:team?.name},formation:lineup.formation,coach:lineup.coach});if(lineup.starters?.length)evidence.push(`${team?.name??side}: sağlayıcı ${lineup.starters.length} oyunculuk ilk 11'i doğruladı.`);}
  }
  const all=raw.stats?.periods?.find(p=>p.period.toLowerCase()==='all');
  for(const group of all?.groups??[])for(const stat of group.items??[])if(['total_shots','expected_goals','accurate_passes','passes','touches_opp_box','corners','BallPossesion'].includes(stat.key)){
    if(stat.home!==null&&stat.home!==undefined&&stat.away!==null&&stat.away!==undefined)evidence.push(`${stat.title}: ${raw.stats.home_team?.name??'Ev sahibi'} ${stat.home}, ${raw.stats.away_team?.name??'Deplasman'} ${stat.away}. Kaynak: PitchAPI, maç geneli.`);
  }
  if(raw.momentum?.points?.length)evidence.push(`Kaynakta ${raw.momentum.points.length} momentum gözlemi var; gösterge gol olasılığı olarak yorumlanmadı.`);
  return {lineups:lineups.length?lineups:null,pitchEvidence:[...new Set(evidence)],coaches:lineups.some(l=>l.coach?.name)?true:null};
}
