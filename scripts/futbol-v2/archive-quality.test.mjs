import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDate, assessRow, partitionArchive, outcomeProbabilities, evaluateHistory } from './archive-quality.mjs';
const row = (date = '01.01.2024', score = '2-1', result = '1') => [date, 'Lig', 'Ev', 'Deplasman', score, result, 2, 3, 4, null, null];
test('calendar, missing score, same-day and blank identity are quarantined', () => {
  assert.equal(parseDate('31.02.2024'), null);
  assert.equal(parseDate('29.02.2024'), '2024-02-29');
  assert.ok(assessRow(row('05.12.2026'), 1, '2026-12-05').reasons.includes('not_before_as_of_date'));
  assert.ok(assessRow(row('01.01.2024', '-'), 1, '2026-12-05').reasons.length);
  const missing = row(); missing[2] = ' '; assert.ok(assessRow(missing, 1, '2026-12-05').reasons.length);
});
test('score determines label; missing odds never become zero or fabricated odds', () => {
  const raw = row('01.01.2024', '0-3', 'X'); raw[6] = null;
  const assessed = assessRow(raw, 1, '2026-12-05');
  assert.equal(assessed.record.outcome, '2'); assert.equal(assessed.labelMismatch, true);
  assert.equal(assessed.odds[0], null); assert.deepEqual(raw.slice(9), [null, null]);
});
test('all conflicting fixtures are held out; repeat scores count once; no input mutation', () => {
  const rows = [row(), row(), row('02.01.2024'), row('02.01.2024', '0-0', 'X')];
  const before = JSON.stringify(rows), p = partitionArchive(rows, '2026-12-05');
  assert.equal(p.accepted.length, 1); assert.equal(p.quarantined.length, 3);
  assert.equal(JSON.stringify(rows), before);
  assert.equal(p.quarantined.filter(r => r.reasons.includes('conflicting_same_day_fixture')).length, 2);
});
test('probabilities reconcile, preserve symmetry and remain finite', () => {
  const p = outcomeProbabilities(1.5, 1.5);
  assert.ok(Math.abs(p.reduce((a, b) => a + b) - 1) < 1e-12);
  assert.ok(Math.abs(p[0] - p[2]) < 1e-12);
  assert.ok(p.every(Number.isFinite));
});
test('same-day repeated history cannot create evaluation support', () => {
  const records = Array.from({ length: 150 }, (_, i) => ({ date: '2025-01-01', league: 'L', home: 'A', away: 'B', homeGoals: 1, awayGoals: 0, outcome: '1', sourceRow: i }));
  assert.deepEqual(evaluateHistory(records), {});
});
test('unsorted evaluation input is rejected instead of learning from future dates', () => {
  assert.throws(() => evaluateHistory([{ date: '2026-01-01' }, { date: '2025-01-01' }]), /Chronological/);
});
test('later results cannot alter prior-period evaluation', () => {
  const records = Array.from({ length: 110 }, (_, i) => ({ date: new Date(Date.UTC(2024, 0, i + 1)).toISOString().slice(0, 10), league: 'L', home: 'A', away: 'B', homeGoals: i % 3, awayGoals: i % 2, outcome: i % 3 > i % 2 ? '1' : i % 3 === i % 2 ? 'X' : '2' }));
  records.push({ ...records[0], date: '2025-01-01' });
  const before = evaluateHistory(records);
  const after = evaluateHistory([...records, { ...records[0], date: '2026-01-01', homeGoals: 20 }]);
  for (const key of Object.keys(before)) assert.deepEqual(after[key], before[key]);
});
