'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { computeQuantMetrics } = require('../engine/quant-metrics');

test('Quant metrics returns nulls instead of fabricated ratios when data is insufficient', () => {
  const empty = computeQuantMetrics([]);
  assert.equal(empty.tradeCount, 0);
  assert.equal(empty.winRate, null);
  assert.equal(empty.profitFactor, null);
  assert.equal(empty.sharpeRatio, null);
  assert.equal(empty.sortinoRatio, null);
  assert.equal(empty.recoveryFactor, null);

  const tiny = computeQuantMetrics([{ pnl: 100 }, { pnl: 50 }]);
  assert.equal(tiny.tradeCount, 2);
  assert.equal(tiny.profitFactor, null); // no losing trades -> never invent Infinity
  assert.equal(tiny.sharpeRatio, null);  // < minSampleForRatios
});

test('Quant metrics computes full institutional metrics, streaks and breakdowns', () => {
  const trades = [
    { pnl: 200, r: 2, mae: -40, mfe: 230, session: 'London', instrument: 'XAUUSD' },
    { pnl: -100, r: -1, mae: -100, mfe: 20, session: 'London', instrument: 'XAUUSD' },
    { pnl: -100, r: -1, mae: -100, mfe: 10, session: 'NY', instrument: 'XAUUSD' },
    { pnl: 300, r: 3, mae: -30, mfe: 320, session: 'NY', instrument: 'XAUUSD' },
    { pnl: 150, r: 1.5, mae: -20, mfe: 180, session: 'London', instrument: 'R_75' }
  ];
  const m = computeQuantMetrics(trades, { initialCapital: 10_000 });
  assert.equal(m.tradeCount, 5);
  assert.equal(m.winRate, 60);
  assert.equal(m.profitFactor, 3.25);
  assert.equal(m.maxLosingStreak, 2);
  assert.equal(m.maxDrawdown, 200);
  assert.ok(Number.isFinite(m.sharpeRatio));
  assert.ok(Number.isFinite(m.sortinoRatio));
  assert.ok(Number.isFinite(m.recoveryFactor));
  assert.equal(m.bySession.London.trades, 3);
  assert.equal(m.byMarket.XAUUSD.trades, 4);
  assert.equal(m.byMarket.R_75.trades, 1);
});
