'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { summarize, symbolSchedule, collect } = require('../tools/radar-candle-evidence');

const now = Date.parse('2026-12-14T08:35:00Z');
const reopening = Date.parse('2026-12-13T22:00:00Z');
const closing = Date.parse('2026-12-11T22:00:00Z');
const make = (step, gap) => Array.from({ length: 300 }, (_, i) => {
  let t = Math.floor(now / step) * step - (300 - i) * step;
  if (gap && t < reopening) t -= reopening - closing;
  return { t, closed: true, o: 100, h: 101, l: 99, c: 100 };
});

test('distinguishes a fresh close from historical gaps on both M5 and M15', () => {
  for (const [tf, step] of [['5m', 300000], ['15m', 900000]]) {
    const normal = summarize(make(step, false), tf, now);
    assert.equal(normal.strictQuality, true);
    const rows = make(step, true);
    rows.push({ ...rows.at(-1), t: Math.floor(now / step) * step });
    const evidence = summarize(rows, tf, now);
    assert.equal(evidence.completed, 300);
    assert.equal(evidence.strictQuality, false);
    assert.equal(evidence.radarQuality, false);
    assert.ok(evidence.closeAgeMinutes <= 5);
    assert.deepEqual(evidence.critical.map(x => x.type), ['trous']);
    assert.equal(evidence.gaps[0].durationHours, 48);
    assert.equal(evidence.gaps[0].to, new Date(reopening).toISOString());
  }
});

test('schedule returns only unambiguous exact-symbol evidence', () => {
  const hit = { symbol: 'frxEURUSD', times: { open: ['00:00:00'], close: ['23:59:59'] }, trading_days: ['Mon'], events: [] };
  const reply = entries => ({ trading_times: { markets: [{ submarkets: [{ symbols: entries }] }] } });
  assert.equal(symbolSchedule(reply([{ ...hit, symbol: 'EURUSD' }])), null);
  assert.equal(symbolSchedule(reply([hit, hit])), null);
  assert.deepEqual(symbolSchedule(reply([hit])), { times: hit.times, trading_days: hit.trading_days, events: [] });
});

test('collector reads M5 and M15 once and stops on the first calendar failure', async () => {
  const calls = [];
  const evidence = await collect({
    id: 'deriv',
    candles: async (symbol, tf, count) => {
      calls.push([symbol, tf, count]);
      return make(tf === '5m' ? 300000 : 900000, true);
    },
    _askOnce: async args => { calls.push(args); throw Error('unavailable'); }
  }, now);
  assert.deepEqual(calls.slice(0, 2), [['frxEURUSD', '5m', 300], ['frxEURUSD', '15m', 300]]);
  assert.equal(calls.length, 3);
  assert.equal(evidence.schedule[0].error, 'unavailable');
  assert.equal(evidence.reports.length, 2);
});
