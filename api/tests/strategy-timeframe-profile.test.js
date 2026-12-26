'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  PRESET_PROFILES,
  createStrategyTimeframeProfile,
  parseNaturalTimeframeInstruction,
  extractTimeframesFromSource
} = require('../engine/strategy-timeframe-profile');
const { analyzeMarketStructureIntelligence } = require('../engine/market-structure-intelligence');
const { registerMarketIntelligenceRoutes } = require('../routes/market-intelligence');
const { registerTimeframeProfileRoutes } = require('../routes/timeframe-profile');

function makeCandles(count = 20, start = 100) {
  const baseT = 1_700_000_000_000;
  return Array.from({ length: count }, (_, i) => ({
    t: baseT + i * 900_000,
    o: start + i * 0.4,
    h: start + i * 0.4 + 1.2,
    l: start + i * 0.4 - 0.8,
    c: start + i * 0.4 + 0.6,
    closed: true
  }));
}

describe('Strategy Timeframe Profile Engine', () => {
  it('supports CRT H4/M15 without forcing H1 or M5 and versions profiles independently', () => {
    const p1 = PRESET_PROFILES.CRT_H4_M15;
    assert.deepEqual(p1.required, ['4h', '15m']);
    assert.equal(p1.roles.reference, '4h');
    assert.equal(p1.roles.confirmation, '15m');
    assert.ok(!p1.activeTimeframes.includes('1h'));
    assert.ok(!p1.activeTimeframes.includes('5m'));

    const p2 = PRESET_PROFILES.CRT_D1_H1;
    assert.deepEqual(p2.required, ['1d', '1h']);
    assert.notEqual(p1.profileHash, p2.profileHash);
  });

  it('parses natural-language trader instruction with explicit exclusions', () => {
    const parsed = parseNaturalTimeframeInstruction(
      "J'utilise le CRT. Mon analyse se fait sur H4 et mes confirmations sur M15. Je n'utilise pas M5."
    );
    assert.equal(parsed.requiresConfirmation, true);
    assert.equal(parsed.profile.strategy, 'CRT');
    assert.deepEqual(parsed.profile.required, ['4h', '15m']);
    assert.deepEqual(parsed.profile.excluded, ['5m']);
    assert.equal(parsed.profile.roles.reference, '4h');
    assert.equal(parsed.profile.roles.confirmation, '15m');
    assert.ok(!parsed.profile.activeTimeframes.includes('1h'));
    assert.ok(!parsed.profile.activeTimeframes.includes('5m'));
  });

  it('extracts explicit timeframes from imported source without mutating original rules', () => {
    const single = extractTimeframesFromSource('Entrée sur cassure EMA 9/21 en H1 uniquement.');
    assert.deepEqual(single.explicitTimeframes, ['1h']);
    assert.equal(single.originalMutated, false);
    assert.ok(single.researchHypotheses.length > 0);
    assert.deepEqual(single.profile.required, ['1h']);

    const pair = extractTimeframesFromSource('CRT : range D1 puis prise de liquidité H1.');
    assert.deepEqual(pair.explicitTimeframes, ['1d', '1h']);
    assert.deepEqual(pair.profile.required, ['1d', '1h']);
  });

  it('runs MarketStructureIntelligence and /api/market/intelligence strictly on declared profile TFs', async () => {
    const c = makeCandles(25, 2600);
    const intel = analyzeMarketStructureIntelligence({
      symbol: 'frxXAUUSD',
      provider: 'deriv',
      profile: 'CRT_H4_M15',
      seriesByTf: { '4h': c, '15m': c },
      nowMs: c[c.length - 1].t + 1_000_000
    });
    assert.equal(intel.roles.length, 2);
    assert.deepEqual(intel.roles.map((r) => r.tf), ['4H', '15M']);
    assert.equal(intel.timeframeProfile.id, 'CRT_H4_M15');

    const requestedTfs = [];
    const routes = {};
    registerMarketIntelligenceRoutes(
      { get(p, ...h) { routes[p] = h[h.length - 1]; } },
      {
        Market: {
          async getCandles(_sym, tf) {
            requestedTfs.push(tf);
            return { candles: c };
          }
        }
      }
    );
    let resp = null;
    await routes['/api/market/intelligence'](
      { query: { symbol: 'frxXAUUSD', provider: 'deriv', profile: 'CRT_H4_M15' } },
      { status() { return this; }, json(d) { resp = d; return this; } }
    );
    assert.equal(resp.success, true);
    assert.deepEqual(requestedTfs.sort(), ['15m', '4h']);
    assert.equal(resp.intelligence.roles.length, 2);
  });

  it('exposes /api/strategies/timeframe-profile/presets and /parse routes', async () => {
    const routes = { get: {}, post: {} };
    registerTimeframeProfileRoutes({
      get(p, ...h) { routes.get[p] = h[h.length - 1]; },
      post(p, ...h) { routes.post[p] = h[h.length - 1]; }
    });

    let presetsResp = null;
    await routes.get['/api/strategies/timeframe-profile/presets'](
      {},
      { status() { return this; }, json(d) { presetsResp = d; return this; } }
    );
    assert.equal(presetsResp.success, true);
    assert.ok(presetsResp.presets.some((p) => p.id === 'CRT_H4_M15'));

    let parseResp = null;
    await routes.post['/api/strategies/timeframe-profile/parse'](
      { body: { instruction: "J'utilise le CRT. Mon analyse se fait sur H4 et mes confirmations sur M15. Je n'utilise pas M5." } },
      { status() { return this; }, json(d) { parseResp = d; return this; } }
    );
    assert.equal(parseResp.success, true);
    assert.deepEqual(parseResp.profile.required, ['4h', '15m']);
    assert.deepEqual(parseResp.profile.excluded, ['5m']);
  });

  it('unifies StrategyTimeframeProfile with StrategyContract and OrchestrateurTF (W1 check & shared roles)', () => {
    const Contract = require('../strategy-engine/strategy-contract');
    const Orch = require('../strategy-engine/orchestrateur-tf');

    assert.equal(Contract.checkProviderTfSupport('1w', 'deriv').supported, false);
    assert.equal(Contract.checkProviderTfSupport('1w', 'binance').supported, false);

    const crtH4M15 = Contract.fromStrategyTimeframeProfile(PRESET_PROFILES.CRT_H4_M15, { provider: 'deriv' });
    assert.equal(crtH4M15.valid, true);
    assert.deepEqual(crtH4M15.timeframes.context, ['4h']);
    assert.deepEqual(crtH4M15.timeframes.confirmation, ['15m']);
    assert.deepEqual(crtH4M15.timeframes.execution, ['15m']);

    const crtD1H1 = Contract.fromStrategyTimeframeProfile(PRESET_PROFILES.CRT_D1_H1, { provider: 'deriv' });
    assert.equal(crtD1H1.valid, true);

    const smcIntraday = Contract.fromStrategyTimeframeProfile(PRESET_PROFILES.SMC_INTRADAY, { provider: 'deriv' });
    assert.equal(smcIntraday.valid, true);

    const monoM15 = Contract.fromStrategyTimeframeProfile(createStrategyTimeframeProfile({
      id: 'MONO_M15',
      required: ['15m'],
      roles: { context: '15m', execution: '15m' }
    }), { provider: 'deriv' });
    assert.equal(monoM15.valid, true);

    const swingDeriv = Contract.fromStrategyTimeframeProfile(PRESET_PROFILES.SWING_W1_D1_H4, { provider: 'deriv' });
    assert.equal(swingDeriv.valid, false);
    assert.ok(swingDeriv.erreurs.some((e) => /1w/i.test(e)));

    const swingBinance = Contract.fromStrategyTimeframeProfile(PRESET_PROFILES.SWING_W1_D1_H4, { provider: 'binance' });
    assert.equal(swingBinance.valid, false);
    assert.ok(swingBinance.erreurs.some(e => /W1/i.test(e)));

    const { unites } = Orch.unitesOrdonnees({ timeframes: crtH4M15.timeframes });
    const tf15 = unites.find((x) => x.tf === '15m');
    assert.ok(tf15);
    assert.ok(tf15.roles.includes('confirmation'));
    assert.ok(tf15.roles.includes('execution'));
  });

  it('enforces chronological SMC Liquidity Sweep + OB + FVG Retest sequence', () => {
    const { evaluateSmcSweepObFvgRetest } = require('../engine/market-structure-intelligence');
    const baseT = 1_700_000_000_000;
    const step = 900_000;

    // Case 1: Flat/no-sweep candles -> never CONFIRMED
    const flat = makeCandles(25, 100);
    const noSweep = evaluateSmcSweepObFvgRetest({ execCandles: flat, tf: '15m', nowMs: flat[flat.length - 1].t + step });
    assert.equal(noSweep.confirmed, false);
    assert.notEqual(noSweep.status, 'CONFIRMED');

    // Case 2: Valid chronological SSL Sweep -> Bullish Displacement + OB/FVG -> Retest -> Bullish Confirmation
    const candles = [];
    // Build swing low around 100 at idx 6, then bounce to 105
    for (let i = 0; i < 16; i++) {
      const price = i === 6 ? 100 : (i < 6 ? 104 - i * 0.5 : 101 + (i - 6) * 0.4);
      candles.push({ t: baseT + i * step, o: price, h: price + 0.8, l: price - 0.6, c: price + 0.2, closed: true });
    }
    // idx 16: Sweep below 100 (l=98.8) closing back above 100.3
    candles.push({ t: baseT + 16 * step, o: 101.0, h: 101.2, l: 98.8, c: 100.4, closed: true });
    // idx 17: Bearish/pre-displacement candle (OB origin)
    candles.push({ t: baseT + 17 * step, o: 100.5, h: 100.8, l: 99.7, c: 99.9, closed: true });
    // idx 18: Strong bullish displacement creating FVG (l=100.6, h=103.8)
    candles.push({ t: baseT + 18 * step, o: 100.0, h: 103.8, l: 99.9, c: 103.5, closed: true });
    // idx 19: Continuation up leaving gap above idx 17 high (100.8) -> l=102.0 > 100.8 -> FVG [100.8, 102.0]
    candles.push({ t: baseT + 19 * step, o: 103.5, h: 104.5, l: 102.0, c: 104.2, closed: true });
    // idx 20: Retest back into OB/FVG zone [99.7..102.0] and bullish rejection close
    candles.push({ t: baseT + 20 * step, o: 102.2, h: 102.9, l: 100.4, c: 102.6, closed: true });

    const confirmedRes = evaluateSmcSweepObFvgRetest({
      execCandles: candles,
      tf: '15m',
      nowMs: candles[candles.length - 1].t + step
    });
    assert.equal(confirmedRes.confirmed, true);
    assert.equal(confirmedRes.status, 'CONFIRMED');
    assert.equal(confirmedRes.direction, 'BULLISH');
    assert.equal(confirmedRes.chronology.strictlyOrdered, true);
    assert.ok(confirmedRes.chronology.tSweep < confirmedRes.chronology.tZone);
    assert.ok(confirmedRes.chronology.tZone < confirmedRes.chronology.tRetest);
    assert.ok(confirmedRes.entry > confirmedRes.invalidation);
    assert.ok(confirmedRes.tp1 > confirmedRes.entry);
  });

  it('supports generalized H4/M15 and H1/M5 variants for S/R Retest and Supply/Demand', () => {
    const SR = require('../engine/sr-retest-research');
    const SD = require('../engine/supply-demand-walk-forward');

    const assets = [{ symbol: 'EURUSD', provider: 'deriv', actif: true }];
    const srDocs = [{ id: 'sr-1', title: 'Support / Resistance Retest' }];
    const sdDocs = [{ id: 'sd-1', title: 'Supply / Demand Institutional' }];

    const srH4M15 = SR.candidatsPourProfil(srDocs, {
      symbol: 'EURUSD',
      provider: 'deriv',
      tf: '15m',
      profile: { contextTf: 'H4', confirmTf: 'M15', execTf: 'M15' }
    }, assets);
    assert.equal(srH4M15[0].eligible, true);
    assert.equal(srH4M15[0].execTf, '15m');

    const sdH1M5 = SD.candidatsPourProfil(sdDocs, {
      symbol: 'EURUSD',
      provider: 'deriv',
      tf: '5m',
      profile: { contextTf: 'H1', execTf: 'M5' }
    }, assets);
    assert.equal(sdH1M5[0].eligible, true);
    assert.equal(sdH1M5[0].execTf, '5m');
  });
});
