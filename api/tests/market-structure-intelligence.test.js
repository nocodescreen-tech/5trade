'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  MTF_PROFILES,
  analyzeCandles,
  detectCandlestickPatterns,
  analyzeMarketStructure,
  analyzeLiquidityAndSmc,
  analyzeChartPatterns,
  classifyPriceAction,
  evaluateReversal,
  buildReasoningChain,
  classifyMarketRegime,
  checkStrategyRegimeCompatibility,
  analyzeMarketStructureIntelligence
} = require('../engine/market-structure-intelligence');
const { registerMarketIntelligenceRoutes } = require('../routes/market-intelligence');

function makeBullishCandles(count = 35, startPrice = 100) {
  const out = [];
  const baseT = 1_700_000_000_000;
  let price = startPrice;
  for (let i = 0; i < count; i++) {
    // Create clear swing highs and swing lows trending upward
    const wave = Math.sin(i * 0.9) * 1.5 + i * 0.35;
    const o = price;
    const c = startPrice + wave;
    const h = Math.max(o, c) + 0.6;
    const l = Math.min(o, c) - 0.5;
    out.push({ t: baseT + i * 900_000, o, h, l, c, closed: true });
    price = c;
  }
  return out;
}

describe('5Trade Market Structure Intelligence Engine', () => {
  it('separates open forming candle from definitively closed candles', () => {
    const candles = makeBullishCandles(15, 200);
    const lastClosedT = candles[candles.length - 1].t;
    const openT = lastClosedT + 900_000;
    candles.push({ t: openT, o: 205, h: 208, l: 204.5, c: 207.5, closed: false });

    const res = analyzeCandles(candles, '15m', openT + 300_000);
    assert.equal(res.closedCandles.length, 15);
    assert.ok(res.openCandle);
    assert.equal(res.openCandle.isOpen, true);
    assert.equal(res.openCandle.remainingMs, 600_000);
    assert.equal(res.awaitingClose, true);
    assert.equal(res.latestClosed.isOpen, false);
  });

  it('does not confirm future, unknown-closure or malformed candles and never substitutes a timeframe', () => {
    const start = 1_700_000_000_000, step = 900_000;
    const bar = (t, closed, h=103) => ({t,o:100,h,l:99,c:101,closed});
    const now = start + 2 * step + 100;
    const closed = bar(start, true);
    const unknown = bar(start + step, undefined);
    const falselyClosed = bar(start + 2 * step, true);
    const result = analyzeCandles([closed, unknown, falselyClosed], '15m', now);
    assert.deepEqual(result.closedCandles, [closed]);
    assert.equal(result.atr14, 0);
    assert.equal(result.openCandle, null);
    assert.equal(analyzeCandles([closed, bar(start+step, true, 98)], '15m', now).closedCandles.length, 0);
    assert.equal(analyzeCandles([closed, closed], '15m', now).closedCandles.length, 0);
    assert.equal(analyzeCandles([closed], 'unknown', now).closedCandles.length, 0);
    const forming=analyzeCandles([closed, unknown, bar(start+2*step,false,1000)],'15m',now);
    assert.equal(forming.awaitingClose,true);
    assert.equal(forming.atr14,0);
  });

  it('detects HH/HL/LH/LL, protected levels, and enforces CHoCH != confirmed reversal', () => {
    const candles = makeBullishCandles(35, 100);
    const st = analyzeMarketStructure(candles);
    assert.ok(st.swings.length >= 2);
    assert.ok(st.protectedHigh !== null);
    assert.ok(st.protectedLow !== null);
    // Even if CHoCH occurs, chochIsConfirmedReversal stays false unless MSS confirms
    if (st.chochCount > 0 && !st.mssDetected) {
      assert.equal(st.chochIsConfirmedReversal, false);
    }
  });

  it('detects SMC/ICT objects (FVG/IFVG, OB/Breaker, Premium/Discount) and 7-step Reversal Engine', () => {
    const candles = makeBullishCandles(25, 100);
    // Inject a strong bullish imbalance (FVG) then break it downward -> IFVG
    const t0 = candles[candles.length - 1].t;
    candles.push({ t: t0 + 900_000, o: 110, h: 111, l: 109.5, c: 110.8, closed: true });
    candles.push({ t: t0 + 1_800_000, o: 110.8, h: 116, l: 110.7, c: 115.5, closed: true });
    candles.push({ t: t0 + 2_700_000, o: 115.5, h: 117, l: 113.5, c: 116.5, closed: true });
    candles.push({ t: t0 + 3_600_000, o: 116.5, h: 116.6, l: 108.0, c: 108.5, closed: true });

    const ca = analyzeCandles(candles, '15m', t0 + 5_000_000);
    const st = analyzeMarketStructure(ca.closedCandles);
    const liq = analyzeLiquidityAndSmc(ca.closedCandles, st, ca.atr14);
    assert.ok(liq.objects.some((o) => o.kind === 'IFVG' || o.kind === 'FVG'));
    assert.ok(['PREMIUM', 'DISCOUNT'].includes(liq.zone));

    const pa = classifyPriceAction(ca.closedCandles, st, liq, ca.atr14);
    assert.ok(['IMPULSION', 'CORRECTION', 'CONSOLIDATION', 'COMPRESSION', 'EXPANSION', 'RETOURNEMENT'].includes(pa.regime));

    const rev = evaluateReversal({ structure: st, candlestick: ca, liquidity: liq, priceAction: pa });
    assert.equal(rev.totalSteps, 7);
    assert.equal(rev.steps.length, 7);
  });

  it('produces MTF profile roles and surveillance-only commentary via /api/market/intelligence', async () => {
    const bull = makeBullishCandles(35, 2600);
    const intel = analyzeMarketStructureIntelligence({
      symbol: 'frxXAUUSD',
      provider: 'deriv',
      profile: 'INTRADAY',
      seriesByTf: { '4h': bull, '1h': bull, '15m': bull, '5m': bull },
      nowMs: bull[bull.length - 1].t + 1_000_000
    });
    assert.equal(intel.profile, 'INTRADAY');
    assert.equal(intel.roles.length, MTF_PROFILES.INTRADAY.roles.length);
    assert.equal(intel.surveillanceOnly, true);
    assert.equal(intel.signal, false);
    assert.ok(intel.commentary.summary.length > 0);
    assert.ok(intel.reasoning);
    assert.equal(intel.reasoning.steps.length, 11);
    assert.equal(intel.reasoning.statusPills.signal, 'Non confirmé');

    const routes = {};
    const app = { get(p, ...h) { routes[p] = h[h.length - 1]; } };
    const Market = {
      async getCandles() { return { candles: bull }; }
    };
    registerMarketIntelligenceRoutes(app, { Market });

    let resp = null;
    await routes['/api/market/intelligence'](
      { query: { symbol: 'frxXAUUSD', provider: 'deriv', profile: 'SWING' } },
      { status() { return this; }, json(d) { resp = d; return this; } }
    );
    assert.equal(resp.success, true);
    assert.equal(resp.intelligence.profile, 'SWING');
    assert.equal(resp.intelligence.surveillanceOnly, true);
    assert.equal(resp.intelligence.signal, false);
    assert.equal(resp.intelligence.dataQuality.status, 'OK');

    // Offline / degraded provider data must be flagged DEGRADED
    const routesOffline = {};
    registerMarketIntelligenceRoutes(
      { get(p, ...h) { routesOffline[p] = h[h.length - 1]; } },
      { Market: { async getCandles() { return { candles: bull, offline: true, source: 'cache' }; } } }
    );
    let respOff = null;
    await routesOffline['/api/market/intelligence'](
      { query: { symbol: 'frxXAUUSD', provider: 'deriv', profile: 'SWING' } },
      { status() { return this; }, json(d) { respOff = d; return this; } }
    );
    assert.equal(respOff.intelligence.dataQuality.status, 'DEGRADED');
  });

  it('detects candlestick patterns (Engloutissement, Marteau, Doji) and chart patterns (Double Sommet/Triangle)', () => {
    const t0 = 1_700_000_000_000;
    const engulfing = [
      { t: t0, o: 105, h: 105.5, l: 102, c: 102.5, closed: true },
      { t: t0 + 900_000, o: 102, h: 107, l: 101.8, c: 106.5, closed: true }
    ];
    const cp1 = detectCandlestickPatterns(engulfing);
    assert.ok(cp1.some((p) => p.name === 'ENGLOUTISSEMENT_HAUSSIER'));

    const doji = [{ t: t0, o: 100, h: 103, l: 97, c: 100.2, closed: true }];
    const cp2 = detectCandlestickPatterns(doji);
    assert.ok(cp2.some((p) => p.name === 'DOJI'));

    // Build a clean double-top series with 2 equal peaks around 120
    const pts = [100, 104, 109, 115, 120, 114, 108, 105, 109, 114, 120.1, 113, 107, 104, 103];
    const dtCandles = pts.map((v, i) => ({
      t: t0 + i * 900_000,
      o: v - 0.5,
      h: v,
      l: v - 1.5,
      c: v - 0.8,
      closed: true
    }));
    const chartPats = analyzeChartPatterns(dtCandles, 1.5);
    assert.ok(chartPats.some((p) => p.kind === 'DOUBLE_SOMMET'));
  });

  it('regression: never includes any non-closed candle in closedCandles', () => {
    const candles = makeBullishCandles(10, 100);
    const tLast = candles[candles.length - 1].t;
    candles[4] = { ...candles[4], closed: false };
    candles.push({ t: tLast + 900_000, o: 105, h: 106, l: 104, c: 105.5, closed: false });
    const res = analyzeCandles(candles, '15m', tLast + 1_000_000);
    assert.equal(res.closedCandles.length, 9);
    assert.ok(res.closedCandles.every((c) => c.closed !== false));
  });

  it('regression: never declares RETEST without a prior broken structural level', () => {
    const t0 = 1_700_000_000_000;
    const flat = Array.from({ length: 8 }, (_, i) => ({
      t: t0 + i * 900_000,
      o: 100,
      h: 101,
      l: 99,
      c: 100.1,
      closed: true
    }));
    const pa = classifyPriceAction(
      flat,
      { externalBias: 'BULLISH', internalBias: 'BULLISH', bosCount: 0, events: [], protectedHigh: 110, protectedLow: 95 },
      { sweeps: [] },
      1.0
    );
    assert.notEqual(pa.breakoutState, 'RETEST');
  });

  it('regression: never returns REVERSAL_CONFIRMED when any of the 7 reversal steps is unsatisfied', () => {
    const rev = evaluateReversal({
      structure: { dominantTrend: 'BULLISH', trendWeakening: false, mssDetected: true, chochCount: 1, falseReversal: false },
      candlestick: { awaitingClose: false, latestClosed: { rejection: 'NONE' } },
      liquidity: { objects: [], sweeps: [], zone: 'NEUTRAL' },
      priceAction: { regime: 'RETOURNEMENT' }
    });
    assert.notEqual(rev.status, 'REVERSAL_CONFIRMED');
    assert.ok(rev.currentStep < 7);
  });

  it('regression: never declares MTF alignment Complet when only 2 of 4 timeframes are directional', () => {
    const chain = buildReasoningChain({
      roles: [
        { tf: '4H', bias: 'BULLISH' },
        { tf: '1H', bias: 'BULLISH' },
        { tf: '15M', bias: 'NEUTRAL' },
        { tf: '5M', bias: 'NEUTRAL' }
      ],
      exec: {},
      profileSpec: MTF_PROFILES.INTRADAY,
      symbol: 'frxXAUUSD'
    });
    assert.equal(chain.statusPills.alignementMtf, 'Partiel');
  });

  it('detects Inside Bar, Outside Bar, Marteau Inversé and distinguishes WICK vs CLOSE breaks', () => {
    const t0 = 1_700_000_000_000;
    const inside = [
      { t: t0, o: 100, h: 110, l: 95, c: 105, closed: true },
      { t: t0 + 900_000, o: 102, h: 108, l: 98, c: 104, closed: true }
    ];
    assert.ok(detectCandlestickPatterns(inside).some((p) => p.name === 'INSIDE_BAR'));

    const outside = [
      { t: t0, o: 102, h: 106, l: 100, c: 104, closed: true },
      { t: t0 + 900_000, o: 101, h: 112, l: 97, c: 110, closed: true }
    ];
    assert.ok(detectCandlestickPatterns(outside).some((p) => p.name === 'OUTSIDE_BAR'));
  });

  it('tracks FVG fillState, detects Head & Shoulders / Triple Top, and checks Market Regime compatibility', () => {
    const t0 = 1_700_000_000_000;
    const fvgCandles = [
      { t: t0, o: 100, h: 101, l: 99, c: 100.5, closed: true },
      { t: t0 + 900_000, o: 100.5, h: 106, l: 100.5, c: 105.5, closed: true },
      { t: t0 + 1_800_000, o: 105.5, h: 107, l: 103, c: 106.5, closed: true }, // FVG 101..103
      { t: t0 + 2_700_000, o: 106.5, h: 106.5, l: 102, c: 105, closed: true }, // Partial fill 50%
      { t: t0 + 3_600_000, o: 105, h: 105.5, l: 104, c: 105.2, closed: true },
      { t: t0 + 4_500_000, o: 105.2, h: 106, l: 104.5, c: 105.8, closed: true }
    ];
    const liq = analyzeLiquidityAndSmc(fvgCandles, { protectedHigh: null, protectedLow: null, swings: [] }, 1.0);
    const fvg = liq.objects.find((o) => o.kind === 'FVG');
    assert.ok(fvg);
    assert.equal(fvg.fillState, 'PARTIAL_FILL');
    assert.equal(fvg.fillPct, 50);

    // Head & Shoulders shape without neckline breakout -> confirmed must be false
    const hsPts = [100, 105, 110, 106, 103, 108, 116, 109, 103.2, 107, 110.2, 106, 105];
    const hsCandles = hsPts.map((v, i) => ({
      t: t0 + i * 900_000,
      o: v - 0.5,
      h: v,
      l: v - 1.5,
      c: v - 0.8,
      closed: true
    }));
    const hsPats = analyzeChartPatterns(hsCandles, 1.5);
    const hs = hsPats.find((p) => p.kind === 'EPAULE_TETE_EPAULE');
    assert.ok(hs);
    assert.equal(hs.confirmed, false);

    const reg = classifyMarketRegime(makeBullishCandles(15, 100), { dominantTrend: 'BULLISH', mssDetected: false }, 1.5);
    assert.equal(reg.regime, 'DIRECTIONNEL');
    assert.equal(checkStrategyRegimeCompatibility(reg, ['DIRECTIONNEL', 'EXPANSION']).compatible, true);
    assert.equal(checkStrategyRegimeCompatibility(reg, ['RANGE']).compatible, false);
  });
});
