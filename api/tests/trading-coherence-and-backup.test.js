'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SIGNAL_STATES, createCanonicalSignal } = require('../engine/signal-lifecycle');
const WF = require('../engine/walk-forward');
const Replay = require('../engine/market-replay');

test('Valid BUY opportunity passes lifecycle gates with executionPermission=true while invalid/risky setup is BLOCKED', () => {
  const now = Date.now();
  const validBuy = createCanonicalSignal({
    strategyId: 'strat-1',
    strategyVersion: '2.1.0',
    symbol: 'XAUUSD',
    timeframe: '15m',
    bias: 'BULLISH',
    direction: 'BUY',
    entry: 2650,
    stopLoss: 2640,
    tp1: 2670,
    tp2: 2685,
    confirmedConditions: ['H1_BULLISH', 'M5_BOS_CLOSED'],
    dataQualityOk: true,
    macroAllowed: true,
    riskDecision: { allowed: true, blocks: [] },
    barTimestamp: now,
    timestamp: now,
    ttlMs: 600_000
  });
  assert.equal(validBuy.state, SIGNAL_STATES.BUY);
  assert.equal(validBuy.executionPermission, true);
  assert.equal(validBuy.rr, 2);

  const blocked = createCanonicalSignal({
    strategyId: 'strat-1',
    strategyVersion: '2.1.0',
    symbol: 'XAUUSD',
    timeframe: '15m',
    bias: 'BULLISH',
    direction: 'BUY',
    entry: 2650,
    stopLoss: 2640,
    tp1: 2670,
    confirmedConditions: ['H1_BULLISH'],
    dataQualityOk: true,
    macroAllowed: false,
    riskDecision: { allowed: false, blocks: ['Kill switch actif'] },
    barTimestamp: now,
    timestamp: now
  });
  assert.equal(blocked.state, SIGNAL_STATES.BLOCKED);
  assert.equal(blocked.executionPermission, false);
});

test('Walk-forward + market-replay maintain strict chronological coherence across 360 historical bars', async () => {
  const start = Date.UTC(2026, 10, 1, 0, 0);
  const candles = Array.from({ length: 360 }, (_, i) => {
    const base = 2600 + Math.sin(i / 12) * 15 + i * 0.05;
    return {
      t: start + i * 300_000,
      o: +(base - 0.5).toFixed(2),
      h: +(base + 1.4).toFixed(2),
      l: +(base - 1.4).toFixed(2),
      c: +(base + 0.5).toFixed(2),
      v: 120 + (i % 15),
      closed: true
    };
  });

  // Replay frame never exposes future bars past cursor
  const frame = Replay.frame(candles, '5m', 120);
  assert.ok(Array.isArray(frame.visible) && frame.visible.length > 0);
  assert.equal(frame.visible.at(-1).t, candles[120].t);
  assert.equal(frame.done, false);

  // Walk-forward evaluates disjoint train/test windows with known fees and minTrades >= 10
  const res = await WF.walkForward({
    candles,
    candidates: [{ id: 'strat-trend', version: '2.0' }],
    train: 200,
    test: 100,
    minTrades: 10,
    run: async (window, p) => ({
      trades: Array.from({ length: 12 }, (_, idx) => ({
        at: window[idx * 5].t,
        clotureAt: window[idx * 5 + 1].t,
        resultat: idx % 3 === 0 ? 'sl' : 'tp1',
        rNet: idx % 3 === 0 ? -1 : 1.8,
        fraisConnus: true,
        strategyId: p.id
      }))
    })
  });

  assert.equal(res.ok, true);
  assert.ok(Array.isArray(res.folds) && res.folds.length >= 1);
  assert.ok(res.folds.every((f) => f.trainTo < f.testFrom));
  assert.equal(res.selectionAppliedToLive, false);
});
