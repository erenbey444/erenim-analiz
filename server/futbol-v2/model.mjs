import { outcomeProbabilities, nameKey } from '../../scripts/futbol-v2/archive-quality.mjs';
export const MODEL_VERSION = 'prematch-poisson-v2.1';
const DAY = 86400000;
const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
function form(rows, team, limit) {
  const recent = rows.slice(-limit);
  return { count: recent.length, points: recent.reduce((n, r) => n + (r.homeGoals === r.awayGoals ? 1 : (r.home === team ? r.homeGoals > r.awayGoals : r.awayGoals > r.homeGoals) ? 3 : 0), 0),
    scored: mean(recent.map(r => r.home === team ? r.homeGoals : r.awayGoals)),
    conceded: mean(recent.map(r => r.home === team ? r.awayGoals : r.homeGoals)),
    outcomes: recent.map(r => r.homeGoals === r.awayGoals ? 'D' : (r.home === team ? r.homeGoals > r.awayGoals : r.awayGoals > r.homeGoals) ? 'W' : 'L') };
}
export function analyzeFixture(fixture, history, now = Date.now(), {compact=false}={}) {
  const normalized = new Map();
  const key = value => { if (!normalized.has(value)) normalized.set(value, nameKey(value)); return normalized.get(value); };
  const leagueKey = key(fixture.league), homeKey = key(fixture.home), awayKey = key(fixture.away);
  // Current/future score, same-day matches and other competitions cannot become features.
  const hasIds = r => ['api-football','football-data','pitchapi'].includes(r.provider);
  const rows = history.filter(r => r.date < fixture.date && (hasIds(r)
    ? fixture.provider === r.provider && r.leagueId === fixture.leagueId
    : key(r.league) === leagueKey)).sort((a, b) => a.date.localeCompare(b.date) || (a.kickoff ?? '').localeCompare(b.kickoff ?? ''));
  const matchesTeam = (r, id, name) => hasIds(r) ? r.homeId === id || r.awayId === id : key(r.home) === key(name) || key(r.away) === key(name);
  const homeRows = rows.filter(r => matchesTeam(r, fixture.homeId, fixture.home));
  const awayRows = rows.filter(r => matchesTeam(r, fixture.awayId, fixture.away));
  // Display canonical team strings from the history so calculations do not conflate aliases.
  const orient = (r, id, name) => ({ ...r, home: (hasIds(r) ? r.homeId === id : key(r.home) === (name === fixture.home ? homeKey : awayKey)) ? name : '__opponent__' });
  const homeHistory = homeRows.map(r => orient(r, fixture.homeId, fixture.home));
  const awayHistory = awayRows.map(r => orient(r, fixture.awayId, fixture.away));
  const missing = [];
  if (rows.length < 100) missing.push('Lig için en az 100 geçmiş maç gerekiyor.');
  if (homeRows.length < 5 || awayRows.length < 5) missing.push('Her takım için en az 5 geçmiş maç gerekiyor.');
  const lastHome = homeRows.at(-1)?.date, lastAway = awayRows.at(-1)?.date;
  const age = date => date ? Math.floor((Date.parse(fixture.date) - Date.parse(date)) / DAY) : null;
  if ((age(lastHome) ?? Infinity) > 30 || (age(lastAway) ?? Infinity) > 30) missing.push('Takım geçmişi 30 günden eski veya eksik.');
  if (!hasIds(fixture) || !rows.length || rows.some(r => r.provider !== fixture.provider)) missing.push('Araştırma arşivi kimlik/sonuç doğrulaması tamamlanmadı.');
  if (fixture.status !== 'NS' || !fixture.kickoff || Date.parse(fixture.kickoff) <= now) missing.push('Gelecekteki kesin başlama saatiyle maç öncesi durum doğrulanamadı.');
  missing.push('Bu modelin güncel liglerde olasılık kalibrasyonu henüz doğrulanmadı.');
  const baseHome = mean(rows.map(r => r.homeGoals)), baseAway = mean(rows.map(r => r.awayGoals));
  let prediction = null;
  if (rows.length >= 100 && homeRows.length >= 5 && awayRows.length >= 5 && age(lastHome) <= 30 && age(lastAway) <= 30 && baseHome > 0 && baseAway > 0) {
    const overall = (baseHome + baseAway) / 2;
    const smooth = (rs, who, kind) => { const recent = rs.slice(-20); return (recent.reduce((s, r) => s + (r.home === who ? r[kind === 'attack' ? 'homeGoals' : 'awayGoals'] : r[kind === 'attack' ? 'awayGoals' : 'homeGoals']), 0) + 10 * overall) / (recent.length + 10); };
    const h = Math.max(.05, Math.min(10, baseHome * smooth(homeHistory, fixture.home, 'attack') / overall * smooth(awayHistory, fixture.away, 'defend') / overall));
    const a = Math.max(.05, Math.min(10, baseAway * smooth(awayHistory, fixture.away, 'attack') / overall * smooth(homeHistory, fixture.home, 'defend') / overall));
    const probabilities = outcomeProbabilities(h, a), scores = [];
    const poisson = (rate, n) => { let p = Math.exp(-rate); for (let i = 1; i <= n; i++) p *= rate / i; return p; };
    if(!compact)for (let i = 0; i <= 15; i++) for (let j = 0; j <= 15; j++) scores.push({ score: `${i}-${j}`, probability: poisson(h, i) * poisson(a, j) });
    const under25 = Math.exp(-(h + a)) * (1 + h + a + (h + a) ** 2 / 2);
    prediction = { homeRate: h, awayRate: a, home: probabilities[0], draw: probabilities[1], away: probabilities[2], over25: 1 - under25, under25,
      bothTeamsScore: (1 - Math.exp(-h)) * (1 - Math.exp(-a)), scores: scores.sort((x, y) => y.probability - x.probability).slice(0, 5),
      disclaimer: 'Araştırma hesabı; gol oranları şut bazlı xG değildir. İlk yarı olasılığı veri yokken üretilmez.' };
  }
  if(compact)return {fixtureId:fixture.id,model:MODEL_VERSION,prediction,missing,publishEligible:false,status:prediction?'research':'insufficient'};
  const periods = [5, 10, 20];
  const comparisons=[];
  for(const [team,teamHistory] of [[fixture.home,homeHistory],[fixture.away,awayHistory]]){
    const recent=teamHistory.slice(-10), f=form(teamHistory,team,10);
    if(f.count)comparisons.push(`${team}: mevcut son ${f.count} maçta ${f.points} puan; maç başına ${f.scored.toFixed(2)} gol, ${f.conceded.toFixed(2)} yenilen gol. ${recent.filter(r=>(r.home===team?r.awayGoals:r.homeGoals)===0).length} maçta gol yemedi.`);
    if(teamHistory.length>=10){const last=form(teamHistory,team,5),previous=form(teamHistory.slice(0,-5),team,5);comparisons.push(`${team}: son 5 maçta ${last.points}, önceki 5 maçta ${previous.points} puan. Rakipler ve maç koşulları farklı olduğundan bu fark tek başına taktik değişim kanıtı değildir.`);}
  }
  const homeVenue=form(homeHistory.filter(r=>r.home===fixture.home),fixture.home,20), awayVenue=form(awayHistory.filter(r=>r.home!==fixture.away),fixture.away,20);
  if(homeVenue.count&&awayVenue.count)comparisons.push(`Saha ayrımı: ev sahibinin ${homeVenue.count} iç saha maçında gol ortalaması ${homeVenue.scored.toFixed(2)}; deplasman ekibinin ${awayVenue.count} dış saha maçında ${awayVenue.scored.toFixed(2)}. Örnek sayıları farklı olabilir.`);
  const h2h = rows.filter(r => matchesTeam(r, fixture.homeId, fixture.home) && matchesTeam(r, fixture.awayId, fixture.away)).slice(-10);
  return { fixtureId: fixture.id, model: MODEL_VERSION, calculatedAt: new Date(now).toISOString(), publishEligible: false,
    status: prediction ? 'research' : 'insufficient', missing, prediction,
    evidence: { leagueMatches: rows.length, homeMatches: homeRows.length, awayMatches: awayRows.length, lastHome, lastAway,
      homeForm: Object.fromEntries(periods.map(n => [n, form(homeHistory, fixture.home, n)])),
      awayForm: Object.fromEntries(periods.map(n => [n, form(awayHistory, fixture.away, n)])),
      homeVenue: form(homeHistory.filter(r => r.home === fixture.home), fixture.home, 20),
      awayVenue: form(awayHistory.filter(r => r.home !== fixture.away), fixture.away, 20),
      h2h: h2h.map(r => ({ date: r.date, home: r.home, away: r.away, score: `${r.homeGoals}-${r.awayGoals}` })) },
    tactical: tacticalAssessment(fixture.details), comparison:comparisons,
  };
}

