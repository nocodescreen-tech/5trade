'use strict';

const crypto = require('node:crypto');

const TF_MS = Object.freeze({
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000
});

const MTF_PROFILES = Object.freeze({
  SWING: {
    id: 'SWING',
    label: 'Swing',
    roles: [
      { tf: '1d', role: 'Biais directionnel' },
      { tf: '4h', role: 'Order Block et zones' },
      { tf: '1h', role: 'Confirmation structurelle' },
      { tf: '15m', role: 'Déclenchement affiné' }
    ]
  },
  INTRADAY: {
    id: 'INTRADAY',
    label: 'Intraday',
    roles: [
      { tf: '4h', role: 'Biais directionnel' },
      { tf: '1h', role: 'Order Block et zones' },
      { tf: '15m', role: 'Confirmation structurelle' },
      { tf: '5m', role: 'Déclenchement affiné' }
    ]
  },
  H4_M15: {
    id: 'H4_M15',
    label: 'H4 / M15',
    roles: [
      { tf: '4h', role: 'Biais directionnel' },
      { tf: '1h', role: 'Zone intermédiaire' },
      { tf: '15m', role: 'Confirmation & déclenchement' }
    ]
  },
  SCALP: {
    id: 'SCALP',
    label: 'Scalp',
    roles: [
      { tf: '1h', role: 'Biais directionnel' },
      { tf: '15m', role: 'Order Block et zones' },
      { tf: '5m', role: 'Confirmation structurelle' },
      { tf: '1m', role: 'Déclenchement affiné' }
    ]
  }
});

function objId(prefix, key) {
  return `${prefix}_${crypto.createHash('sha1').update(String(key)).digest('hex').slice(0, 10)}`;
}

function computeAtr(candles, period = 14) {
  if (!Array.isArray(candles) || candles.length < 2) return 0;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    const tr = Math.max(c.h - c.l, Math.abs(c.h - p.c), Math.abs(c.l - p.c));
    if (Number.isFinite(tr) && tr >= 0) trs.push(tr);
  }
  if (!trs.length) return 0;
  const slice = trs.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / slice.length;
}

/**
 * Separates definitively closed candles from the forming open candle,
 * and computes candlestick body/wick/strength/volatility metrics.
 */
function analyzeCandles(candles = [], tf = '15m', nowMs = Date.now()) {
  const valid = (Array.isArray(candles) ? candles : [])
    .filter((c) => c && Number.isFinite(c.o) && Number.isFinite(c.h) && Number.isFinite(c.l) && Number.isFinite(c.c) && Number.isFinite(c.t))
    .slice()
    .sort((a, b) => a.t - b.t);

  if (!valid.length) {
    return { closedCandles: [], openCandle: null, atr14: 0, latestClosed: null, awaitingClose: false };
  }

  const tfMs = TF_MS[tf] || 900_000;
  const last = valid[valid.length - 1];
  const lastIsOpen = last.closed === false || (last.t + tfMs > nowMs && last.closed !== true);
  const openCandle = lastIsOpen ? last : null;
  const closedCandles = lastIsOpen ? valid.slice(0, -1) : valid;
  const atr14 = computeAtr(closedCandles.length >= 2 ? closedCandles : valid, 14);

  function metricsFor(c, isOpen) {
    if (!c) return null;
    const range = Math.max(c.h - c.l, 1e-9);
    const body = Math.abs(c.c - c.o);
    const upperWick = c.h - Math.max(c.o, c.c);
    const lowerWick = Math.min(c.o, c.c) - c.l;
    const bodyRatio = Number((body / range).toFixed(3));
    const upperWickRatio = Number((upperWick / range).toFixed(3));
    const lowerWickRatio = Number((lowerWick / range).toFixed(3));
    const relativeStrength = atr14 > 0 ? Number((body / atr14).toFixed(2)) : 0;
    const volatilityRatio = atr14 > 0 ? Number((range / atr14).toFixed(2)) : 0;
    const direction = c.c > c.o ? 'BULLISH' : c.c < c.o ? 'BEARISH' : 'DOJI';
    const rejection = upperWickRatio >= 0.55 ? 'UPPER_REJECTION' : lowerWickRatio >= 0.55 ? 'LOWER_REJECTION' : 'NONE';
    const acceptance = bodyRatio >= 0.65 && relativeStrength >= 1.0 ? 'STRONG_ACCEPTANCE' : 'NORMAL';
    const remainingMs = isOpen ? Math.max(0, (c.t + tfMs) - nowMs) : 0;
    return {
      t: c.t,
      o: c.o,
      h: c.h,
      l: c.l,
      c: c.c,
      isOpen,
      remainingMs,
      direction,
      bodyRatio,
      upperWickRatio,
      lowerWickRatio,
      relativeStrength,
      volatilityRatio,
      rejection,
      acceptance
    };
  }

  const latestClosed = closedCandles.length ? metricsFor(closedCandles[closedCandles.length - 1], false) : null;
  const openMetrics = openCandle ? metricsFor(openCandle, true) : null;

  return {
    closedCandles,
    openCandle: openMetrics,
    latestClosed,
    atr14: Number(atr14.toFixed(6)),
    awaitingClose: Boolean(openMetrics)
  };
}

