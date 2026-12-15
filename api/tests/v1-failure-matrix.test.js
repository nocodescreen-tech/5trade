'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const SurveillanceHealth = require('../delivery/surveillance-health');
const SignalPolicy = require('../engine/signal-policy');
const SignalPublications = require('../delivery/signal-publications');
const DecisionEngine = require('../engine/DecisionEngine');
const Performance = require('../engine/performance');
const Quantitative = require('../engine/quantitative');
const { computeQuantMetrics } = require('../engine/quant-metrics');

test('Matrice pannes: flux dégradé, cotation périmée, marché fermé', () => {
  const closedLoop = {
    fin: Date.now() - 1000,
    portee: { ciblesDuLot: 2, fermeturesAttendues: 2, ciblesEvaluees: 0, ciblesNonEvaluees: 0 },
    enCours: false
  };
  assert.equal(SurveillanceHealth.statut(closedLoop, 1000, 180_000).state, 'market_closed');

  const degradedLoop = {
    fin: Date.now() - 1000,
    portee: { ciblesDuLot: 2, fermeturesAttendues: 0, ciblesEvaluees: 1, ciblesNonEvaluees: 1 },
    enCours: false
  };
  assert.equal(SurveillanceHealth.statut(degradedLoop, 1000, 180_000).state, 'degraded');

  assert.equal(SurveillanceHealth.statut(closedLoop, 250_000, 180_000).state, 'stale');

  // DecisionEngine refuse également sur bougie Forex en week-end
  const satUtc = Date.UTC(2026, 10, 21, 15, 0, 0);
  const decClosed = DecisionEngine.decider(
    [{ o: 1.05, h: 1.052, l: 1.049, c: 1.051, t: satUtc, closed: true }],
    { symbol: 'frxEURUSD', verifierSession: true },
    { timeframe: '15m' }
  );
  assert.equal(decClosed.decision, 'NO_TRADE');
  assert.match(decClosed.raison, /Marché fermé/i);
});

test('Matrice pannes: refus de règles, incohérence niveaux, synthétiques et version non validée', () => {
  const at = Date.UTC(2026, 11, 14, 10, 0);
  const baseInput = {
    symbol: 'frxEURUSD',
    provider: 'deriv',
    tf: '15m',
    at,
    context: { ok: true },
    confluence: { aligne: true, direction: 'BUY' },
    profile: { id: 'ema-9-21', version: '1.0.0', versionEtat: 'validee' },
    decision: {
      decision: 'ACHAT',
      risque: { ok: true },
      signal: { id: 'strat:ema-9-21' },
      signauxRetenus: [{
        id: 'strat:ema-9-21',
        source: 'strategie',
        executable: true,
        force: 0.85,
        levels: { entry: 1.05, stop: 1.045, target1: 1.06, target2: 1.065 }
      }]
    }
  };

  // Cas nominal valide (aucun ordre envoyé: ordersEnabled=false)
  const valid = SignalPolicy.publication(baseInput);
  assert.equal(valid.ok, true);
  assert.equal(valid.ordersEnabled, false);
  assert.equal(typeof valid.dedupKey, 'string');

  // Version non validée -> refus
  const draft = SignalPolicy.publication({
    ...baseInput,
    profile: { id: 'ema-9-21', version: '1.0.0', versionEtat: 'brouillon' }
  });
  assert.equal(draft.ok, false);

  // Indice synthétique -> recherche uniquement
  const synth = SignalPolicy.publication({ ...baseInput, symbol: 'R_75' });
  assert.equal(synth.ok, false);
  assert.match(synth.reason, /synthétiques/i);

  // Stop inversé / incohérent sur ACHAT -> refus
  const badLevels = SignalPolicy.publication({
    ...baseInput,
    decision: {
      ...baseInput.decision,
      signauxRetenus: [{
        ...baseInput.decision.signauxRetenus[0],
        levels: { entry: 1.05, stop: 1.055, target1: 1.06 }
      }]
    }
  });
  assert.equal(badLevels.ok, false);
});

test('Matrice pannes: déduplication publication et état uncertain si échec de tous les canaux', async () => {
  const table = new Map();
  const sql = (strings, ...vals) => {
    const text = strings.join(' ');
    if (text.includes('insert into signal_publications')) {
      const [key, evaluationId, signal] = vals;
      if (table.has(key)) return Promise.resolve([]);
      table.set(key, {
        publication_key: key,
        evaluation_id: evaluationId,
        signal,
        state: 'sending',
        channels: {},
        created_at: new Date(),
        finished_at: null
      });
      return Promise.resolve([{ publication_key: key }]);
    }
    if (text.includes('update signal_publications')) {
      const [state, channels, key] = vals;
      const row = table.get(key);
      if (row && row.state === 'sending') {
        row.state = state;
        row.channels = channels;
        row.finished_at = new Date();
        return Promise.resolve([{publication_key:key,state}]);
      }
      return Promise.resolve([]);
    }
    if (text.includes('from signal_publications')) {
      return Promise.resolve([...table.values()]);
    }
    return Promise.resolve([]);
  };
  sql.json = v => v;

  const repo = SignalPublications.repository(sql);
  const sig = { symbol: 'frxXAUUSD', provider: 'deriv', tf: '15m' };
  const firstClaim = await repo.claim('dedup:xau:1', '101', sig);
  const dupClaim = await repo.claim('dedup:xau:1', '102', sig);
  assert.equal(firstClaim, true);
  assert.equal(dupClaim, false);

  const failedState = await repo.finish('dedup:xau:1', { email: false, push: false, telegram: false });
  assert.equal(failedState, 'uncertain');
  const recent = await repo.recent(5);
  assert.equal(recent[0].state, 'uncertain');
  await assert.rejects(repo.finish('dedup:xau:1',{telegram:true}),/déjà finalisé/);
  await assert.rejects(repo.finish('unknown',{email:true}),/non enregistré/);
  assert.equal((await repo.recent(5))[0].state,'uncertain');
});

test('Quant Lab: parité Profit Factor, Drawdown et Monte-Carlo sur les mêmes 12 trades clôturés', () => {
  const baseAt = Date.UTC(2026, 11, 1, 9, 0);
  const rSeries = [1.5, -1, 2.0, -1, 1.2, 2.4, -1, -1, 1.8, 2.1, -1, 1.6];
  const trades = rSeries.map((r, i) => ({
    id: `t_${i}`,
    r,
    pnl: r * 100,
    at: baseAt + i * 3_600_000,
    closAt: baseAt + i * 3_600_000 + 1_800_000,
    openedAt: new Date(baseAt + i * 3_600_000).toISOString(),
    closedAt: new Date(baseAt + i * 3_600_000 + 1_800_000).toISOString(),
    status: 'closed',
    instrument: 'frxXAUUSD'
  }));

  const perfGlobal = Performance.metriques(trades);
  const qMetrics = computeQuantMetrics(trades, { initialCapital: 10_000, minSampleForRatios: 5 });
  const mc = Quantitative.monteCarlo(trades, { iterations: 500, graine: 42 });

  assert.equal(perfGlobal.n, 12);
  assert.equal(qMetrics.tradeCount, 12);
  assert.equal(perfGlobal.drawdownBasis, 'realized_close');
  assert.equal(qMetrics.drawdownBasis, 'realized_close');
  assert.equal(mc.drawdownBasis, 'realized_close');
  assert.equal(mc.ok, true);
  assert.equal(mc.drawdownReel, perfGlobal.maxDrawdownR);
  assert.equal(perfGlobal.profitFactor, qMetrics.profitFactor);
  assert.ok(mc.drawdown95 >= mc.drawdownMedian);
});