export function tacticalAssessment(details) {
  const evidence = [], missing = [];
  if(Array.isArray(details?.pitchEvidence))evidence.push(...details.pitchEvidence);
  for (const key of ['lineups', 'injuries', 'coaches', 'statistics']) if (!details?.[key]) missing.push(key);
  if (details?.lineups) for (const side of details.lineups) {
    if (side.formation) evidence.push(`${side.team?.name ?? 'Takım'}: sağlayıcının bildirdiği diziliş ${side.formation}.`);
    if (side.coach?.name) evidence.push(`Teknik direktör: ${side.coach.name}.`);
  }
  if (details?.statistics) for (const side of details.statistics) {
    const value = type => {
      const raw = side.statistics?.find(stat => stat.type === type)?.value;
      if (raw === null || raw === undefined || raw === '') return null;
      const n = Number(String(raw).replace('%', '')); return Number.isFinite(n) && n >= 0 ? n : null;
    };
    const shots = value('Total Shots'), onTarget = value('Shots on Goal'), possession = value('Ball Possession');
    const label = side.team?.name ?? 'Takım';
    if (shots !== null && onTarget !== null && onTarget <= shots) evidence.push(`${label}: bu maçın kaynak istatistiğinde ${shots} şut, ${onTarget} isabetli şut${shots > 0 ? ` (isabet oranı %${(100 * onTarget / shots).toFixed(1)})` : ''}.`);
    if (possession !== null && possession <= 100) evidence.push(`${label}: bu maçta topa sahip olma %${possession}. Bu değer tek başına hücum baskısı veya gol sinyali değildir.`);
  }
  if (details?.injuries?.length) evidence.push(`Sağlayıcı bu fikstür için ${details.injuries.length} eksik oyuncu kaydı bildirdi; tam cezalı listesi ve oyuncu etkisi ayrıca doğrulanmalı.`);
  return { evidence, missing, verdict: evidence.length ? 'Gözlenen kadro bilgisi; oyun anlayışı için ek kanıt gerekir.' : 'Taktik yorum için doğrulanmış kadro ve istatistik verisi yok.' };
}
