// Offline-only archive policy. No network, database or application imports.
export const POLICY_VERSION = '1.1.0';
export const cleanText = value => String(value ?? '').normalize('NFC').replace(/\s+/gu, ' ').trim();
export const nameKey = value => cleanText(value).toLocaleLowerCase('tr-TR');

export function parseDate(value) {
  const text = cleanText(value);
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(text);
  if (!match) return null;
  const [, d, m, y] = match;
  const date = new Date(Date.UTC(+y, +m - 1, +d));
  if (date.getUTCFullYear() !== +y || date.getUTCMonth() !== +m - 1 || date.getUTCDate() !== +d) return null;
  return `${y}-${m}-${d}`;
}

export function assessRow(raw, sourceRow, asOfDate) {
  const reasons = [];
  if (!Array.isArray(raw) || raw.length < 9) return { sourceRow, raw, reasons: ['invalid_row_shape'] };
  const date = parseDate(raw[0]);
  const league = cleanText(raw[1]), home = cleanText(raw[2]), away = cleanText(raw[3]);
  const score = /^(\d{1,3})\s*[-:]\s*(\d{1,3})$/.exec(cleanText(raw[4]));
  if (!date) reasons.push('invalid_date');
  // Today is excluded: kickoff and final-whistle timestamps are unavailable.
  if (date && date >= asOfDate) reasons.push('not_before_as_of_date');
  if (!league || !home || !away) reasons.push('missing_identity');
  if (home && nameKey(home) === nameKey(away)) reasons.push('same_team');
  if (!score) reasons.push('missing_or_invalid_full_time_score');
  const homeGoals = score ? +score[1] : null, awayGoals = score ? +score[2] : null;
  // Extreme results are retained in review, not silently interpreted as normal football.
  if (score && (homeGoals > 20 || awayGoals > 20)) reasons.push('extreme_score_requires_verification');
  const outcome = score ? homeGoals > awayGoals ? '1' : homeGoals < awayGoals ? '2' : 'X' : null;
  const odds = raw.slice(6, 9).map(v => typeof v === 'number' && Number.isFinite(v) && v > 1 ? v : null);
  const record = { sourceRow, date, league, home, away, homeGoals, awayGoals, outcome };
  const fixtureKey = JSON.stringify([date, nameKey(league), nameKey(home), nameKey(away)]);
  return { sourceRow, raw, record, fixtureKey, reasons, odds,
    labelMismatch: outcome !== null && cleanText(raw[5]) !== outcome };
}

export function partitionArchive(rows, asOfDate) {
  const assessed = rows.map((r, i) => assessRow(r, i + 2, asOfDate)); // Excel row, header is row 1.
  const groups = new Map();
  for (const r of assessed) if (!r.reasons.length) {
    const group = groups.get(r.fixtureKey) ?? [];
    group.push(r); groups.set(r.fixtureKey, group);
  }
  for (const group of groups.values()) {
    const scores = new Set(group.map(x => `${x.record.homeGoals}-${x.record.awayGoals}`));
    if (scores.size > 1) for (const r of group) r.reasons.push('conflicting_same_day_fixture');
    else for (const r of group.slice(1)) r.reasons.push('duplicate_same_day_fixture');
  }
  const accepted = assessed.filter(r => !r.reasons.length);
  const quarantined = assessed.filter(r => r.reasons.length);
  accepted.sort((a, b) => a.record.date.localeCompare(b.record.date) || a.sourceRow - b.sourceRow);
  return { accepted, quarantined };
}

function poisson(lambda, max = 50) {
  const p = [Math.exp(-lambda)];
  for (let k = 1; k <= max; k++) p.push(p[k - 1] * lambda / k);
  return p;
}
export function outcomeProbabilities(homeRate, awayRate) {
  const h = poisson(homeRate), a = poisson(awayRate);
  const p = [0, 0, 0]; // home, draw, away
  for (let i = 0; i < h.length; i++) for (let j = 0; j < a.length; j++) p[i > j ? 0 : i === j ? 1 : 2] += h[i] * a[j];
  const total = p.reduce((x, y) => x + y, 0);
  return p.map(x => x / total);
}

// Same-day observations are committed only after all predictions for that day.
// Therefore unavailable kickoff times cannot cause within-day leakage.
export function evaluateHistory(records) {
  for (let i = 1; i < records.length; i++) if (records[i].date < records[i - 1].date)
    throw new Error('Chronological input required; refusing a potentially leaking evaluation');
  const leagues = new Map(), teams = new Map();
  const metrics = {};
  const teamKey = (r, name) => JSON.stringify([nameKey(r.league), nameKey(name)]);
  const add = (key, values) => { const a = teams.get(key) ?? []; a.push(values); teams.set(key, a.slice(-20)); };
  let index = 0;
  while (index < records.length) {
    let end = index + 1;
    while (end < records.length && records[end].date === records[index].date) end++;
    for (const r of records.slice(index, end)) {
      const league = leagues.get(nameKey(r.league));
      const home = teams.get(teamKey(r, r.home)) ?? [], away = teams.get(teamKey(r, r.away)) ?? [];
      if (!league || league.count < 100 || home.length < 5 || away.length < 5) continue;
      const period = r.date >= '2026-01-01' ? 'holdout_2026' : r.date >= '2025-01-01' ? 'validation_2025' : null;
      if (!period) continue;
      const baseHome = league.home / league.count, baseAway = league.away / league.count;
      const overall = (baseHome + baseAway) / 2;
      const smooth = (history, position) => (history.reduce((sum, x) => sum + x[position], 0) + 10 * overall) / (history.length + 10);
      const rates = [Math.min(10, Math.max(0.05, baseHome * smooth(home, 0) / overall * smooth(away, 1) / overall)),
        Math.min(10, Math.max(0.05, baseAway * smooth(away, 0) / overall * smooth(home, 1) / overall))];
      const candidates = { league_poisson: outcomeProbabilities(baseHome, baseAway), team_form_poisson: outcomeProbabilities(...rates) };
      const target = r.outcome === '1' ? 0 : r.outcome === 'X' ? 1 : 2;
      for (const [model, p] of Object.entries(candidates)) {
        const key = `${period}/${model}`, metric = metrics[key] ?? { count: 0, logLoss: 0, brier: 0 };
        metric.count++; metric.logLoss -= Math.log(Math.max(1e-15, p[target]));
        metric.brier += p.reduce((sum, x, k) => sum + (x - Number(k === target)) ** 2, 0);
        metrics[key] = metric;
      }
    }
    for (const r of records.slice(index, end)) {
      const key = nameKey(r.league), league = leagues.get(key) ?? { count: 0, home: 0, away: 0 };
      league.count++; league.home += r.homeGoals; league.away += r.awayGoals; leagues.set(key, league);
      add(teamKey(r, r.home), [r.homeGoals, r.awayGoals]); add(teamKey(r, r.away), [r.awayGoals, r.homeGoals]);
    }
    index = end;
  }
  return Object.fromEntries(Object.entries(metrics).map(([key, m]) => [key, {
    count: m.count, logLoss: m.logLoss / m.count, brier: m.brier / m.count,
  }]));
}
