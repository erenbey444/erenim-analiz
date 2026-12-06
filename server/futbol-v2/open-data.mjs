import { createHash } from 'node:crypto';
import { validDate, istanbulDate } from './providers.mjs';
export const OPEN_LEAGUES = ['en.1', 'en.2', 'de.1', 'es.1', 'it.1', 'fr.1'];
export function normalizeOpenData(data, code, season, now = Date.now()) {
  if (!OPEN_LEAGUES.includes(code) || !Array.isArray(data?.matches) || typeof data.name !== 'string') throw new Error('Açık veri sözleşmesi geçersiz.');
  const today = istanbulDate(now), fetchedAt = new Date(now).toISOString();
  const rows = data.matches.flatMap(m => {
    if (!validDate(m.date) || typeof m.team1 !== 'string' || typeof m.team2 !== 'string' || !m.team1.trim() || !m.team2.trim() || m.team1 === m.team2) return [];
    const score = m.score?.ft;
    const finished = m.date < today && Array.isArray(score) && score.length === 2 && score.every(n => Number.isInteger(n) && n >= 0 && n <= 30);
    const id = createHash('sha256').update(`${code}|${season}|${m.date}|${m.team1}|${m.team2}`).digest('hex').slice(0, 24);
    return [{ id: `openfootball:${id}`, provider: 'openfootball', leagueCode: code, league: data.name.replace(/\s+\d{4}\/\d{2,4}$/, ''), season,
      date: m.date, kickoff: null, displayTime: null, home: m.team1, away: m.team2,
      status: finished ? 'FT' : m.date >= today ? 'NS' : 'UNKNOWN', minute: null,
      homeGoals: finished ? score[0] : null, awayGoals: finished ? score[1] : null,
      fetchedAt, sourceAt: null, license: 'CC0-1.0', sourceUrl: `https://github.com/openfootball/football.json/blob/master/${season}/${code}.json` }];
  });
  return [...new Map(rows.map(r => [r.id, r])).values()];
}
export async function loadOpenSeason(code, season, fetcher = fetch) {
  if (!OPEN_LEAGUES.includes(code) || !/^20\d{2}-\d{2}$/.test(season)) throw new Error('Açık veri lig/sezonu geçersiz.');
  const response = await fetcher(`https://raw.githubusercontent.com/openfootball/football.json/master/${season}/${code}.json`, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`OpenFootball ${code} ${season}: HTTP ${response.status}`);
  const text = await response.text(); if (text.length > 2000000) throw new Error('Açık veri dosyası sınırı aşıldı.');
  return normalizeOpenData(JSON.parse(text), code, season);
}
