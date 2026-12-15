'use strict';

const SR = require('./strategies-research');
const Frais = require('../core/frais');
const { TF_MS } = require('../sources/market');
const { STRICT_CRITERIA } = require('../tools/qualify-strategies-oos.cjs');

function runOosBacktestLoop({ provider = 'deriv', symbol, tf = '15m', candles, feesConfig } = {}) {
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
      leaderboard: []
    };
  }

  const fees = feesConfig || Frais.configuration();
  const lastPrice = clean[clean.length - 1].c;
  const f = Frais.fraisPour(symbol, lastPrice, fees);
  if (!f.connu) {
    return { ok: false, reason: `Frais inconnus pour ${symbol}`, leaderboard: [] };
  }

  const coutPrix = (f.spread || 0) + (f.glissement || 0) + (f.commissionPct || 0) * 2 * lastPrice;
  const split = Math.floor(clean.length * (1 - STRICT_CRITERIA.oosRatio));
  const oos = clean.slice(split);

  const exitModes = Object.values(SR.MODE_SORTIE);
  const leaderboard = [];

  for (const s of SR.strategies) {
    for (const modeSortie of exitModes) {
      const r = SR.replay(oos, s.id, {
        step: TF_MS[tf],
        coutPrix,
        modeSortie
      });
      const m = r.metriques || {};
      const reasons = [];
      if ((r.clotures || 0) < STRICT_CRITERIA.minTrades) reasons.push(`trades ${r.clotures || 0} < ${STRICT_CRITERIA.minTrades}`);
      if (m.netR == null || m.netR <= STRICT_CRITERIA.minNetR) reasons.push(`netR <= ${STRICT_CRITERIA.minNetR}`);
      if (m.profitFactor == null || m.profitFactor < STRICT_CRITERIA.minProfitFactor) reasons.push(`PF < ${STRICT_CRITERIA.minProfitFactor}`);
      if (m.drawdownR == null || m.drawdownR > STRICT_CRITERIA.maxDrawdownR) reasons.push(`DD_R > ${STRICT_CRITERIA.maxDrawdownR}`);

      leaderboard.push({
        strategyId: s.id,
        modeSortie,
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
      });
    }
  }

  leaderboard.sort((a, b) => {
    if (a.verdict !== b.verdict) return a.verdict === 'QUALIFIED' ? -1 : 1;
    return (b.netR ?? -999) - (a.netR ?? -999);
  });

  return {
    ok: true,
    criteria: STRICT_CRITERIA,
    testedVariants: leaderboard.length,
    qualifiedCount: leaderboard.filter((x) => x.verdict === 'QUALIFIED').length,
    leaderboard
  };
}

module.exports = { runOosBacktestLoop };
