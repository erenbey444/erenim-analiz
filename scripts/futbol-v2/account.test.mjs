// Synthetic provider responses are confined to tests; no network requests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Providers } from '../../server/futbol-v2/providers.mjs';
test('free status works at zero budget and strips personal account fields', async () => {
  let calls = 0, writes = 0;
  const provider = new Providers({ events: () => [], settings: () => ({ dailyBudget: 0 }), event: () => { writes++; } }, {
    env: { FOOTBALL_V2_API_FOOTBALL_KEY: 'TEST_ONLY' },
    fetcher: async () => { calls++; return { ok: true, json: async () => ({ response: {
      account: { email: 'private@example.invalid' }, subscription: { plan: 'TEST_PLAN', active: true }, requests: { current: 100, limit_day: 100 }
    } }) }; }
  });
  const report = await provider.accountStatus();
  assert.equal(report.plan, 'TEST_PLAN'); assert.equal(report.dailyUsed, 100);
  assert.equal(report.scopeVerified, false);
  assert.equal(JSON.stringify(report).includes('private@'), false);
  await provider.accountStatus(); assert.equal(calls, 1); assert.equal(writes, 0);
  await assert.rejects(provider.api('fixtures', { date: '2026-12-01' }), /bütçesi/);
});
test('incomplete account response never establishes a subscription', async () => {
  const provider = new Providers({ events: () => [], settings: () => ({ dailyBudget: 0 }), event: () => {} }, {
    env: { FOOTBALL_V2_API_FOOTBALL_KEY: 'TEST_ONLY' }, fetcher: async () => ({ ok: true, json: async () => ({ response: {} }) })
  });
  await assert.rejects(provider.accountStatus(), /doğrulanamadı/);
});