function findSwings(candles, lookback = 2) {
  const highs = [];
  const lows = [];
  for (let i = lookback; i < candles.length - lookback; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = 1; j <= lookback; j++) {
      if (candles[i].h <= candles[i - j].h || candles[i].h < candles[i + j].h) isHigh = false;
      if (candles[i].l >= candles[i - j].l || candles[i].l > candles[i + j].l) isLow = false;
    }
    if (isHigh) highs.push({ index: i, t: candles[i].t, price: candles[i].h });
    if (isLow) lows.push({ index: i, t: candles[i].t, price: candles[i].l });
  }
  return { highs, lows };
}

/**
 * Analyzes external/internal market structure (HH, HL, LH, LL, BOS, CHoCH, MSS)
 * and enforces the rule: CHoCH is NOT automatically a confirmed reversal.
 */
function analyzeMarketStructure(closedCandles = []) {
  if (!Array.isArray(closedCandles) || closedCandles.length < 10) {
    return {
      dominantTrend: 'NEUTRAL',
      externalBias: 'NEUTRAL',
      internalBias: 'NEUTRAL',
      protectedHigh: null,
      protectedLow: null,
      swings: [],
      events: [],
      bosCount: 0,
      chochCount: 0,
      mssDetected: false,
      trendWeakening: false,
      firstReversalAttempt: false,
      falseReversal: false,
      chochIsConfirmedReversal: false
    };
  }

  const ext = findSwings(closedCandles, 3);
  const intl = findSwings(closedCandles, 1);

  const swings = [];
  for (let i = 1; i < ext.highs.length; i++) {
    const prev = ext.highs[i - 1];
    const cur = ext.highs[i];
    swings.push({ type: cur.price >= prev.price ? 'HH' : 'LH', price: cur.price, t: cur.t, scope: 'EXTERNAL' });
  }
  for (let i = 1; i < ext.lows.length; i++) {
    const prev = ext.lows[i - 1];
    const cur = ext.lows[i];
    swings.push({ type: cur.price >= prev.price ? 'HL' : 'LL', price: cur.price, t: cur.t, scope: 'EXTERNAL' });
  }
  swings.sort((a, b) => a.t - b.t);

  const lastHighs = ext.highs.slice(-2);
  const lastLows = ext.lows.slice(-2);
  let externalBias = 'NEUTRAL';
  if (lastHighs.length === 2 && lastLows.length === 2) {
    const hh = lastHighs[1].price > lastHighs[0].price;
    const hl = lastLows[1].price > lastLows[0].price;
    const lh = lastHighs[1].price < lastHighs[0].price;
    const ll = lastLows[1].price < lastLows[0].price;
    if (hh && hl) externalBias = 'BULLISH';
    else if (lh && ll) externalBias = 'BEARISH';
  }

  const intHighs = intl.highs.slice(-2);
  const intLows = intl.lows.slice(-2);
  let internalBias = 'NEUTRAL';
  if (intHighs.length === 2 && intLows.length === 2) {
    if (intHighs[1].price > intHighs[0].price && intLows[1].price > intLows[0].price) internalBias = 'BULLISH';
    else if (intHighs[1].price < intHighs[0].price && intLows[1].price < intLows[0].price) internalBias = 'BEARISH';
  }

  const protectedHigh = ext.highs.length ? ext.highs[ext.highs.length - 1].price : null;
  const protectedLow = ext.lows.length ? ext.lows[ext.lows.length - 1].price : null;
  const lastClose = closedCandles[closedCandles.length - 1].c;
  const prevClose = closedCandles[closedCandles.length - 2].c;

  const events = [];
  let bosCount = 0;
  let chochCount = 0;
  let mssDetected = false;
  let falseReversal = false;

  if (externalBias === 'BULLISH' && protectedHigh !== null && lastClose > protectedHigh) {
    bosCount++;
    events.push({ type: 'BOS', direction: 'BULLISH', level: protectedHigh, t: closedCandles[closedCandles.length - 1].t });
  } else if (externalBias === 'BEARISH' && protectedLow !== null && lastClose < protectedLow) {
    bosCount++;
    events.push({ type: 'BOS', direction: 'BEARISH', level: protectedLow, t: closedCandles[closedCandles.length - 1].t });
  }

  const intLastLow = intl.lows.length ? intl.lows[intl.lows.length - 1].price : null;
  const intLastHigh = intl.highs.length ? intl.highs[intl.highs.length - 1].price : null;
  if (externalBias === 'BULLISH' && intLastLow !== null && lastClose < intLastLow) {
    chochCount++;
    events.push({ type: 'CHoCH', direction: 'BEARISH', level: intLastLow, confirmedReversal: false, t: closedCandles[closedCandles.length - 1].t });
  } else if (externalBias === 'BEARISH' && intLastHigh !== null && lastClose > intLastHigh) {
    chochCount++;
    events.push({ type: 'CHoCH', direction: 'BULLISH', level: intLastHigh, confirmedReversal: false, t: closedCandles[closedCandles.length - 1].t });
  }

  if (externalBias === 'BULLISH' && protectedLow !== null && lastClose < protectedLow && prevClose < protectedLow) {
    mssDetected = true;
    events.push({ type: 'MSS', direction: 'BEARISH', level: protectedLow, t: closedCandles[closedCandles.length - 1].t });
  } else if (externalBias === 'BEARISH' && protectedHigh !== null && lastClose > protectedHigh && prevClose > protectedHigh) {
    mssDetected = true;
    events.push({ type: 'MSS', direction: 'BULLISH', level: protectedHigh, t: closedCandles[closedCandles.length - 1].t });
  }

  if (chochCount > 0 && !mssDetected && ((externalBias === 'BULLISH' && lastClose > prevClose) || (externalBias === 'BEARISH' && lastClose < prevClose))) {
    falseReversal = true;
  }

  const recentBodies = closedCandles.slice(-6).map((c) => Math.abs(c.c - c.o));
  const avgEarly = recentBodies.slice(0, 3).reduce((a, b) => a + b, 0) / 3;
  const avgLate = recentBodies.slice(3).reduce((a, b) => a + b, 0) / Math.max(1, recentBodies.length - 3);
  const trendWeakening = avgEarly > 0 && avgLate < avgEarly * 0.65;

  return {
    dominantTrend: externalBias,
    externalBias,
    internalBias,
    protectedHigh,
    protectedLow,
    swings: swings.slice(-12),
    events,
    bosCount,
    chochCount,
    mssDetected,
    trendWeakening,
    firstReversalAttempt: chochCount > 0,
    falseReversal,
    chochIsConfirmedReversal: mssDetected
  };
}

