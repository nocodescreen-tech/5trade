'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Market = require('../sources/market');
const SignalPolicy = require('../engine/signal-policy');
const { ouvrirEtape } = require('../strategy-engine/role-pipeline');
const DecisionEngine = require('../engine/DecisionEngine');
const { computeQuantMetrics } = require('../engine/quant-metrics');

test('Market.applyStreamCandle emits closed:true on previous bar when new bar opens', () => {
  const sym = 'R_75';
  const tf = '5m';
  const step = Market.TF_MS[tf];
  const baseT = Math.floor((Date.now() - 3 * step) / step) * step;

  const first = Market.applyStreamCandle('deriv', sym, tf, {
    t: baseT, o: 100, h: 105, l: 98, c: 103, v: 0, closed: false
  });
  assert.equal(first.length, 1);
  assert.equal(first[0].closed, false);

  const second = Market.applyStreamCandle('deriv', sym, tf, {
    t: baseT + step, o: 103, h: 106, l: 101, c: 104, v: 0, closed: false
  });
  assert.equal(second.length, 2);
  assert.equal(second[0].t, baseT);
  assert.equal(second[0].closed, true);
  assert.equal(second[1].t, baseT + step);
  assert.equal(second[1].closed, false);
});

test('SignalPolicy.advisoryPublication allows draft/observation setups without breaking strict publication', () => {
  const decision = {
    decision: 'ACHAT',
    risque: { ok: false },
    signal: { id: 'strat:draft_1', direction: 'BUY', entree: 100, stop: 95, objectifs: [110, 115] },
    signauxRetenus: [{ id: 'strat:draft_1', source: 'strategie', executable: true, entree: 100, stop: 95, objectifs: [110, 115] }]
  };
  const profile = { id: 'draft_1', version: '0.1.0', versionEtat: 'brouillon' };
  const strictRes = SignalPolicy.publication({ decision, profile, symbol: 'EURUSD', provider: 'deriv', tf: '15m', at: 123456, confluence: { aligne: false }, context: { ok: false } });
  assert.equal(strictRes.ok, false);

  const advRes = SignalPolicy.advisoryPublication({ decision, profile, symbol: 'EURUSD', provider: 'deriv', tf: '15m', at: 123456 });
  assert.equal(advRes.ok, true);
  assert.equal(advRes.advisory, true);
  assert.equal(advRes.ordersEnabled, false);
  assert.equal(advRes.direction, 'BUY');
  assert.equal(advRes.rr, 2);
});

test('role-pipeline ouvrirEtape executes generic OperatorRegistry primitives (e.g. FVG) and emits zones', () => {
  const step = 900_000;
  const start = Date.now() - 30 * step;
  const bars = [];
  for (let i = 0; i < 25; i++) {
    const o = 100 + i * 0.5;
    bars.push({ t: start + i * step, o, h: o + 1, l: o - 0.5, c: o + 0.6, v: 10, closed: true });
  }
  // Create a clear bullish FVG on the last 3 bars: bar[n-1].l > bar[n-3].h
  bars[22] = { t: start + 22 * step, o: 110, h: 111, l: 109.5, c: 110.5, v: 10, closed: true };
  bars[23] = { t: start + 23 * step, o: 111, h: 116, l: 110.8, c: 115.5, v: 20, closed: true };
  bars[24] = { t: start + 24 * step, o: 115.5, h: 117, l: 114, c: 116.5, v: 15, closed: true };

  const res = ouvrirEtape({
    bars,
    tf: 'M15',
    role: 'execution',
    profile: { id: 'op_fvg', regles: [], operators: ['FVG'] },
    symbol: 'BTCUSDT',
    provider: 'binance',
    at: start + 25 * step,
    closeAt: start + 25 * step,
    precedents: []
  });
  assert.equal(res.status, 'confirme');
  assert.equal(res.direction, 'BUY');
  assert.ok(Array.isArray(res.zones) && res.zones.length >= 1);
  assert.equal(res.zones[0].tf, 'M15');
  assert.equal(res.zones[0].operator, 'FVG');
});

test('DecisionEngine.decider enforces fundamentalContext directional confluence when requested', () => {
  const step = 300_000;
  const start = Date.now() - 40 * step;
  const bars = [];
  for (let i = 0; i < 35; i++) {
    const o = 2000 + i * 2;
    bars.push({ t: start + i * step, o, h: o + 3, l: o - 1, c: o + 2, v: 10, closed: true });
  }
  const resCounter = DecisionEngine.decider(bars, { symbol: 'frxXAUUSD', timeframe: '5m', provider: 'deriv' }, {
    sansRisqueCompte: true,
    verifierFrais: false,
    fundamentalContext: { bias: 'BEARISH', macroBlocked: false, enforceAlignment: true }
  });
  assert.notEqual(resCounter.decision, 'ACHAT');

  const resBlocked = DecisionEngine.decider(bars, { symbol: 'frxXAUUSD', timeframe: '5m', provider: 'deriv' }, {
    sansRisqueCompte: true,
    verifierFrais: false,
    fundamentalContext: { bias: 'BULLISH', macroBlocked: true, macroReason: 'CPI USD dans 5 min' }
  });
  assert.notEqual(resBlocked.decision, 'ACHAT');
  assert.notEqual(resBlocked.decision, 'VENTE');
});

test('quant-metrics exposes decisiveWinRate and sampleReliable flag', () => {
  const trades = [
    { pnl: 100, r: 2 },
    { pnl: -50, r: -1 },
    { pnl: 0, r: 0 }
  ];
  const m = computeQuantMetrics(trades, { initialCapital: 1000 });
  assert.equal(m.sampleReliable, false);
  assert.equal(m.decisiveWinRate, 50);
  assert.equal(m.expectancyUnit, 'currency');
  assert.equal(m.averageRUnit, 'R');
});

test('Signals.profilDepuisStrategie and Monitoring.executable accept operator-driven strategies', () => {
  const Signals = require('../engine/signals');
  const Monitoring = require('../strategy-engine/monitoring-profile');
  const doc = {
    id: 'op_strat_1',
    title: 'Stratégie opérateurs génériques',
    actif: true,
    version: '1.0.0',
    knowledgeReview: { statut: 'verifie' },
    moteur: {
      operators: ['OB', 'FVG'],
      timeframes: { contexte: ['H4'], execution: ['M15'] }
    }
  };
  const prof = Signals.profilDepuisStrategie(doc);
  assert.equal(prof.executable, true);
  assert.deepEqual(prof.operators, ['OB', 'FVG']);
  assert.equal(Monitoring.executable(prof), true);
});

test('operational-qualification marketReadiness supports session-aware real markets when enabled', () => {
  const OQ = require('../strategy-engine/operational-qualification');
  const market = { providerById: require('../sources/market').providerById };
  const blocked = OQ.marketReadiness({ symbol: 'frxXAUUSD', provider: 'deriv' }, market);
  assert.equal(blocked.admissibleAuRejeu, false);

  const allowed = OQ.marketReadiness({ symbol: 'frxXAUUSD', provider: 'deriv' }, { allowSessionMarkets: true }, market);
  assert.equal(allowed.admissibleAuRejeu, true);
  assert.equal(allowed.context.mode, 'session-aware');
  assert.equal(allowed.context.venue, 'deriv-metaux');
});
