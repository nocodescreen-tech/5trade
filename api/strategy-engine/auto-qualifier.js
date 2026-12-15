'use strict';

const DB = require('../core/db');
const Historique = require('../sources/historique');
const Market = require('../sources/market');
const Archive = require('../data-engine/provider-candles');
const EventBus = require('../core/event-bus');
const { evaluateSeriesOOS, STRICT_CRITERIA } = require('../tools/qualify-strategies-oos.cjs');

async function loadOrSyncCandles({ symbol, tf, provider = 'deriv', candles = null, autoSync = false, nombre = 2400 } = {}) {
  if(!Number.isInteger(nombre)||nombre<1000||nombre>50000)throw Error('Nombre de bougies invalide (1000–50000)');
  let series = Array.isArray(candles) ? candles : [];
  if (!series.length && DB.isPg()) {
    try {
      const repo = Archive.repository();
      await repo.init();
      series = await repo.read(symbol, tf, provider, { limite: nombre });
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
  if (series.length < (nombre===2400?STRICT_CRITERIA.minTotalCandles:nombre) && autoSync) {
    const meta = await Historique.telecharger({ symbol, tf, nombre: Math.min(50000,nombre+1), provider });
    if(meta.provider!==provider) throw Error('Historique hors fournisseur');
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
  // Integrated model results are research evidence only. Never mutate saved
  // strategy qualifications by matching a title, ID or model alias.
  return [];
}

async function runAutoQualification({
  symbol = 'frxXAUUSD',
  tf = '15m',
  provider = 'deriv',
  candles = null,
  autoSync = false,
  strategyIds = null,
  nombre = 2400,
  loadStrategies = null,
  saveStrategy = null
} = {}) {
  const { candles: loaded, synced } = await loadOrSyncCandles({ symbol, tf, provider, candles, autoSync, nombre });
  const evaluation = evaluateSeriesOOS({ provider, symbol, tf, candles: loaded, strategyIds, nombre });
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