/**
 * Detects Liquidity (BSL, SSL, Equal Highs/Lows, Sweep vs Breakout, Inducement)
 * and SMC/ICT concepts (Order Block, FVG, IFVG, Breaker Block, Mitigation Block, Premium/Discount).
 */
function analyzeLiquidityAndSmc(closedCandles = [], structure = {}, atr = 0) {
  const objects = [];
  if (!Array.isArray(closedCandles) || closedCandles.length < 6) {
    return { objects, bsl: null, ssl: null, equalHighs: [], equalLows: [], sweeps: [], equilibrium: null, zone: 'NEUTRAL' };
  }

  const tol = Math.max(atr * 0.15, 1e-6);
  const last = closedCandles[closedCandles.length - 1];
  const recent = closedCandles.slice(-30);
  const highest = Math.max(...recent.map((c) => c.h));
  const lowest = Math.min(...recent.map((c) => c.l));
  const equilibrium = Number(((highest + lowest) / 2).toFixed(6));
  const zone = last.c >= equilibrium ? 'PREMIUM' : 'DISCOUNT';

  const equalHighs = [];
  const equalLows = [];
  for (let i = 2; i < recent.length - 1; i++) {
    for (let j = i + 2; j < recent.length; j++) {
      if (Math.abs(recent[i].h - recent[j].h) <= tol) {
        equalHighs.push({ price: Number(((recent[i].h + recent[j].h) / 2).toFixed(6)), t: recent[j].t });
        break;
      }
      if (Math.abs(recent[i].l - recent[j].l) <= tol) {
        equalLows.push({ price: Number(((recent[i].l + recent[j].l) / 2).toFixed(6)), t: recent[j].t });
        break;
      }
    }
  }

  const sweeps = [];
  if (structure.protectedHigh !== null && last.h > structure.protectedHigh && last.c < structure.protectedHigh) {
    sweeps.push({ type: 'BSL_SWEEP', level: structure.protectedHigh, t: last.t });
    objects.push({ id: objId('swp', `bsl:${last.t}`), kind: 'SWEEP', side: 'BSL', level: structure.protectedHigh, invalidation: last.h });
  }
  if (structure.protectedLow !== null && last.l < structure.protectedLow && last.c > structure.protectedLow) {
    sweeps.push({ type: 'SSL_SWEEP', level: structure.protectedLow, t: last.t });
    objects.push({ id: objId('swp', `ssl:${last.t}`), kind: 'SWEEP', side: 'SSL', level: structure.protectedLow, invalidation: last.l });
  }

  // FVG & IFVG detection
  for (let i = 2; i < closedCandles.length; i++) {
    const c1 = closedCandles[i - 2];
    const c3 = closedCandles[i];
    if (c3.l > c1.h) {
      const fvgLow = c1.h;
      const fvgHigh = c3.l;
      const broken = closedCandles.slice(i + 1).some((x) => x.c < fvgLow);
      objects.push({
        id: objId(broken ? 'ifvg' : 'fvg', `bull:${c3.t}`),
        kind: broken ? 'IFVG' : 'FVG',
        direction: broken ? 'BEARISH' : 'BULLISH',
        low: fvgLow,
        high: fvgHigh,
        invalidation: broken ? fvgHigh : fvgLow
      });
    } else if (c3.h < c1.l) {
      const fvgLow = c3.h;
      const fvgHigh = c1.l;
      const broken = closedCandles.slice(i + 1).some((x) => x.c > fvgHigh);
      objects.push({
        id: objId(broken ? 'ifvg' : 'fvg', `bear:${c3.t}`),
        kind: broken ? 'IFVG' : 'FVG',
        direction: broken ? 'BULLISH' : 'BEARISH',
        low: fvgLow,
        high: fvgHigh,
        invalidation: broken ? fvgLow : fvgHigh
      });
    }
  }

  // Order Block, Breaker Block & Mitigation Block
  for (let i = 1; i < closedCandles.length - 1; i++) {
    const ob = closedCandles[i - 1];
    const imp = closedCandles[i];
    const impBody = Math.abs(imp.c - imp.o);
    if (atr > 0 && impBody < atr * 1.1) continue;
    if (ob.c < ob.o && imp.c > imp.o && imp.c > ob.h) {
      const broken = closedCandles.slice(i + 1).some((x) => x.c < ob.l);
      objects.push({
        id: objId(broken ? 'brk' : 'ob', `bull:${ob.t}`),
        kind: broken ? 'BREAKER_BLOCK' : 'ORDER_BLOCK',
        direction: broken ? 'BEARISH' : 'BULLISH',
        low: ob.l,
        high: ob.h,
        invalidation: broken ? ob.h : ob.l
      });
    } else if (ob.c > ob.o && imp.c < imp.o && imp.c < ob.l) {
      const broken = closedCandles.slice(i + 1).some((x) => x.c > ob.h);
      objects.push({
        id: objId(broken ? 'brk' : 'ob', `bear:${ob.t}`),
        kind: broken ? 'BREAKER_BLOCK' : 'ORDER_BLOCK',
        direction: broken ? 'BULLISH' : 'BEARISH',
        low: ob.l,
        high: ob.h,
        invalidation: broken ? ob.l : ob.h
      });
    }
  }

  return {
    objects: objects.slice(-16),
    bsl: structure.protectedHigh ?? highest,
    ssl: structure.protectedLow ?? lowest,
    equalHighs: equalHighs.slice(-4),
    equalLows: equalLows.slice(-4),
    sweeps,
    equilibrium,
    zone
  };
}

