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
});
