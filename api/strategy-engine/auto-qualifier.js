'use strict';

const DB = require('../core/db');
const Historique = require('../sources/historique');
const Market = require('../sources/market');
const Archive = require('../data-engine/provider-candles');
const EventBus = require('../core/event-bus');
const { evaluateSeriesOOS, STRICT_CRITERIA } = require('../tools/qualify-strategies-oos.cjs');

async function loadOrSyncCandles({ symbol, tf, provider = 'deriv', candles = null, autoSync = false, nombre = 2400 } = {},
 {db=DB,history=Historique,archive=Archive,clock=Date.now}={}){
  if(!Number.isInteger(nombre)||nombre<1000||nombre>50000)throw Error('Nombre de bougies invalide (1000–50000)');
  if(!symbol||!Object.hasOwn(Market.TF_MS,tf)||!['deriv','yahoo','binance'].includes(provider))throw Error('Identité historique invalide');
  if(Array.isArray(candles)&&candles.length)return {candles,synced:false,source:'provided'};
  const pg=db.isPg();
  if(!pg&&(process.env.NODE_ENV==='production'||process.env.DATABASE_URL))throw Error('PostgreSQL indisponible pour la qualification');
  const repo=pg?archive.repository():null;
  if(repo)await repo.init();
  const read=()=>repo?repo.read(symbol,tf,provider,{limite:nombre}):history.charger(provider,symbol,tf);
  if(!autoSync)return {candles:await read(),synced:false,source:pg?'postgresql':'local'};
  // A sufficiently long archive may nevertheless be weeks old. Explicit
  // autoSync and the periodic scheduler must refresh, not replay stale input.
  const meta=await history.telecharger({symbol,tf,nombre:Math.min(50000,nombre+1),provider});
  if(meta.provider!==provider)throw Error('Historique hors fournisseur');
  const asOf=clock();
  const downloaded=history.charger(provider,symbol,tf).filter(c=>c&&c.closed===true&&Number.isSafeInteger(c.t)&&c.t+Market.TF_MS[tf]<=asOf);
  if(!downloaded.length)throw Error('Aucune bougie clôturée téléchargée');
  if(repo){
    // Keep previously archived evidence immutable while filling every
    // missing provider timestamp, including gaps inside the archive.
    const wr=await repo.write(symbol,tf,provider,downloaded,asOf,{preserveRevisions:true});
    if(!wr?.ok)throw Error('Écriture PostgreSQL non confirmée');
    const rows=await read();
    if(!rows.length)throw Error('Relecture PostgreSQL incomplète');
    const oldest=rows.length>=nombre?Math.min(...rows.map(c=>c.t)):-Infinity;
    const archived=new Set(rows.map(c=>c.t));
    if(downloaded.some(c=>c.t>=oldest&&!archived.has(c.t)))throw Error('Relecture PostgreSQL incomplète');
    return {candles:rows,synced:true,source:'postgresql',revisionsPreserved:wr.revisionsPreserved??0};
  }
  return {candles:downloaded,synced:true,source:'local'};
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
  const { candles: loaded, synced, source, revisionsPreserved = 0 } = await loadOrSyncCandles({ symbol, tf, provider, candles, autoSync, nombre });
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
    archiveSource:source,
    archiveRevisionsPreserved:revisionsPreserved,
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
  loadOrSyncCandles,
  runAutoQualification,
  alignStrategiesMetadata,
  startAutoQualificationScheduler
};