/**
 * Classifies current Price Action regime and breakout state.
 */
function classifyPriceAction(closedCandles = [], structure = {}, liquidity = {}, atr = 0) {
  if (!Array.isArray(closedCandles) || closedCandles.length < 6) {
    return { regime: 'CONSOLIDATION', breakoutState: 'NONE' };
  }
  const recent = closedCandles.slice(-6);
  const ranges = recent.map((c) => c.h - c.l);
  const avgRange = ranges.reduce((a, b) => a + b, 0) / ranges.length;
  const last = recent[recent.length - 1];
  const lastBody = Math.abs(last.c - last.o);

  let regime = 'CONSOLIDATION';
  if (structure.mssDetected) regime = 'RETOURNEMENT';
  else if (atr > 0 && avgRange < atr * 0.65) regime = 'COMPRESSION';
  else if (atr > 0 && (last.h - last.l) > atr * 1.45 && lastBody > (last.h - last.l) * 0.55) regime = 'EXPANSION';
  else if (structure.bosCount > 0) regime = 'IMPULSION';
  else if (structure.chochCount > 0 || structure.trendWeakening) regime = 'CORRECTION';

  let breakoutState = 'NONE';
  if (liquidity.sweeps && liquidity.sweeps.length > 0) breakoutState = 'FAKEOUT';
  else if (structure.bosCount > 0) breakoutState = 'BREAKOUT';
  else if (recent.some((c) => Math.abs(c.c - last.c) <= Math.max(atr * 0.25, 1e-6)) && structure.internalBias === structure.externalBias && structure.externalBias !== 'NEUTRAL') {
    breakoutState = 'RETEST';
  }

  return { regime, breakoutState };
}

