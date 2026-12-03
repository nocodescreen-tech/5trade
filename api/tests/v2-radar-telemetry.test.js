'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { rankOpportunities } = require('../engine/market-radar');
const { searchCommands } = require('../../frontend/src/features/command-palette');
const { createLatencyTracker } = require('../http/metrics');

test('Market Radar filters unauthorized symbols/timeframes, deduplicates and penalizes stale setups', () => {
  const now = 1_700_000_000_000;
  const ranked = rankOpportunities({
    nowMs: now,
    allowedInstruments: ['XAUUSD'],
    allowedTimeframes: ['5m', '30m'],
    candidates: [
      { instrument: 'R_100', timeframe: '5m', mtfAligned: true, timestamp: now - 1000 }, // unauthorized
      { instrument: 'XAUUSD', timeframe: '5m', strategyId: 's1', mtfAligned: true, nearZone: true, timestamp: now - 1000 },
      { instrument: 'XAUUSD', timeframe: '5m', strategyId: 's1', mtfAligned: true, timestamp: now - 500 }, // duplicate
      { instrument: 'XAUUSD', timeframe: '30m', strategyId: 's2', mtfAligned: true, timestamp: now - 10 * 60_000 } // stale
    ]
  });

  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].instrument, 'XAUUSD');
  assert.equal(ranked[0].score, 65);
  assert.equal(ranked[0].isStale, false);
  assert.equal(ranked[1].isStale, true);
  assert.equal(ranked[1].score, 0);
});

test('Command Palette finds navigation routes and XAUUSD instrument', () => {
  const res = searchCommands('xauusd');
  assert.equal(res.length, 1);
  assert.equal(res[0].symbol, 'XAUUSD');
  assert.ok(searchCommands('quant').some(c => c.route === '/quant'));
});

test('Latency tracker computes bounded P50/P95/P99 and memory snapshot', () => {
  const tracker = createLatencyTracker({ maxSamples: 5 });
  for (const ms of [10, 20, 30, 40, 50, 60]) tracker.record(ms);
  const snap = tracker.snapshot();
  assert.equal(snap.count, 5);
  assert.equal(snap.withinSlo300ms, true);
  assert.ok(snap.p95Ms <= 60);
  assert.ok(snap.memoryMb.rss > 0);
});
