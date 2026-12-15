'use strict';
/**
 * 5TRADE PRO V2.0 — Contexte Fondamental & Confluence News/Macro par Setup.
 *
 * Relie de façon déterministe et non exécutable :
 *   1. Les impacts IA des dépêches (api/delivery/news-impact.js)
 *   2. La politique de restriction du calendrier économique (api/market-intelligence/macro-policy.js)
 *   3. Les séries macro FRED (DFII10 taux réels US, DTWEXBGS dollar) pour XAU/USD
 *
 * Règle stricte : contexte indicatif de confluence uniquement ; ne crée jamais
 * de signal seul et ne contourne jamais SignalPolicy ni RiskEngine.
 */

const SIDES = Object.freeze({ ACHAT: 1, VENTE: -1, NEUTRE: 0 });

function pairParts(symbol) {
  const sym = String(symbol || '').replace(/^(?:frx|cry)/i, '').replace('/', '').toUpperCase();
  if (/^[A-Z]{6}$/.test(sym)) return [sym.slice(0, 3), sym.slice(3)];
  return [];
}

function summarizeNewsImpacts(parArticle, symbol) {
  const [base, quote] = pairParts(symbol);
  if (!base || !quote) {
    return { pair: null, bias: 'NEUTRAL', score: 0, matchedArticles: 0, reasons: [] };
  }
  const entries = Object.values(parArticle && typeof parArticle === 'object' ? parArticle : {});
  let baseScore = 0;
  let quoteScore = 0;
  let matchedArticles = 0;
  const reasons = [];

  for (const item of entries) {
    const exps = Array.isArray(item?.expositions) ? item.expositions : [];
    const expBase = exps.find(e => e?.actif === base);
    const expQuote = exps.find(e => e?.actif === quote);
    if (!expBase && !expQuote) continue;
    matchedArticles += 1;
    if (expBase && SIDES[expBase.sens] !== undefined) {
      baseScore += SIDES[expBase.sens];
      if (expBase.raison && reasons.length < 4) {
        reasons.push(`${base} (${expBase.sens}) : ${String(expBase.raison).slice(0, 160)}`);
      }
    }
    if (expQuote && SIDES[expQuote.sens] !== undefined) {
      quoteScore += SIDES[expQuote.sens];
      if (expQuote.raison && reasons.length < 4) {
        reasons.push(`${quote} (${expQuote.sens}) : ${String(expQuote.raison).slice(0, 160)}`);
      }
    }
  }

  const net = baseScore - quoteScore;
  let bias = 'NEUTRAL';
  if (net > 0) bias = 'BULLISH';
  else if (net < 0) bias = 'BEARISH';
  else if (matchedArticles > 0 && (baseScore !== 0 || quoteScore !== 0)) bias = 'MIXED';

  return { pair: `${base}${quote}`, base, quote, bias, score: net, matchedArticles, reasons };
}

function summarizeFredMacro(goldMacro, symbol) {
  const [base, quote] = pairParts(symbol);
  if (!goldMacro || !Array.isArray(goldMacro.series) || (!['XAU', 'XAG'].includes(base) && quote !== 'USD')) {
    return { available: false, bias: 'NEUTRAL', indicators: [], reasons: [] };
  }
  const dfii = goldMacro.series.find(s => s.id === 'DFII10' && s.available);
  const dxy = goldMacro.series.find(s => s.id === 'DTWEXBGS' && s.available);
  if (!dfii && !dxy) {
    return { available: false, bias: 'NEUTRAL', indicators: [], reasons: [] };
  }

  const indicators = [dfii, dxy].filter(Boolean).map(s => ({
    id: s.id,
    label: s.label,
    latest: s.latest,
    change5: s.change5,
    date: s.date
  }));

  let score = 0;
  const reasons = [];
  if (['XAU', 'XAG'].includes(base)) {
    if (dfii && Number.isFinite(dfii.change5)) {
      if (dfii.change5 < 0) { score += 1; reasons.push(`Taux réels US 10Y en baisse (${dfii.change5})`); }
      else if (dfii.change5 > 0) { score -= 1; reasons.push(`Taux réels US 10Y en hausse (+${dfii.change5})`); }
    }
    if (dxy && Number.isFinite(dxy.change5)) {
      if (dxy.change5 < 0) { score += 1; reasons.push(`Dollar US en repli (${dxy.change5})`); }
      else if (dxy.change5 > 0) { score -= 1; reasons.push(`Dollar US en hausse (+${dxy.change5})`); }
    }
  } else if (quote === 'USD' && dxy && Number.isFinite(dxy.change5)) {
    if (dxy.change5 < 0) { score += 1; reasons.push(`Dollar US en repli (${dxy.change5})`); }
    else if (dxy.change5 > 0) { score -= 1; reasons.push(`Dollar US en hausse (+${dxy.change5})`); }
  }

  const bias = score > 0 ? 'BULLISH' : score < 0 ? 'BEARISH' : 'NEUTRAL';
  return { available: true, bias, score, indicators, reasons };
}

function alignmentFor(bias, direction) {
  const d = String(direction || '').toUpperCase();
  if (!['BUY', 'SELL', 'ACHAT', 'VENTE', 'HAUSSIER', 'BAISSIER'].includes(d)) return 'NEUTRAL';
  const dirBull = d === 'BUY' || d === 'ACHAT' || d === 'HAUSSIER';
  if (bias === 'BULLISH') return dirBull ? 'ALIGNED' : 'COUNTER';
  if (bias === 'BEARISH') return dirBull ? 'COUNTER' : 'ALIGNED';
  return 'NEUTRAL';
}

function evaluateFundamentalContext({
  symbol = 'frxXAUUSD',
  parArticle = {},
  macroPolicy = null,
  goldMacro = null,
  direction = null
} = {}) {
  const news = summarizeNewsImpacts(parArticle, symbol);
  const fred = summarizeFredMacro(goldMacro, symbol);
  const macroBlocked = Boolean(macroPolicy?.blocked);
  const nextEvent = Array.isArray(macroPolicy?.upcomingEvents) ? (macroPolicy.upcomingEvents[0] || null) : null;

  let bias = news.bias;
  if (bias === 'NEUTRAL' && fred.available && fred.bias !== 'NEUTRAL') {
    bias = fred.bias;
  } else if (
    (news.bias === 'BULLISH' && fred.bias === 'BEARISH') ||
    (news.bias === 'BEARISH' && fred.bias === 'BULLISH')
  ) {
    bias = 'MIXED';
  }

  const reasons = [
    ...(macroBlocked && macroPolicy?.reason ? [macroPolicy.reason] : []),
    ...news.reasons,
    ...fred.reasons
  ].slice(0, 6);

  return {
    symbol,
    pair: news.pair,
    bias,
    alignment: alignmentFor(bias, direction),
    macroBlocked,
    macroReason: macroPolicy?.reason || null,
    nextEvent: nextEvent ? {
      title: nextEvent.title,
      impact: nextEvent.impact || null,
      kinshasaTime: nextEvent.kinshasaTime || null,
      minutesUntil: nextEvent.minutesUntil ?? null
    } : null,
    newsCount: news.matchedArticles,
    newsBias: news.bias,
    fredAvailable: fred.available,
    fredBias: fred.bias,
    fredIndicators: fred.indicators,
    reasons,
    indicativeOnly: true,
    ordersEnabled: false
  };
}

module.exports = {
  pairParts,
  summarizeNewsImpacts,
  summarizeFredMacro,
  alignmentFor,
  evaluateFundamentalContext
};