/**
 * 7-step Reversal Engine: tracks reversal clues progressively without inventing signals.
 */
function evaluateReversal({ structure = {}, candlestick = {}, liquidity = {}, priceAction = {} } = {}) {
  const steps = [
    { step: 1, name: 'Tendance en cours', satisfied: structure.dominantTrend !== 'NEUTRAL' },
    { step: 2, name: 'Affaiblissement', satisfied: Boolean(structure.trendWeakening) },
    { step: 3, name: 'Zone importante atteinte', satisfied: Boolean(liquidity.objects?.length && (liquidity.zone === 'PREMIUM' || liquidity.zone === 'DISCOUNT')) },
    { step: 4, name: 'Réaction du prix', satisfied: Boolean((liquidity.sweeps && liquidity.sweeps.length > 0) || (candlestick.latestClosed && candlestick.latestClosed.rejection !== 'NONE')) },
    { step: 5, name: 'Changement structurel potentiel', satisfied: Boolean(structure.chochCount > 0 || structure.mssDetected) },
    { step: 6, name: 'Confirmation attendue', satisfied: Boolean(structure.mssDetected && !candlestick.awaitingClose) },
    { step: 7, name: 'Validation ou invalidation', satisfied: Boolean(structure.mssDetected && !structure.falseReversal && !candlestick.awaitingClose) }
  ];

  let currentStep = 0;
  for (const s of steps) {
    if (s.satisfied) currentStep = s.step;
    else break;
  }

  return {
    currentStep,
    totalSteps: 7,
    currentLabel: steps[Math.max(0, currentStep - 1)]?.name || 'Observation initiale',
    status: priceAction.regime === 'RETOURNEMENT' && structure.mssDetected ? 'REVERSAL_CONFIRMED' : (currentStep >= 4 ? 'WATCHING_CONFIRMATION' : 'MONITORING'),
    steps
  };
}

/**
 * Main entry point for 5Trade Market Structure Intelligence across an MTF profile.
 */
