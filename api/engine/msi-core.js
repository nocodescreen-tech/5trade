'use strict';
// Partie 1/2 du module Market Structure Intelligence — voir market-structure-intelligence.js (point d'entrée).

const crypto = require('node:crypto');

const { PRESET_PROFILES } = require('./strategy-timeframe-profile');

const TF_MS = Object.freeze({
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '2h': 7_200_000,
  '4h': 14_400_000,
  '8h': 28_800_000,
  '1d': 86_400_000,
  '1w': 604_800_000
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
  const tfMs = Object.hasOwn(TF_MS, tf) ? TF_MS[tf] : null;
  const empty = { closedCandles: [], openCandle: null, atr14: 0, latestClosed: null, awaitingClose: false };
  if (!tfMs || !Number.isFinite(nowMs) || !Array.isArray(candles)) return empty;
  // Fail closed on ambiguous timestamps, incomplete/contradictory OHLC or a
  // provider that marks a candle closed before its actual interval ends.
  const valid = candles.filter((c) => c && Number.isSafeInteger(c.t) && c.t >= 0 && c.t <= nowMs &&
    [c.o, c.h, c.l, c.c].every(x => Number.isFinite(x) && x > 0) &&
    c.l <= Math.min(c.o, c.c) && c.h >= Math.max(c.o, c.c));
  if (valid.length !== candles.length || valid.some((c, i) => i > 0 && c.t <= valid[i - 1].t)) return empty;
  const closedCandles = valid.filter(c => c.closed === true && c.t + tfMs <= nowMs);
  const openCandidates = valid.filter(c => c.closed === false && c.t + tfMs > nowMs);
  if (!closedCandles.length && !openCandidates.length) return empty;
  const openCandle = openCandidates.length ? openCandidates[openCandidates.length - 1] : null;
  // Forming bars can be displayed, never used to calculate confirmed ATR.
  const atr14 = computeAtr(closedCandles, 14);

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
  const patterns = detectCandlestickPatterns(closedCandles);

  return {
    closedCandles,
    openCandle: openMetrics,
    latestClosed,
    patterns,
    atr14: Number(atr14.toFixed(6)),
    awaitingClose: Boolean(openMetrics)
  };
}

function detectCandlestickPatterns(closedCandles = []) {
  if (!Array.isArray(closedCandles) || !closedCandles.length) return [];
  const out = [];
  const c = closedCandles[closedCandles.length - 1];
  const range = Math.max(c.h - c.l, 1e-9);
  const body = Math.abs(c.c - c.o);
  const upperWick = c.h - Math.max(c.o, c.c);
  const lowerWick = Math.min(c.o, c.c) - c.l;

  if (body / range <= 0.12) out.push({ name: 'DOJI', direction: 'NEUTRAL', t: c.t });
  if (lowerWick >= body * 2.2 && upperWick <= body * 0.6 && body / range >= 0.1) {
    out.push({ name: c.c >= c.o ? 'MARTEAU' : 'PIN_BAR_HAUSSIER', direction: 'BULLISH', t: c.t });
  }
  if (upperWick >= body * 2.2 && lowerWick <= body * 0.6 && body / range >= 0.1) {
    out.push({ name: c.c >= c.o ? 'MARTEAU_INVERSE' : 'PIN_BAR_BAISSIER', direction: c.c >= c.o ? 'BULLISH' : 'BEARISH', t: c.t });
  }

  if (closedCandles.length >= 2) {
    const p = closedCandles[closedCandles.length - 2];
    if (c.h <= p.h && c.l >= p.l) {
      out.push({ name: 'INSIDE_BAR', direction: 'NEUTRAL', t: c.t });
    } else if (c.h > p.h && c.l < p.l) {
      out.push({ name: 'OUTSIDE_BAR', direction: c.c >= c.o ? 'BULLISH' : 'BEARISH', t: c.t });
    }
    if (p.c < p.o && c.c > c.o && c.o <= p.c && c.c >= p.o && body > Math.abs(p.c - p.o)) {
      out.push({ name: 'ENGLOUTISSEMENT_HAUSSIER', direction: 'BULLISH', t: c.t });
    } else if (p.c > p.o && c.c < c.o && c.o >= p.c && c.c <= p.o && body > Math.abs(p.c - p.o)) {
      out.push({ name: 'ENGLOUTISSEMENT_BAISSIER', direction: 'BEARISH', t: c.t });
    }
  }

  if (closedCandles.length >= 3) {
    const a = closedCandles[closedCandles.length - 3];
    const b = closedCandles[closedCandles.length - 2];
    const aBody = Math.abs(a.c - a.o);
    const bBody = Math.abs(b.c - b.o);
    const bRange = Math.max(b.h - b.l, 1e-9);
    if (a.c < a.o && aBody > bBody * 1.5 && bBody / bRange <= 0.35 && c.c > c.o && c.c > (a.o + a.c) / 2) {
      out.push({ name: 'ETOILE_DU_MATIN', direction: 'BULLISH', t: c.t });
    } else if (a.c > a.o && aBody > bBody * 1.5 && bBody / bRange <= 0.35 && c.c < c.o && c.c < (a.o + a.c) / 2) {
      out.push({ name: 'ETOILE_DU_SOIR', direction: 'BEARISH', t: c.t });
    }
  }
  return out;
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
  const lastCandle = closedCandles[closedCandles.length - 1];
  const lastClose = lastCandle.c;
  const prevClose = closedCandles[closedCandles.length - 2].c;

  const events = [];
  const seenKeys = new Set();
  const pushEvent = (ev) => {
    const key = `${ev.type}:${ev.direction}:${ev.level}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    events.push(ev);
  };
  let bosCount = 0;
  let chochCount = 0;
  let mssDetected = false;
  let falseReversal = false;

  if (externalBias === 'BULLISH' && protectedHigh !== null && (lastClose > protectedHigh || lastCandle.h > protectedHigh)) {
    const breakType = lastClose > protectedHigh ? 'CLOSE' : 'WICK';
    if (breakType === 'CLOSE') bosCount++;
    pushEvent({ type: 'BOS', direction: 'BULLISH', level: protectedHigh, breakType, t: lastCandle.t });
  } else if (externalBias === 'BEARISH' && protectedLow !== null && (lastClose < protectedLow || lastCandle.l < protectedLow)) {
    const breakType = lastClose < protectedLow ? 'CLOSE' : 'WICK';
    if (breakType === 'CLOSE') bosCount++;
    pushEvent({ type: 'BOS', direction: 'BEARISH', level: protectedLow, breakType, t: lastCandle.t });
  }

  const intLastLow = intl.lows.length ? intl.lows[intl.lows.length - 1].price : null;
  const intLastHigh = intl.highs.length ? intl.highs[intl.highs.length - 1].price : null;
  if (externalBias === 'BULLISH' && intLastLow !== null && lastClose < intLastLow) {
    chochCount++;
    pushEvent({ type: 'CHoCH', direction: 'BEARISH', level: intLastLow, breakType: 'CLOSE', confirmedReversal: false, t: lastCandle.t });
  } else if (externalBias === 'BEARISH' && intLastHigh !== null && lastClose > intLastHigh) {
    chochCount++;
    pushEvent({ type: 'CHoCH', direction: 'BULLISH', level: intLastHigh, breakType: 'CLOSE', confirmedReversal: false, t: lastCandle.t });
  }

  if (externalBias === 'BULLISH' && protectedLow !== null && lastClose < protectedLow && prevClose < protectedLow) {
    mssDetected = true;
    pushEvent({ type: 'MSS', direction: 'BEARISH', level: protectedLow, breakType: 'CLOSE', t: lastCandle.t });
  } else if (externalBias === 'BEARISH' && protectedHigh !== null && lastClose > protectedHigh && prevClose > protectedHigh) {
    mssDetected = true;
    pushEvent({ type: 'MSS', direction: 'BULLISH', level: protectedHigh, breakType: 'CLOSE', t: lastCandle.t });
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
    // Deux recherches indépendantes, haut et bas : l'ancien `break` partagé
    // arrêtait la boucle au PREMIER côté trouvé, si bien qu'un amas EQH pouvait
    // être masqué par un EQL détecté avant lui (et réciproquement) — la
    // liquidité affichée était incomplète sans jamais le dire.
    for (let j = i + 2; j < recent.length; j++) {
      if (Math.abs(recent[i].h - recent[j].h) <= tol) {
        equalHighs.push({ price: Number(((recent[i].h + recent[j].h) / 2).toFixed(6)), t: recent[j].t });
        break;
      }
    }
    for (let j = i + 2; j < recent.length; j++) {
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

  // FVG & IFVG detection with explicit fill tracking (FRESH / PARTIAL_FILL / FILLED)
  for (let i = 2; i < closedCandles.length; i++) {
    const c1 = closedCandles[i - 2];
    const c3 = closedCandles[i];
    const after = closedCandles.slice(i + 1);
    if (c3.l > c1.h) {
      const fvgLow = c1.h;
      const fvgHigh = c3.l;
      const gap = Math.max(fvgHigh - fvgLow, 1e-9);
      const minAfterLow = after.length ? Math.min(...after.map((x) => x.l)) : fvgHigh;
      const fillPct = after.length ? Math.max(0, Math.min(100, Math.round(((fvgHigh - minAfterLow) / gap) * 100))) : 0;
      const fillState = fillPct >= 100 ? 'FILLED' : (fillPct > 0 ? 'PARTIAL_FILL' : 'FRESH');
      const broken = after.some((x) => x.c < fvgLow);
      objects.push({
        id: objId(broken ? 'ifvg' : 'fvg', `bull:${c3.t}`),
        kind: broken ? 'IFVG' : 'FVG',
        direction: broken ? 'BEARISH' : 'BULLISH',
        low: fvgLow,
        high: fvgHigh,
        fillState,
        fillPct,
        invalidation: broken ? fvgHigh : fvgLow
      });
    } else if (c3.h < c1.l) {
      const fvgLow = c3.h;
      const fvgHigh = c1.l;
      const gap = Math.max(fvgHigh - fvgLow, 1e-9);
      const maxAfterHigh = after.length ? Math.max(...after.map((x) => x.h)) : fvgLow;
      const fillPct = after.length ? Math.max(0, Math.min(100, Math.round(((maxAfterHigh - fvgLow) / gap) * 100))) : 0;
      const fillState = fillPct >= 100 ? 'FILLED' : (fillPct > 0 ? 'PARTIAL_FILL' : 'FRESH');
      const broken = after.some((x) => x.c > fvgHigh);
      objects.push({
        id: objId(broken ? 'ifvg' : 'fvg', `bear:${c3.t}`),
        kind: broken ? 'IFVG' : 'FVG',
        direction: broken ? 'BULLISH' : 'BEARISH',
        low: fvgLow,
        high: fvgHigh,
        fillState,
        fillPct,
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

  // Mitigation Block: failed swing continuation broken without new extreme
  const swings = Array.isArray(structure.swings) ? structure.swings : [];
  if (swings.length >= 3) {
    const sLast = swings[swings.length - 1];
    const sPrev = swings[swings.length - 2];
    if (sLast.type === 'LH' && last.c < sPrev.price) {
      objects.push({
        id: objId('mit', `bear:${sLast.t}`),
        kind: 'MITIGATION_BLOCK',
        direction: 'BEARISH',
        low: sPrev.price,
        high: sLast.price,
        invalidation: sLast.price
      });
    } else if (sLast.type === 'HL' && last.c > sPrev.price) {
      objects.push({
        id: objId('mit', `bull:${sLast.t}`),
        kind: 'MITIGATION_BLOCK',
        direction: 'BULLISH',
        low: sPrev.price,
        high: sLast.price,
        invalidation: sLast.price
      });
    }
  }

  // Inducement: internal swing sitting in front of an unmitigated OB/FVG
  const intSwings = findSwings(recent, 1);
  if (intSwings.lows.length && objects.some((o) => (o.kind === 'ORDER_BLOCK' || o.kind === 'FVG') && o.direction === 'BULLISH' && o.high < intSwings.lows[intSwings.lows.length - 1].price)) {
    const ind = intSwings.lows[intSwings.lows.length - 1];
    objects.push({ id: objId('ind', `ssl:${ind.t}`), kind: 'INDUCEMENT', side: 'SSL', level: ind.price, invalidation: ind.price });
  }
  if (intSwings.highs.length && objects.some((o) => (o.kind === 'ORDER_BLOCK' || o.kind === 'FVG') && o.direction === 'BEARISH' && o.low > intSwings.highs[intSwings.highs.length - 1].price)) {
    const ind = intSwings.highs[intSwings.highs.length - 1];
    objects.push({ id: objId('ind', `bsl:${ind.t}`), kind: 'INDUCEMENT', side: 'BSL', level: ind.price, invalidation: ind.price });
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

module.exports = {
  TF_MS,
  MTF_PROFILES,
  analyzeCandles,
  detectCandlestickPatterns,
  findSwings,
  analyzeMarketStructure,
  analyzeLiquidityAndSmc
};
