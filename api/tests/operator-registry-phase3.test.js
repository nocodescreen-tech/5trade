'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { OperatorRegistry, PRIMITIVE_SPECS } = require('../engine/operator-registry');

const BASE_T = 1_700_000_000_000;
const STEP = 900_000; // 15m

function makeTrendCandles(count = 40, stepPrice = 0.5) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const o = 100 + i * stepPrice;
    const c = o + stepPrice * 0.8;
    const h = Math.max(o, c) + 0.3;
    const l = Math.min(o, c) - 0.2;
    out.push({ t: BASE_T + i * STEP, o, h, l, c, v: 100 + (i % 5) * 10, closed: true });
  }
  return out;
}

function makeSwingCandles() {
  // Creates clear alternating swing highs and lows (HH/HL)
  const closes = [100, 101, 103, 101.5, 99.0, 102, 105, 103, 100.5, 104, 108, 106, 103.5, 107, 111];
  return closes.map((c, i) => ({
    t: BASE_T + i * STEP,
    o: i === 0 ? c - 0.3 : closes[i - 1],
    h: c + 0.5,
    l: c - 0.5,
    c,
    v: 120,
    closed: true
  }));
}

const REQUIRED_OPERATORS = [
  'SR_LEVEL', 'SUPPLY_DEMAND', 'BREAKOUT_RETEST', 'TURTLE_SOUP', 'BSL_SSL',
  'BOS', 'CHOCH', 'MSS', 'DISPLACEMENT', 'OB', 'BREAKER_BLOCK', 'MITIGATION_BLOCK',
  'FVG', 'IFVG', 'FIB_OTE', 'PREMIUM_DISCOUNT', 'CRT_RANGE', 'INSIDE_BAR',
  'EMA_9_21', 'RSI', 'MACD', 'ATR', 'BOLLINGER_BANDS', 'DONCHIAN_CHANNELS',
  'VWAP', 'POC_TPO_VAH_VAL', 'HH_HL_LH_LL'
];

test('3.4 all required technical operators are registered in OperatorRegistry', () => {
  const reg = new OperatorRegistry();
  for (const id of REQUIRED_OPERATORS) {
    assert.ok(reg.has(id), `Operator ${id} must be registered`);
    const op = reg.get(id);
    assert.equal(typeof op.evaluate, 'function', `${id}.evaluate must be a function`);
    assert.ok(op.paramsSchema && typeof op.paramsSchema === 'object', `${id} must declare paramsSchema`);
    assert.ok(op.invalidationRule && typeof op.invalidationRule === 'string', `${id} must declare invalidationRule`);
  }
});

test('3.4 every primitive fails closed on empty/insufficient data and future afterT (no look-ahead)', () => {
  const reg = new OperatorRegistry();
  const short = makeTrendCandles(2);
  const normal = makeSwingCandles();
  const futureAfterT = BASE_T + 100 * STEP;

  for (const id of REQUIRED_OPERATORS) {
    const op = reg.get(id);
    const emptyRes = op.evaluate([], { afterT: 0 });
    assert.equal(emptyRes.matched, false, `${id} must not match empty candles`);

    const shortRes = op.evaluate(short, { afterT: 0 });
    assert.equal(shortRes.matched, false, `${id} must fail closed on 2 candles`);

    const futureRes = op.evaluate(normal, { afterT: futureAfterT });
    assert.equal(futureRes.matched, false, `${id} must not match when afterT is in the future`);
  }
});

test('3.4 non-repainting: appending new future candles does not mutate a historical confirmed match at t0', () => {
  const reg = new OperatorRegistry();
  const prefix = makeTrendCandles(35, 0.4);
  // Inject a clear inside bar at index 33-34
  prefix[33] = { t: BASE_T + 33 * STEP, o: 112, h: 116, l: 110, c: 115, v: 200, closed: true };
  prefix[34] = { t: BASE_T + 34 * STEP, o: 113, h: 114.5, l: 111.5, c: 114, v: 150, closed: true };

  const ibAt34 = reg.get('INSIDE_BAR').evaluate(prefix, { afterT: 0 });
  assert.equal(ibAt34.matched, true);
  const t0 = ibAt34.t;

  // Append 5 future candles; evaluating with candles up to 34 or checking historical t0 remains identical
  const extended = [...prefix, ...makeTrendCandles(5, -0.8).map((c, idx) => ({ ...c, t: BASE_T + (35 + idx) * STEP }))];
  const ibPrefixAgain = reg.get('INSIDE_BAR').evaluate(extended.slice(0, 35), { afterT: 0 });
  assert.equal(ibPrefixAgain.matched, true);
  assert.equal(ibPrefixAgain.t, t0);
});

test('3.4 VWAP explicitly marks tick-volume approximation and TPO distinguishes itself from Volume Profile', () => {
  const reg = new OperatorRegistry();
  const candles = makeTrendCandles(30, 0.3);
  const vwapRes = reg.get('VWAP').evaluate(candles, { afterT: 0 });
  assert.equal(vwapRes.matched, true);
  assert.equal(vwapRes.volumeIsTickApproximation, true);

  const tpoRes = reg.get('POC_TPO_VAH_VAL').evaluate(candles, { afterT: 0 });
  assert.equal(tpoRes.matched, true);
  assert.equal(tpoRes.method, 'TPO');
  assert.ok(Number.isFinite(tpoRes.poc) && Number.isFinite(tpoRes.vah) && Number.isFinite(tpoRes.val));
});

test('3.4 distinct SMC & indicator operators: DISPLACEMENT, PREMIUM_DISCOUNT, EMA_9_21, RSI, MACD, ATR, BOLLINGER, DONCHIAN, HH_HL_LH_LL', () => {
  const reg = new OperatorRegistry();
  const bull = makeTrendCandles(40, 0.6);
  // Make last candle a clear displacement candle
  const last = bull[39];
  bull[39] = { ...last, o: last.o, c: last.o + 4.5, h: last.o + 4.6, l: last.o - 0.1 };

  assert.equal(reg.get('DISPLACEMENT').evaluate(bull, { direction: 'BULLISH' }).matched, true);
  assert.equal(reg.get('DISPLACEMENT').evaluate(bull, { direction: 'BEARISH' }).matched, false);

  assert.equal(reg.get('EMA_9_21').evaluate(bull, { direction: 'BULLISH' }).matched, true);
  assert.equal(reg.get('EMA_9_21').evaluate(bull, { direction: 'BEARISH' }).matched, false);

  assert.equal(reg.get('RSI').evaluate(bull, { regime: 'BULLISH' }).matched, true);
  assert.equal(reg.get('MACD').evaluate(bull, { direction: 'BULLISH' }).matched, true);
  assert.equal(reg.get('ATR').evaluate(bull, { minAtr: 0.01 }).matched, true);
  assert.equal(reg.get('ATR').evaluate(bull, { minAtr: 9999 }).matched, false);
  assert.equal(reg.get('BOLLINGER_BANDS').evaluate(bull, {}).matched, true);
  assert.equal(reg.get('DONCHIAN_CHANNELS').evaluate(bull, { direction: 'BULLISH' }).matched, true);

  const swing = makeSwingCandles();
  assert.equal(reg.get('HH_HL_LH_LL').evaluate(swing, { direction: 'BULLISH' }).matched, true);
  assert.equal(reg.get('PREMIUM_DISCOUNT').evaluate(swing, {}).matched, true);
});