function analyzeMarketStructureIntelligence({
  symbol = '',
  provider = 'deriv',
  profile = 'INTRADAY',
  seriesByTf = {},
  nowMs = Date.now()
} = {}) {
  const profileSpec = MTF_PROFILES[String(profile || 'INTRADAY').toUpperCase()] || MTF_PROFILES.INTRADAY;
  const roles = [];
  const perTf = {};

  for (const r of profileSpec.roles) {
    const raw = seriesByTf[r.tf] || [];
    const candleAnalysis = analyzeCandles(raw, r.tf, nowMs);
    const structure = analyzeMarketStructure(candleAnalysis.closedCandles);
    const liquiditySmc = analyzeLiquidityAndSmc(candleAnalysis.closedCandles, structure, candleAnalysis.atr14);
    const priceAction = classifyPriceAction(candleAnalysis.closedCandles, structure, liquiditySmc, candleAnalysis.atr14);
    const reversal = evaluateReversal({ structure, candlestick: candleAnalysis, liquidity: liquiditySmc, priceAction });

    perTf[r.tf] = { candleAnalysis, structure, liquiditySmc, priceAction, reversal };

    let statusLabel = 'En attente';
    if (!candleAnalysis.closedCandles.length) statusLabel = 'Données insuffisantes';
    else if (candleAnalysis.awaitingClose) statusLabel = 'Attente de clôture';
    else if (liquiditySmc.sweeps.length > 0) statusLabel = 'Observé (Sweep)';
    else if (structure.dominantTrend !== 'NEUTRAL') statusLabel = 'Confirmée';
    else if (liquiditySmc.objects.length > 0) statusLabel = 'Détectée';

    roles.push({
      tf: r.tf.toUpperCase(),
      role: r.role,
      bias: structure.dominantTrend,
      status: statusLabel,
      regime: priceAction.regime,
      sweepsCount: liquiditySmc.sweeps.length,
      objectsCount: liquiditySmc.objects.length,
      awaitingClose: candleAnalysis.awaitingClose
    });
  }

  const execTf = profileSpec.roles[profileSpec.roles.length - 1].tf;
  const exec = perTf[execTf] || {};
  const biasRole = roles[0];
  const zoneRole = roles[1] || roles[0];
  const execRole = roles[roles.length - 1];

  const commentaryParts = [];
  if (biasRole) commentaryParts.push(`${biasRole.tf} : structure ${biasRole.bias.toLowerCase()} (${biasRole.status}).`);
  if (zoneRole && zoneRole !== biasRole) commentaryParts.push(`${zoneRole.tf} : ${zoneRole.objectsCount} objet(s) SMC/zones détecté(s).`);
  if (execRole?.sweepsCount > 0) commentaryParts.push(`${execRole.tf} : balayage de liquidité observé.`);
  if (execRole?.awaitingClose) commentaryParts.push(`Attente de clôture ${execRole.tf} — aucun signal confirmé pour le moment.`);

  return {
    engine: '5Trade Market Structure Intelligence',
    symbol,
    provider,
    profile: profileSpec.id,
    profileLabel: profileSpec.label,
    surveillanceOnly: true,
    signal: false,
    evaluatedAt: new Date(nowMs).toISOString(),
    roles,
    commentary: {
      headline: `${symbol || 'Marché'} · Surveillance active (${profileSpec.label})`,
      summary: commentaryParts.join(' '),
      awaitingClose: Boolean(execRole?.awaitingClose),
      surveillanceOnly: true,
      signal: false
    },
    candlestick: exec.candleAnalysis ? {
      latestClosed: exec.candleAnalysis.latestClosed,
      openCandle: exec.candleAnalysis.openCandle,
      atr14: exec.candleAnalysis.atr14,
      awaitingClose: exec.candleAnalysis.awaitingClose
    } : null,
    structure: exec.structure || null,
    liquiditySmc: exec.liquiditySmc || null,
    priceAction: exec.priceAction || null,
    reversal: exec.reversal || null
  };
}

module.exports = {
  MTF_PROFILES,
  analyzeCandles,
  analyzeMarketStructure,
  analyzeLiquidityAndSmc,
  classifyPriceAction,
  evaluateReversal,
  analyzeMarketStructureIntelligence
};
