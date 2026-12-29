'use strict';
/**
 * 5TRADE PRO V2.0 — Métriques Quant Lab & Backtesting (Lot 11).
 *
 * Règle stricte : ne jamais afficher ou fabriquer une métrique lorsque les
 * données nécessaires sont insuffisantes (renvoie `null` explicitement).
 */

const { rValide, instant, ordreRealise } = require('./performance');

function computeQuantMetrics(trades = [], { initialCapital = 10_000, minSampleForRatios = 5 } = {}) {
  const valid = (Array.isArray(trades) ? trades : [])
    .filter(t => t && rValide(t.pnl) && (t.status == null || t.status === 'closed'))
    .map(t => ({ ...t, at: t.openedAt ?? t.at, closAt: t.closedAt ?? t.closAt }))
    .sort((a,b) => (Number.isFinite(instant(a.at))?instant(a.at):Infinity) - (Number.isFinite(instant(b.at))?instant(b.at):Infinity));
  const { ordre: closed, drawdownBasis } = ordreRealise(valid);
  const tradeCount = closed.length;
  if (tradeCount === 0) {
    return {
      tradeCount: 0,
      winRate: null,
      profitFactor: null,
      sansPerte: false,
      drawdownBasis: null,
      initialCapital,
      expectancy: null,
      averageR: null,
      maxDrawdown: null,
      maxDrawdownPct: null,
      sharpeRatio: null,
      sortinoRatio: null,
      recoveryFactor: null,
      averageMAE: null,
      averageMFE: null,
      maxLosingStreak: 0,
      equityCurve: [initialCapital],
      drawdownCurve: [0],
      bySession: {},
      byMarket: {}
    };
  }

  let wins = 0, losses = 0, grossProfit = 0, grossLoss = 0;
  let equity = initialCapital, peak = initialCapital;
  let maxDrawdown = 0, maxDrawdownPct = 0;
  let curLossStreak = 0, maxLosingStreak = 0;
  const equityCurve = [initialCapital];
  const drawdownCurve = [0];
  const returns = [];
  const rValues = [];
  const maeValues = [];
  const mfeValues = [];
  const bySession = {};
  const byMarket = {};

  for (const t of closed) {
    const pnl = Number(t.pnl);
    const prevEquity = equity;
    equity += pnl;
    equityCurve.push(Number(equity.toFixed(4)));
    if (prevEquity > 0) returns.push(pnl / prevEquity);

    if (equity > peak) peak = equity;
    const dd = peak - equity;
    const ddPct = peak > 0 ? (dd / peak) * 100 : 0;
    if (dd > maxDrawdown) maxDrawdown = dd;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;
    drawdownCurve.push(Number(ddPct.toFixed(4)));

    if (pnl > 0) {
      wins++;
      grossProfit += pnl;
      curLossStreak = 0;
    } else if (pnl < 0) {
      losses++;
      grossLoss += Math.abs(pnl);
      curLossStreak++;
      if (curLossStreak > maxLosingStreak) maxLosingStreak = curLossStreak;
    } else {
      curLossStreak = 0;
    }

    if (rValide(t.r)) rValues.push(Number(t.r));
    if (rValide(t.mae)) maeValues.push(Number(t.mae));
    if (rValide(t.mfe)) mfeValues.push(Number(t.mfe));

    if (t.session) {
      const s = String(t.session);
      bySession[s] = bySession[s] || { trades: 0, pnl: 0, wins: 0 };
      bySession[s].trades++;
      bySession[s].pnl = Number((bySession[s].pnl + pnl).toFixed(4));
      if (pnl > 0) bySession[s].wins++;
    }
    if (t.instrument || t.pair) {
      const m = String(t.instrument || t.pair).toUpperCase();
      byMarket[m] = byMarket[m] || { trades: 0, pnl: 0, wins: 0 };
      byMarket[m].trades++;
      byMarket[m].pnl = Number((byMarket[m].pnl + pnl).toFixed(4));
      if (pnl > 0) byMarket[m].wins++;
    }
  }

  const netProfit = equity - initialCapital;
  const winRate = Number(((wins / tradeCount) * 100).toFixed(2));
  const decisiveCount = wins + losses;
  const decisiveWinRate = decisiveCount > 0 ? Number(((wins / decisiveCount) * 100).toFixed(2)) : null;
  const sampleReliable = tradeCount >= 30;
  const profitFactor = grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(3)) : null;
  const expectancy = Number((netProfit / tradeCount).toFixed(4));
  const averageR = rValues.length ? Number((rValues.reduce((a, b) => a + b, 0) / rValues.length).toFixed(3)) : null;
  const averageMAE = maeValues.length ? Number((maeValues.reduce((a, b) => a + b, 0) / maeValues.length).toFixed(4)) : null;
  const averageMFE = mfeValues.length ? Number((mfeValues.reduce((a, b) => a + b, 0) / mfeValues.length).toFixed(4)) : null;
  const recoveryFactor = maxDrawdown > 0 ? Number((netProfit / maxDrawdown).toFixed(3)) : null;

  let sharpeRatio = null;
  let sortinoRatio = null;
  if (returns.length >= minSampleForRatios) {
    const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
    const variance = returns.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / (returns.length - 1);
    const std = Math.sqrt(variance);
    if (std > 0) sharpeRatio = Number(((mean / std) * Math.sqrt(returns.length)).toFixed(3));

    const downside = returns.filter(r => r < 0);
    if (downside.length >= 2) {
      const downVar = downside.reduce((a, b) => a + b * b, 0) / downside.length;
      const downStd = Math.sqrt(downVar);
      if (downStd > 0) sortinoRatio = Number(((mean / downStd) * Math.sqrt(returns.length)).toFixed(3));
    }
  }

  return {
    tradeCount,
    winRate,
    decisiveWinRate,
    sampleReliable,
    profitFactor,
    sansPerte: grossLoss === 0 && grossProfit > 0,
    drawdownBasis,
    initialCapital,
    expectancy,
    expectancyUnit: 'currency',
    averageR,
    averageRUnit: 'R',
    maxDrawdown: Number(maxDrawdown.toFixed(4)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    sharpeRatio,
    sortinoRatio,
    recoveryFactor,
    averageMAE,
    averageMFE,
    maxLosingStreak,
    equityCurve,
    drawdownCurve,
    bySession,
    byMarket
  };
}

module.exports = { computeQuantMetrics };
