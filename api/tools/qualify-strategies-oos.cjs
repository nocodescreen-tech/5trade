'use strict';

const Historique = require('../sources/historique');
const SR = require('../engine/strategies-research');
const Frais = require('../core/frais');
const { TF_MS } = require('../sources/market');

const STRICT_CRITERIA = Object.freeze({
  minTotalCandles: 1000,
  oosRatio: 0.4,
  minTrades: 20,
  minNetR: 0,
  minProfitFactor: 1.2,
  maxDrawdownR: 12
});

function evaluateSeriesOOS({ provider = 'deriv', symbol, tf = '15m', candles, strategyIds, feesConfig } = {}) {
  if (!symbol || !Object.hasOwn(TF_MS, tf)) {
    throw Error('Symbole et unité de temps valides requis');
  }
  const clean = (Array.isArray(candles) ? candles : [])
    .filter((c) => c && c.closed === true && Number.isFinite(c.t) && [c.o, c.h, c.l, c.c].every(Number.isFinite))
    .sort((a, b) => a.t - b.t)
    .slice(-2400);

  if (clean.length < STRICT_CRITERIA.minTotalCandles) {
    return {
      ok: false,
      reason: `Historique insuffisant (${clean.length} < ${STRICT_CRITERIA.minTotalCandles} bougies)`,
      results: []
    };
  }

  const fees = feesConfig || Frais.configuration();
  const lastPrice = clean[clean.length - 1].c;
  const f = Frais.fraisPour(symbol, lastPrice, fees);
  if (!f.connu) {
    return {
      ok: false,
      reason: `Frais inconnus pour ${symbol}`,
      results: []
    };
  }
  const coutPrix = (f.spread || 0) + (f.glissement || 0) + (f.commissionPct || 0) * 2 * lastPrice;
  const split = Math.floor(clean.length * (1 - STRICT_CRITERIA.oosRatio));
  const oos = clean.slice(split);

  const targets = Array.isArray(strategyIds) && strategyIds.length
    ? SR.strategies.filter((s) => strategyIds.includes(s.id))
    : SR.strategies;

  const results = targets.map((s) => {
    const r = SR.replay(oos, s.id, {
      step: TF_MS[tf],
      coutPrix,
      modeSortie: SR.MODE_SORTIE.TP_FIXE
    });
    const m = r.metriques || {};
    const reasons = [];
    if ((r.clotures || 0) < STRICT_CRITERIA.minTrades) {
      reasons.push(`trades ${r.clotures || 0} < ${STRICT_CRITERIA.minTrades}`);
    }
    if (m.netR == null || m.netR <= STRICT_CRITERIA.minNetR) {
      reasons.push(`netR ${m.netR != null ? m.netR.toFixed(2) : 'null'} <= ${STRICT_CRITERIA.minNetR}`);
    }
    if (m.profitFactor == null || m.profitFactor < STRICT_CRITERIA.minProfitFactor) {
      reasons.push(`PF ${m.profitFactor != null ? m.profitFactor.toFixed(2) : 'null'} < ${STRICT_CRITERIA.minProfitFactor}`);
    }
    if (m.drawdownR == null || m.drawdownR > STRICT_CRITERIA.maxDrawdownR) {
      reasons.push(`DD_R ${m.drawdownR != null ? m.drawdownR.toFixed(2) : 'null'} > ${STRICT_CRITERIA.maxDrawdownR}`);
    }
    return {
      strategyId: s.id,
      provider,
      symbol,
      tf,
      totalCandles: clean.length,
      oosCandles: oos.length,
      coutPrix: +coutPrix.toFixed(6),
      trades: r.clotures || 0,
      winRate: m.winRate != null ? +m.winRate.toFixed(4) : null,
      netR: m.netR != null ? +m.netR.toFixed(3) : null,
      profitFactor: m.profitFactor != null ? +m.profitFactor.toFixed(3) : null,
      drawdownR: m.drawdownR != null ? +m.drawdownR.toFixed(3) : null,
      verdict: reasons.length === 0 ? 'QUALIFIED' : 'NO-GO',
      reasons
    };
  });

  return { ok: true, criteria: STRICT_CRITERIA, results };
}

function runFromLocalArchive({ provider = 'deriv', symbols = ['frxXAUUSD', 'frxEURUSD'], tf = '15m' } = {}) {
  const summary = [];
  for (const symbol of symbols) {
    let candles = [];
    try {
      candles = Historique.charger(provider, symbol, tf);
    } catch {
      candles = [];
    }
    const ev = evaluateSeriesOOS({ provider, symbol, tf, candles });
    summary.push({ symbol, tf, provider, ...ev });
  }
  return summary;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const tfIdx = args.indexOf('--tf');
  const tf = tfIdx >= 0 && args[tfIdx + 1] ? args[tfIdx + 1] : '15m';
  const out = runFromLocalArchive({ tf });
  console.log(JSON.stringify(out, null, 2));
}

module.exports = { STRICT_CRITERIA, evaluateSeriesOOS, runFromLocalArchive };
