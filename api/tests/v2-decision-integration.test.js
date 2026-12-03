'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const DecisionEngine = require('../engine/DecisionEngine');

function buildSampleCandles(count = 40) {
  const out = [];
  const start = 1_700_000_000_000;
  let price = 2600;
  for (let i = 0; i < count; i++) {
    const o = price;
    const c = i % 4 === 2 ? price - 3 : price + 4;
    const h = Math.max(o, c) + 2;
    const l = Math.min(o, c) - 2;
    out.push({ t: start + i * 300_000, o, h, l, c, v: 100, closed: true });
    price = c;
  }
  return out;
}

test('DecisionEngine.decider integrates smcZones, canonicalSignal and killSwitch Risk Guard', () => {
  const candles = buildSampleCandles(40);
  const meta = { symbol: 'XAUUSD', timeframe: '5m', provider: 'deriv' };

  const base = DecisionEngine.decider(candles, meta, { exigerAlignement: false, sansRisqueCompte: true });
  assert.ok(base.smcZones && typeof base.smcZones === 'object', 'verdict must include smcZones');
  assert.ok(base.smcZones.structure && Array.isArray(base.smcZones.fvg), 'smcZones must include structure and fvg');
  assert.ok(base.canonicalSignal && typeof base.canonicalSignal.state === 'string', 'verdict must include canonicalSignal');

  const stream = DecisionEngine.deciderStream(base);
  assert.equal(stream.canonicalState, base.canonicalSignal.state);
  assert.ok(stream.smcSummary && typeof stream.smcSummary.fvgCount === 'number');

  const blocked = DecisionEngine.decider(candles, meta, {
    exigerAlignement: false,
    sansRisqueCompte: true,
    killSwitch: true
  });
  assert.equal(blocked.decision, 'NO_TRADE');
  assert.equal(blocked.canonicalSignal.state, 'BLOCKED');
  assert.equal(blocked.canonicalSignal.executionPermission, false);
});
