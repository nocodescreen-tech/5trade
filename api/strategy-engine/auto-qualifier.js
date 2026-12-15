'use strict';

const DB = require('../core/db');
const Historique = require('../sources/historique');
const Market = require('../sources/market');
const Archive = require('../data-engine/provider-candles');
const EventBus = require('../core/event-bus');
const { evaluateSeriesOOS, STRICT_CRITERIA } = require('../tools/qualify-strategies-oos.cjs');

async function loadOrSyncCandles({ symbol, tf, provider = 'deriv', candles = null, autoSync = false } = {}) {
  let series = Array.isArray(candles) ? candles : [];
  if (!series.length && DB.isPg()) {
    try {
      const repo = Archive.repository();
      await repo.init();
      series = await repo.read(symbol, tf, provider, { limite: 2400 });
    } catch {
      series = [];
    }
  }
  if (!series.length) {
    try {
      series = Historique.charger(provider, symbol, tf);
    } catch {
      series = [];
    }
  }

  let synced = false;
  if (series.length < STRICT_CRITERIA.minTotalCandles && autoSync) {
    const meta = await Historique.telecharger({ symbol, tf, nombre: 2400 });
    series = Historique.charger(meta.provider, symbol, tf)
      .filter((c) => c && c.closed === true && Number.isFinite(c.t) && c.t + Market.TF_MS[tf] <= Date.now());
    synced = true;
    if (DB.isPg() && series.length) {
      const repo = Archive.repository();
      await repo.init();
      await repo.write(symbol, tf, meta.provider, series);
    }
  }
  return { candles: series, synced };
}

async function alignStrategiesMetadata(results, { loadStrategies, saveStrategy } = {}) {
  if (typeof loadStrategies !== 'function' || typeof saveStrategy !== 'function' || !Array.isArray(results)) {
    return [];
  }
  const docs = await loadStrategies().catch(() => []);
  const byId = new Map();
  for (const r of results) byId.set(r.strategyId, r);

  const aligned = [];
  const verifiedAt = new Date().toISOString();
  for (const doc of docs) {
    if (!doc) continue;
    const matchKey = byId.has(doc.id)
      ? doc.id
      : (doc.moteur?.modele && byId.has(doc.moteur.modele) ? doc.moteur.modele : null);
    if (!matchKey) continue;
    const r = byId.get(matchKey);
    const updated = {
      ...doc,
      qualifieeOOS: r.verdict === 'QUALIFIED',
      oosQualification: {
        verdict: r.verdict,
        symbol: r.symbol,
        tf: r.tf,
        provider: r.provider,
        trades: r.trades,
        winRate: r.winRate,
        netR: r.netR,
        profitFactor: r.profitFactor,
        drawdownR: r.drawdownR,
        coutPrix: r.coutPrix,
        reasons: r.reasons,
        verifiedAt
      }
    };
    await saveStrategy(updated);
    aligned.push({ id: doc.id, matchKey, verdict: r.verdict });
  }
  return aligned;
}

async function runAutoQualification({
  symbol = 'frxXAUUSD',
  tf = '15m',
  provider = 'deriv',
  candles = null,
  autoSync = false,
  strategyIds = null,
  loadStrategies = null,
  saveStrategy = null
} = {}) {
  const { candles: loaded, synced } = await loadOrSyncCandles({ symbol, tf, provider, candles, autoSync });
  const evaluation = evaluateSeriesOOS({ provider, symbol, tf, candles: loaded, strategyIds });
  let aligned = [];
  if (evaluation.ok) {
    aligned = await alignStrategiesMetadata(evaluation.results, { loadStrategies, saveStrategy });
    const qualified = evaluation.results.filter((r) => r.verdict === 'QUALIFIED');
    try {
      EventBus.publish(EventBus.EVENTS.STRATEGY_UPDATED, {
        source: 'auto-qualifier',
        symbol,
        tf,
        provider,
        qualifiedCount: qualified.length,
        qualifiedIds: qualified.map((q) => q.strategyId),
        totalEvaluated: evaluation.results.length
      });
    } catch {}
  }
  return {
    ...evaluation,
    synced,
    alignedCount: aligned.length,
    aligned
  };
}

let schedulerTimer = null;
let schedulerRunning = false;

function startAutoQualificationScheduler({
  intervalMs = 6 * 3600 * 1000,
  getTargets = null,
  loadStrategies = null,
  saveStrategy = null
} = {}) {
  if (schedulerTimer) return schedulerTimer;
  const runCycle = async () => {
    if (schedulerRunning) return;
    schedulerRunning = true;
    try {
      const targets = typeof getTargets === 'function'
        ? await getTargets()
        : [{ symbol: 'frxXAUUSD', tf: '15m', provider: 'deriv' }];
      for (const t of (targets || []).slice(0, 4)) {
        if (!t?.symbol) continue;
        await runAutoQualification({
          symbol: t.symbol,
          tf: t.tf || '15m',
          provider: t.provider || 'deriv',
          autoSync: true,
          loadStrategies,
          saveStrategy
        }).catch(() => {});
      }
    } finally {
      schedulerRunning = false;
    }
  };
  schedulerTimer = setInterval(runCycle, Math.max(60_000, Number(intervalMs) || 6 * 3600 * 1000));
  if (typeof schedulerTimer.unref === 'function') schedulerTimer.unref();
  return schedulerTimer;
}

module.exports = {
  runAutoQualification,
  alignStrategiesMetadata,
  startAutoQualificationScheduler
};
