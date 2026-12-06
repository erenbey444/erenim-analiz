// All fixtures in this file are explicitly synthetic, in-memory test inputs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { LocalStore } from '../../server/futbol-v2/store.mjs';
import { Providers, normalizeApiFixture } from '../../server/futbol-v2/providers.mjs';
import { analyzeFixture, tacticalAssessment } from '../../server/futbol-v2/model.mjs';
import { assessRadar, windowFeatures } from '../../server/futbol-v2/radar.mjs';
import { queueTelegram, telegramStatus } from '../../server/futbol-v2/telegram.mjs';
import { FootballService } from '../../server/futbol-v2/service.mjs';
import { createLocalApi } from '../../server/futbol-v2/http.mjs';
const now = Date.parse('2026-12-06T10:00:00Z');
const fixture = { id: 'api-football:1', provider: 'api-football', providerId: 1, leagueId: 10, homeId: 1, awayId: 2, home: 'Test A', away: 'Test B', league: 'Test League', date: '2026-12-06', kickoff: '2026-12-06T15:00:00Z', status: 'NS' };
const history = Array.from({ length: 120 }, (_, i) => ({ ...fixture, date: new Date(Date.UTC(2026, 7, i + 1)).toISOString().slice(0,10), homeGoals: i % 3, awayGoals: i % 2 }));
function local(t) { const s = new LocalStore(':memory:'); t.after(() => s.close()); return s; }
function eligiblePrediction() { return { publishEligible: true, model: 'SYNTHETIC-TEST-ONLY', prediction: { home: .5, draw: .3, away: .2 } }; }

