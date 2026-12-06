// Synthetic test inputs only; no production provider requests or Telegram sends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeOpenData } from '../../server/futbol-v2/open-data.mjs';
import { scheduleSlots } from '../../server/futbol-v2/schedule.mjs';
import { telegramConnection } from '../../server/futbol-v2/telegram-connect.mjs';
import { analyzeFixture } from '../../server/futbol-v2/model.mjs';
test('stale real-history-shaped inputs cannot produce a probability', () => {
  const fixture = { id:'test', provider:'openfootball', league:'Test', home:'A', away:'B', date:'2026-12-06', status:'NS', kickoff:null };
  const history = Array.from({length:120}, (_,i) => ({league:'Test',home:'A',away:'B',date:new Date(Date.UTC(2026,0,i+1)).toISOString().slice(0,10),homeGoals:i%3,awayGoals:i%2}));
  const result = analyzeFixture(fixture, history);
  assert.equal(result.prediction, null); assert.equal(result.status, 'insufficient');
});
test('open data suppresses future scores and unverified kickoff times', () => {
  const rows = normalizeOpenData({name:'Test 2026/27', matches:[{date:'2026-12-07', team1:'A', team2:'B', time:'12:00', score:{ft:[9,0]}}, {date:'2026-12-01', team1:'A', team2:'B', score:{ft:[1,0]}}]}, 'en.1', '2026-27', Date.parse('2026-12-06T12:00:00Z'));
  assert.equal(rows[0].homeGoals, null); assert.equal(rows[0].kickoff, null); assert.equal(rows[1].status, 'FT');
});
test('Istanbul windows share one key across midnight and respect Monday', () => {
  const a = scheduleSlots(Date.parse('2026-12-06T20:00:00Z'), ['21:00–02:00']);
  const b = scheduleSlots(Date.parse('2026-12-06T22:00:00Z'), ['21:00–02:00']);
  assert.equal(a.at(-1).key, b.at(-1).key); assert.equal(b[1].key, 'weekly:2026-12-07');
});
test('upcoming window reports are prepared before kickoff with correct midnight dates',()=>{
  const slots=scheduleSlots(Date.parse('2026-12-06T08:00:00Z'),['13:00–15:00','21:00–02:00'],{includeUpcoming:true});
  assert.equal(slots.length,4);assert.equal(slots.at(-1).date,'2026-12-06');assert.equal(slots.at(-1).days,2);
});
test('Telegram resolves both channels before any send and catches alias collisions', async () => {
  const calls = [];
  const env = { FOOTBALL_V2_TELEGRAM_BOT_TOKEN:'123:TEST', FOOTBALL_V2_TELEGRAM_PREMATCH_CHAT_ID:'@first_channel', FOOTBALL_V2_TELEGRAM_RADAR_CHAT_ID:'@second_channel' };
  const fetcher = async (url) => { const method = url.split('/').at(-1); calls.push(method); return {ok:true,json:async()=>({ok:true,result:method === 'getMe' ? {id:1,is_bot:true} : method === 'getChat' ? {id:-100123,type:'channel'} : {status:'administrator',can_post_messages:true}})}; };
  await assert.rejects(telegramConnection(env, {fetcher,sendTest:true,channel:'prematch'}), /aynı kanala/);
  assert.equal(calls.includes('sendMessage'), false);
});