test('prematch probabilities reconcile and same/future-day scores cannot leak', () => {
  const a = analyzeFixture(fixture, history, now);
  assert.equal(a.status, 'research'); assert.equal(a.publishEligible, false);
  assert.ok(Math.abs(a.prediction.home + a.prediction.draw + a.prediction.away - 1) < 1e-10);
  assert.ok(a.prediction.over25 + a.prediction.under25 === 1);
  const future = [{ ...fixture, homeGoals: 20, awayGoals: 0 }, { ...fixture, date: '2027-01-01', homeGoals: 20, awayGoals: 0 }];
  assert.deepEqual(analyzeFixture(fixture, [...history, ...future], now).prediction, a.prediction);
  assert.deepEqual(analyzeFixture(fixture, [...history].reverse(), now).prediction, a.prediction);
  assert.equal(a.evidence.homeForm[5].count, 5); assert.equal(a.evidence.homeForm[20].count, 20);
});
test('other provider IDs and competitions do not feed a team model', () => {
  const unrelated = history.map(r => ({ ...r, leagueId: 999 }));
  const output = analyzeFixture(fixture, unrelated, now);
  assert.equal(output.prediction, null); assert.equal(output.evidence.leagueMatches, 0);
});
test('incomplete and old history cannot produce published probabilities or invented tactics', () => {
  const a = analyzeFixture(fixture, history.slice(0, 3), now);
  assert.equal(a.prediction, null); assert.equal(a.publishEligible, false); assert.ok(a.missing.length);
  assert.equal(tacticalAssessment(null).evidence.length, 0);
  const tactics = tacticalAssessment({ lineups: [{ team: { name: 'Test A' }, formation: '4-3-3', coach: { name: 'Test Coach' } }] });
  assert.equal(tactics.evidence.length, 2); assert.ok(!tactics.verdict.includes('hücumcu'));
  const stats = tacticalAssessment({ statistics: [{ team: { name: 'Test A' }, statistics: [{ type: 'Total Shots', value: 10 }, { type: 'Shots on Goal', value: 4 }, { type: 'Ball Possession', value: '60%' }] }] });
  assert.match(stats.evidence[0], /40.0/); assert.match(stats.evidence[1], /tek başına/);
});
test('prediction ledger rejects backdated or unapproved entries and SQL updates/deletes', t => {
  const s = local(t); assert.throws(() => s.recordPrediction(fixture, { ...eligiblePrediction(), publishEligible: false }, now));
  assert.throws(() => s.recordPrediction({ ...fixture, kickoff: '2026-12-01T00:00:00Z' }, eligiblePrediction(), now));
  const id = s.recordPrediction(fixture, eligiblePrediction(), now);
  assert.throws(() => s.db.prepare('UPDATE predictions SET model=? WHERE id=?').run('changed', id), /immutable/);
  assert.throws(() => s.db.prepare('DELETE FROM predictions WHERE id=?').run(id), /immutable/);
  assert.throws(() => s.recordPrediction(fixture, eligiblePrediction(), now), /UNIQUE/);
});
test('results are separate, idempotent and score proper probabilistic metrics', t => {
  const s = local(t); s.recordPrediction(fixture, eligiblePrediction(), now);
  assert.equal(s.settle({ ...fixture, status: 'LIVE', homeGoals: 2, awayGoals: 0 }, now + 86400000), false);
  assert.equal(s.settle({ ...fixture, status: 'FT', homeGoals: 2, awayGoals: 0 }, now + 86400000), true);
  assert.equal(s.settle({ ...fixture, status: 'FT', homeGoals: 0, awayGoals: 2 }, now + 86400000), false);
  const m = s.metrics(); assert.equal(m.settled, 1); assert.equal(m.groups.all.count, 1);
  assert.ok(Math.abs(m.groups.all.logLoss + Math.log(.5)) < 1e-12);
  assert.ok(Math.abs(m.groups.all.brier - .38) < 1e-12);
});
test('notification reads persist and duplicates do not multiply', t => {
  const s = local(t); assert.equal(s.addNotification({ title: 'Test', body: 'Synthetic' }, 'one'), true);
  assert.equal(s.addNotification({ title: 'Test', body: 'Synthetic' }, 'one'), false);
  const note = s.notifications()[0]; assert.equal(note.read, false);
  s.event('notification-read', { notificationId: note.id }, `read:${note.id}`); assert.equal(s.notifications()[0].read, true);
});
test('performance periods respect Istanbul midnight and Monday boundary', t => {
  const s = local(t), at = Date.parse('2026-12-06T22:30:00Z');
  const f = { ...fixture, date: '2026-12-08', kickoff: '2026-12-08T10:00:00Z' };
  s.recordPrediction(f, eligiblePrediction(), at);
  s.settle({ ...f, status: 'FT', homeGoals: 1, awayGoals: 0 }, at + 3 * 86400000);
  assert.equal(s.metrics().groups['day:2026-12-07'].count, 1);
  assert.equal(s.metrics().groups['week:2026-12-07'].count, 1);
});
test('two Telegram queues remain separated and never perform network sends', t => {
  const s = local(t); const msg = { kind: 'connection-test', text: 'SYNTHETIC TEST' };
  assert.equal(queueTelegram(s, 'prematch', msg).sent, false); assert.equal(queueTelegram(s, 'radar', msg).inserted, true);
  assert.equal(queueTelegram(s, 'prematch', msg).inserted, false); assert.equal(s.events('telegram-outbox').length, 2);
  assert.throws(() => queueTelegram(s, 'radar', { ...msg, channel: 'prematch' }));
  assert.throws(() => queueTelegram(s, 'radar', { kind: 'prediction', text: 'unvalidated' }));
  assert.equal(telegramStatus({ FOOTBALL_V2_TELEGRAM_PREMATCH_CHAT_ID: 'same', FOOTBALL_V2_TELEGRAM_RADAR_CHAT_ID: 'same' }).distinctChannels, false);
});
const snapshots = Array.from({ length: 11 }, (_, i) => ({ receivedAt: new Date(now - (10 - i) * 60000).toISOString(), sourceAt: new Date(now - (10 - i) * 60000 - 3000).toISOString(), status: '2H', shots: i * 2, shotsOnTarget: i, corners: i, xg: i * .1, dangerousAttacks: i * 3 }));
const radarModel = { calibrated: true, validation: { outOfSample: true, datasetHash: 'SYNTHETIC-TEST-ONLY', brier: .1, logLoss: .2 }, horizonMinutes: 5, intercept: -3, coefficients: { shots: .1, shotsOnTarget: .1, corners: .1, xg: .1 } };
test('radar windows use actual deltas; absent, delayed or unvalidated data suppress predictions', () => {
  assert.equal(windowFeatures(snapshots, now).windows[5].shots, 10);
  assert.equal(assessRadar(snapshots, null, now).probability, null);
  assert.equal(assessRadar(snapshots.map(s => ({ ...s, sourceAt: null })), radarModel, now).eligible, false);
  assert.equal(assessRadar(snapshots, radarModel, now + 120000).eligible, false);
  assert.equal(assessRadar(snapshots, radarModel, now).eligible, true);
  assert.equal(assessRadar(snapshots.slice(1), radarModel, now).eligible, false);
});
test('counter resets, gaps, missing statistics and invalid coefficients fail closed', () => {
  const reset = snapshots.map((s, i) => ({ ...s, shots: i === 9 ? 0 : s.shots }));
  assert.equal(assessRadar(reset, radarModel, now).eligible, false);
  assert.equal(assessRadar(snapshots.filter((_, i) => i !== 5 && i !== 6), radarModel, now).eligible, false);
  assert.equal(assessRadar(snapshots.map(s => ({ ...s, xg: null })), radarModel, now).eligible, false);
  assert.equal(assessRadar(snapshots, { ...radarModel, coefficients: null }, now).eligible, false);
});
test('provider refuses missing key, caches concurrent calls and applies daily budget', async t => {
  const s = local(t); let calls = 0;
  const fetcher = async () => { calls++; return { ok: true, json: async () => ({ response: [], errors: [], paging: { total: 1 } }) }; };
  await assert.rejects(new Providers(s, { env: {}, fetcher }).api('fixtures', { date: '2026-12-06' })); assert.equal(calls, 0);
  const p = new Providers(s, { env: { FOOTBALL_V2_API_FOOTBALL_KEY: 'SYNTHETIC-NOT-A-REAL-KEY' }, fetcher });
  await Promise.all([p.api('fixtures', { date: '2026-12-06' }), p.api('fixtures', { date: '2026-12-06' })]); assert.equal(calls, 1);
  s.event('settings', { settings: { dailyBudget: 1 } });
  await assert.rejects(p.api('fixtures', { date: '2026-12-07' }), /bütçesi/); assert.equal(calls, 1);
  await assert.rejects(p.api('https://evil.test', {}), /izinli/);
});
test('Sahadan never substitutes fake matches and API normalization preserves missing scores', async t => {
  const p = new Providers(local(t), { env: {}, fetcher: async () => ({ ok: true, json: async () => ({ source: 'fallback', matches: [{ home: 'demo' }] }) }) });
  await assert.rejects(p.sahadan('2026-12-06'), /doğrulanamadı/);
  const r = normalizeApiFixture({ fixture: { id: 1, date: fixture.kickoff, status: { short: 'NS' } }, league: { id: 10 }, teams: { home: { id: 1 }, away: { id: 2 } }, goals: { home: null, away: null } }, '2026-12-06T00:00:00Z');
  assert.equal(r.homeGoals, null); assert.equal(r.sourceAt, null);
});
test('backfill planning is bounded and local settings cannot unlock unvalidated Radar', t => {
  const service = new FootballService('.', { store: local(t), env: {} });
  const plan = service.backfillPlan({ from: '2026-09-16', to: '2026-09-22', leagueIds: [10, 20] });
  assert.equal(plan.estimatedCalls, 14); assert.equal(plan.executable, false);
  assert.throws(() => service.backfillPlan({ from: '2026-09-16', to: '2026-10-22', leagueIds: [10] }));
  assert.throws(() => service.configure({ radarEnabled: true }));
  assert.throws(() => service.configure({ dailyBudget: -1 }));
  assert.equal(service.configure({ pollSeconds: 120 }).pollSeconds, 120);
});
test('isolated HTTP blocks legacy production routes, cross-origin writes and unauthenticated writes', async t => {
  const service = new FootballService('.', { store: local(t), env: {} });
  const api = createLocalApi('.', { service });
  const server = createServer((req, res) => void api.middleware(req, res, () => { res.statusCode = 404; res.end(); }));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => server.close()); const base = `http://127.0.0.1:${server.address().port}`;
  const b = await fetch(`${base}/api/futbol-v2/bootstrap`).then(r => r.json());
  assert.equal(b.productionWrites, false);
  assert.equal((await fetch(`${base}/api/editor-picks`, { method: 'POST' })).status, 403);
  assert.equal((await fetch(`${base}/.local/futbol-v2/platform.sqlite`)).status, 403);
  assert.equal((await fetch(`${base}/.env.local`)).status, 403);
  const write = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' };
  assert.equal((await fetch(`${base}/api/futbol-v2/settings`, write)).status, 403);
  assert.equal((await fetch(`${base}/api/futbol-v2/settings`, { ...write, headers: { ...write.headers, 'x-futbol-v2-token': b.token, Origin: 'https://evil.test' } })).status, 403);
  const result = await fetch(`${base}/api/futbol-v2/telegram/test`, { ...write, headers: { ...write.headers, 'x-futbol-v2-token': b.token }, body: JSON.stringify({ channel: 'prematch' }) }).then(r => r.json());
  assert.equal(result.sent, false); assert.equal(result.mode, 'simulation');
});
