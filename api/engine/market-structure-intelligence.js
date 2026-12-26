'use strict';

const crypto = require('node:crypto');

const { PRESET_PROFILES, createStrategyTimeframeProfile } = require('./strategy-timeframe-profile');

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
        low: sLast.price,
        high: sPrev.price,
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

/**
 * Chart Pattern Engine: detects Double/Triple Top & Bottom, Head & Shoulders,
 * Triangles, Channels, Wedges (Biseaux), Flags/Pennants, and Rectangles.
 * Never marks a pattern confirmed without a breakout close beyond its boundary/neckline.
 */
function analyzeChartPatterns(closedCandles = [], atr = 0) {
  if (!Array.isArray(closedCandles) || closedCandles.length < 12) return [];
  const patterns = [];
  const recent = closedCandles.slice(-45);
  const sw = findSwings(recent, 2);
  const tol = Math.max(atr * 0.35, 1e-6);
  const lastClose = recent[recent.length - 1].c;

  if (sw.highs.length >= 3) {
    const [h1, h2, h3] = sw.highs.slice(-3);
    if (Math.abs(h1.price - h2.price) <= tol && Math.abs(h2.price - h3.price) <= tol) {
      const neckline = Math.min(...recent.slice(h1.index, h3.index + 1).map((c) => c.l));
      patterns.push({ id: objId('pat', `tt:${h3.t}`), kind: 'TRIPLE_SOMMET', direction: 'BEARISH', resistance: Number(((h1.price + h2.price + h3.price) / 3).toFixed(6)), neckline, confirmed: lastClose < neckline, invalidation: Math.max(h1.price, h2.price, h3.price) });
    } else if (h2.price > h1.price + tol && h2.price > h3.price + tol && Math.abs(h1.price - h3.price) <= tol * 1.4) {
      const neckline = Math.min(...recent.slice(h1.index, h3.index + 1).map((c) => c.l));
      patterns.push({ id: objId('pat', `hs:${h3.t}`), kind: 'EPAULE_TETE_EPAULE', direction: 'BEARISH', head: h2.price, neckline, confirmed: lastClose < neckline, invalidation: h2.price });
    }
  }
  if (sw.lows.length >= 3) {
    const [l1, l2, l3] = sw.lows.slice(-3);
    if (Math.abs(l1.price - l2.price) <= tol && Math.abs(l2.price - l3.price) <= tol) {
      const neckline = Math.max(...recent.slice(l1.index, l3.index + 1).map((c) => c.h));
      patterns.push({ id: objId('pat', `tb:${l3.t}`), kind: 'TRIPLE_CREUX', direction: 'BULLISH', support: Number(((l1.price + l2.price + l3.price) / 3).toFixed(6)), neckline, confirmed: lastClose > neckline, invalidation: Math.min(l1.price, l2.price, l3.price) });
    } else if (l2.price < l1.price - tol && l2.price < l3.price - tol && Math.abs(l1.price - l3.price) <= tol * 1.4) {
      const neckline = Math.max(...recent.slice(l1.index, l3.index + 1).map((c) => c.h));
      patterns.push({ id: objId('pat', `ihs:${l3.t}`), kind: 'EPAULE_TETE_EPAULE_INVERSEE', direction: 'BULLISH', head: l2.price, neckline, confirmed: lastClose > neckline, invalidation: l2.price });
    }
  }

  if (sw.highs.length >= 2) {
    const h1 = sw.highs[sw.highs.length - 2];
    const h2 = sw.highs[sw.highs.length - 1];
    if (Math.abs(h1.price - h2.price) <= tol && h2.index - h1.index >= 3) {
      const midLows = recent.slice(h1.index, h2.index + 1).map((c) => c.l);
      const neckline = Math.min(...midLows);
      patterns.push({ id: objId('pat', `dt:${h2.t}`), kind: 'DOUBLE_SOMMET', direction: 'BEARISH', resistance: Number(((h1.price + h2.price) / 2).toFixed(6)), neckline, confirmed: lastClose < neckline, invalidation: Math.max(h1.price, h2.price) });
    }
  }
  if (sw.lows.length >= 2) {
    const l1 = sw.lows[sw.lows.length - 2];
    const l2 = sw.lows[sw.lows.length - 1];
    if (Math.abs(l1.price - l2.price) <= tol && l2.index - l1.index >= 3) {
      const midHighs = recent.slice(l1.index, l2.index + 1).map((c) => c.h);
      const neckline = Math.max(...midHighs);
      patterns.push({ id: objId('pat', `db:${l2.t}`), kind: 'DOUBLE_CREUX', direction: 'BULLISH', support: Number(((l1.price + l2.price) / 2).toFixed(6)), neckline, confirmed: lastClose > neckline, invalidation: Math.min(l1.price, l2.price) });
    }
  }
  if (sw.highs.length >= 2 && sw.lows.length >= 2) {
    const h1 = sw.highs[sw.highs.length - 2].price;
    const h2 = sw.highs[sw.highs.length - 1].price;
    const l1 = sw.lows[sw.lows.length - 2].price;
    const l2 = sw.lows[sw.lows.length - 1].price;
    if (h2 < h1 && l2 > l1) {
      const spanRatio = (h2 - l2) / Math.max(h1 - l1, 1e-9);
      const kind = spanRatio < 0.55 ? 'FANION' : 'TRIANGLE';
      patterns.push({ id: objId('pat', `${kind}:${recent[recent.length - 1].t}`), kind, direction: 'NEUTRAL', upper: h2, lower: l2, confirmed: lastClose > h2 || lastClose < l2, invalidation: l2 });
    } else if (h2 > h1 && l2 > l1 && (l2 - l1) > (h2 - h1) * 1.25) {
      patterns.push({ id: objId('pat', `basc:${recent[recent.length - 1].t}`), kind: 'BISEAU_ASCENDANT', direction: 'BEARISH', upper: h2, lower: l2, confirmed: lastClose < l2, invalidation: h2 });
    } else if (h2 < h1 && l2 < l1 && (h1 - h2) > (l1 - l2) * 1.25) {
      patterns.push({ id: objId('pat', `bdesc:${recent[recent.length - 1].t}`), kind: 'BISEAU_DESCENDANT', direction: 'BULLISH', upper: h2, lower: l2, confirmed: lastClose > h2, invalidation: l2 });
    } else if (Math.abs(h2 - h1) <= tol && Math.abs(l2 - l1) <= tol) {
      patterns.push({ id: objId('pat', `rect:${recent[recent.length - 1].t}`), kind: 'RECTANGLE', direction: 'NEUTRAL', upper: Math.max(h1, h2), lower: Math.min(l1, l2), confirmed: lastClose > Math.max(h1, h2) || lastClose < Math.min(l1, l2), invalidation: Math.min(l1, l2) });
    } else if ((h2 > h1 && l2 > l1) || (h2 < h1 && l2 < l1)) {
      const pole = recent.slice(0, Math.min(8, recent.length));
      const poleMove = Math.abs(pole[pole.length - 1].c - pole[0].o);
      const isFlag = atr > 0 && poleMove > atr * 2.2 && ((h2 < h1 && pole[pole.length - 1].c > pole[0].o) || (h2 > h1 && pole[pole.length - 1].c < pole[0].o));
      const kind = isFlag ? 'DRAPEAU' : 'CANAL';
      patterns.push({ id: objId('pat', `${kind}:${recent[recent.length - 1].t}`), kind, direction: isFlag ? (h2 < h1 ? 'BULLISH' : 'BEARISH') : (h2 > h1 ? 'BULLISH' : 'BEARISH'), upper: h2, lower: l2, confirmed: isFlag ? (h2 < h1 ? lastClose > h2 : lastClose < l2) : false, invalidation: l2 });
    }
  }
  return patterns.slice(-6);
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
  const tol = Math.max(atr * 0.35, 1e-6);
  const bosEvent = Array.isArray(structure.events) ? structure.events.find((e) => e.type === 'BOS') : null;
  if (liquidity.sweeps && liquidity.sweeps.length > 0) {
    breakoutState = 'FAKEOUT';
  } else if (structure.bosCount > 0) {
    breakoutState = 'BREAKOUT';
  } else if (bosEvent && Number.isFinite(bosEvent.level)) {
    const lvl = bosEvent.level;
    const bullishRetest = bosEvent.direction === 'BULLISH' && last.l <= lvl + tol && last.c >= lvl - tol * 0.5;
    const bearishRetest = bosEvent.direction === 'BEARISH' && last.h >= lvl - tol && last.c <= lvl + tol * 0.5;
    if (bullishRetest || bearishRetest) breakoutState = 'RETEST';
  } else if (structure.externalBias === 'BULLISH' && Number.isFinite(structure.protectedHigh) && closedCandles.slice(0, -1).some((c) => c.c > structure.protectedHigh)) {
    if (last.l <= structure.protectedHigh + tol && last.c >= structure.protectedHigh - tol * 0.5) breakoutState = 'RETEST';
  } else if (structure.externalBias === 'BEARISH' && Number.isFinite(structure.protectedLow) && closedCandles.slice(0, -1).some((c) => c.c < structure.protectedLow)) {
    if (last.h >= structure.protectedLow - tol && last.c <= structure.protectedLow + tol * 0.5) breakoutState = 'RETEST';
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

  const allSatisfied = currentStep === 7 && steps.every((s) => s.satisfied);
  return {
    currentStep,
    totalSteps: 7,
    currentLabel: steps[Math.max(0, currentStep - 1)]?.name || 'Observation initiale',
    status: allSatisfied && priceAction.regime === 'RETOURNEMENT' && structure.mssDetected ? 'REVERSAL_CONFIRMED' : (currentStep >= 4 ? 'WATCHING_CONFIRMATION' : 'MONITORING'),
    steps
  };
}

function buildReasoningChain({ roles = [], exec = {}, profileSpec = MTF_PROFILES.INTRADAY, symbol = '' } = {}) {
  const biasRole = roles[0] || { tf: 'H4', bias: 'NEUTRAL', regime: 'CONSOLIDATION' };
  const zoneRole = roles[1] || biasRole;
  const execRole = roles[roles.length - 1] || biasRole;
  const structure = exec.structure || {};
  const liquidity = exec.liquiditySmc || {};
  const candlestick = exec.candleAnalysis || {};
  const priceAction = exec.priceAction || {};
  const reversal = exec.reversal || {};

  const validBiases = roles.map((r) => r.bias).filter((b) => b === 'BULLISH' || b === 'BEARISH');
  const uniqueBiases = new Set(validBiases);
  let alignementMtf = 'Insuffisant';
  if (roles.length > 0 && validBiases.length === roles.length && uniqueBiases.size === 1) {
    alignementMtf = 'Complet';
  } else if (uniqueBiases.size > 1) {
    alignementMtf = 'Opposé';
  } else if (validBiases.length >= 1) {
    alignementMtf = 'Partiel';
  }

  const awaitingClose = Boolean(candlestick.awaitingClose || execRole.awaitingClose);
  const confirmation = awaitingClose ? 'En attente' : (structure.mssDetected || structure.bosCount > 0 ? 'Validée' : 'En attente');

  const biasFr = biasRole.bias === 'BULLISH' ? 'haussière' : biasRole.bias === 'BEARISH' ? 'baissière' : 'neutre';
  const regimeFr = String(priceAction.regime || biasRole.regime || 'CONSOLIDATION').toLowerCase();
  const observation = `La tendance ${biasRole.tf} est ${biasFr}, avec un régime ${regimeFr} sur ${execRole.tf}.`;

  const sweepsTxt = liquidity.sweeps?.length
    ? `Une liquidité (${liquidity.sweeps.map((s) => s.type).join(', ')}) a été balayée.`
    : 'Aucun balayage de liquidité récent confirmé.';
  const analyse = `Le prix évolue en zone ${String(liquidity.zone || 'NEUTRE').toLowerCase()} (${zoneRole.tf} : ${zoneRole.objectsCount || 0} objet(s) SMC/zones). ${sweepsTxt}`;

  let interpretation = 'Aucune configuration directionnelle nette pour le moment.';
  if (reversal.currentStep >= 4 && !structure.mssDetected) {
    interpretation = 'Une tentative de retournement est possible, mais la structure inférieure ne la confirme pas encore.';
  } else if (structure.chochCount > 0 && !structure.chochIsConfirmedReversal) {
    interpretation = 'Un CHoCH initial est visible sans MSS confirmé : prudence contre un faux retournement.';
  } else if (alignementMtf === 'Complet' && validBiases.length >= 2) {
    interpretation = `L’alignement MTF (${profileSpec.label}) converge vers un biais ${biasFr}, sous réserve de validation des règles.`;
  }

  const invLevel = biasRole.bias === 'BULLISH' ? structure.protectedLow : structure.protectedHigh;
  const decision = awaitingClose
    ? `Attendre la clôture de la bougie ${execRole.tf} et réévaluer les conditions.`
    : (confirmation === 'Validée'
        ? `Structure ${execRole.tf} lisible ; surveiller la zone sans forcer d’entrée${invLevel != null ? ` (invalidation : ${invLevel})` : ''}.`
        : `Ne rien forcer : attendre une confirmation structurelle claire sur ${execRole.tf}.`);

  const steps = [
    { step: 1, name: 'Observation', detail: observation },
    { step: 2, name: 'Contexte', detail: `Tendance dominante ${biasRole.tf} : ${biasRole.bias}` },
    { step: 3, name: 'Structure', detail: `Régime ${priceAction.regime || 'CONSOLIDATION'} · BOS ${structure.bosCount || 0} · CHoCH ${structure.chochCount || 0}` },
    { step: 4, name: 'Localisation', detail: `Zone ${liquidity.zone || 'NEUTRAL'} · ${liquidity.objects?.length || 0} objet(s)` },
    { step: 5, name: 'Alignement MTF', detail: alignementMtf },
    { step: 6, name: 'Anticipation', detail: `Retournement étape ${reversal.currentStep || 0}/7` },
    { step: 7, name: 'Confirmation', detail: confirmation },
    { step: 8, name: 'Risque', detail: invLevel != null ? `Invalidation structurelle à ${invLevel}` : 'Niveau protégé non défini' },
    { step: 9, name: 'Décision', detail: decision },
    { step: 10, name: 'Suivi', detail: 'Surveillance passive uniquement (aucun signal inventé)' },
    { step: 11, name: 'Apprentissage', detail: 'Horodatage et régime conservés pour audit OOS' }
  ];

  return {
    headline: `${symbol || 'Marché'} · 5Trade Intelligence (${profileSpec.label})`,
    observation,
    analyse,
    interpretation,
    decision,
    statusPills: {
      analyseTechnique: candlestick.closedCandles?.length ? 'Effectuée' : 'Insuffisante',
      alignementMtf,
      confirmation,
      signal: 'Non confirmé'
    },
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
  strategyProfile = null,
  seriesByTf = {},
  nowMs = Date.now()
} = {}) {
  let activeStrategyProfile = null;
  let profileSpec = null;
  if (strategyProfile && typeof strategyProfile === 'object') {
    activeStrategyProfile = Array.isArray(strategyProfile.profileRoles) && strategyProfile.profileHash
      ? strategyProfile
      : createStrategyTimeframeProfile(strategyProfile);
    profileSpec = { id: activeStrategyProfile.id, label: activeStrategyProfile.label, roles: activeStrategyProfile.profileRoles };
  } else {
    const key = String(profile || 'INTRADAY').trim().toUpperCase();
    if (PRESET_PROFILES[key]) {
      activeStrategyProfile = PRESET_PROFILES[key];
      profileSpec = { id: activeStrategyProfile.id, label: activeStrategyProfile.label, roles: activeStrategyProfile.profileRoles };
    } else {
      profileSpec = MTF_PROFILES[key] || MTF_PROFILES.INTRADAY;
    }
  }
  const roles = [];
  const perTf = {};

  for (const r of profileSpec.roles) {
    const raw = seriesByTf[r.tf] || [];
    const candleAnalysis = analyzeCandles(raw, r.tf, nowMs);
    const structure = analyzeMarketStructure(candleAnalysis.closedCandles);
    const liquiditySmc = analyzeLiquidityAndSmc(candleAnalysis.closedCandles, structure, candleAnalysis.atr14);
    const chartPatterns = analyzeChartPatterns(candleAnalysis.closedCandles, candleAnalysis.atr14);
    const priceAction = classifyPriceAction(candleAnalysis.closedCandles, structure, liquiditySmc, candleAnalysis.atr14);
    const reversal = evaluateReversal({ structure, candlestick: candleAnalysis, liquidity: liquiditySmc, priceAction });

    perTf[r.tf] = { candleAnalysis, structure, liquiditySmc, chartPatterns, priceAction, reversal };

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

  const reasoning = buildReasoningChain({ roles, exec, profileSpec, symbol });
  const marketRegime = classifyMarketRegime(exec.candleAnalysis?.closedCandles, exec.structure, exec.candleAnalysis?.atr14 || 0);
  const nestedMtfZones = findNestedMtfZones(perTf, profileSpec.roles.map((r) => r.tf));

  return {
    engine: '5Trade Market Structure Intelligence',
    symbol,
    provider,
    profile: profileSpec.id,
    profileLabel: profileSpec.label,
    timeframeProfile: activeStrategyProfile || {
      id: profileSpec.id,
      label: profileSpec.label,
      required: profileSpec.roles.map((r) => r.tf),
      optional: [],
      excluded: []
    },
    surveillanceOnly: true,
    signal: false,
    evaluatedAt: new Date(nowMs).toISOString(),
    roles,
    reasoning,
    marketRegime,
    nestedMtfZones,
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
      patterns: exec.candleAnalysis.patterns || [],
      atr14: exec.candleAnalysis.atr14,
      awaitingClose: exec.candleAnalysis.awaitingClose
    } : null,
    structure: exec.structure || null,
    liquiditySmc: exec.liquiditySmc || null,
    chartPatterns: exec.chartPatterns || [],
    priceAction: exec.priceAction || null,
    reversal: exec.reversal || null
  };
}

/**
 * Dedicated Market Regime Intelligence Engine.
 */
function classifyMarketRegime(closedCandles = [], structure = {}, atr = 0) {
  if (!Array.isArray(closedCandles) || closedCandles.length < 10) {
    return { regime: 'DONNEES_INSUFFISANTES', volatility: 'UNKNOWN', atrRatio: null };
  }
  const recent = closedCandles.slice(-8);
  const avgRange = recent.reduce((acc, c) => acc + (c.h - c.l), 0) / recent.length;
  const atrRatio = atr > 0 ? Number((avgRange / atr).toFixed(2)) : 1;
  let volatility = 'NORMAL';
  if (atrRatio >= 1.45) volatility = 'HIGH';
  else if (atrRatio <= 0.65) volatility = 'LOW';

  let regime = 'RANGE';
  if (structure?.mssDetected) regime = 'TRANSITION';
  else if (atrRatio <= 0.65) regime = 'COMPRESSION';
  else if (atrRatio >= 1.5) regime = 'EXPANSION';
  else if (structure?.dominantTrend === 'BULLISH' || structure?.dominantTrend === 'BEARISH') regime = 'DIRECTIONNEL';

  return { regime, volatility, atrRatio };
}

function checkStrategyRegimeCompatibility(marketRegime = {}, declaredRegimes = []) {
  const current = marketRegime?.regime || 'DONNEES_INSUFFISANTES';
  if (current === 'DONNEES_INSUFFISANTES') return { compatible: false, reason: 'Données insuffisantes' };
  if (!Array.isArray(declaredRegimes) || !declaredRegimes.length) return { compatible: true, reason: 'Aucun régime restrictif déclaré' };
  const normalized = declaredRegimes.map((r) => String(r).toUpperCase());
  const compatible = normalized.includes(current);
  return {
    compatible,
    regime: current,
    reason: compatible ? `Régime ${current} compatible` : `Stratégie non adaptée au régime ${current}`
  };
}

function findNestedMtfZones(perTf = {}, tfs = []) {
  if (!Array.isArray(tfs) || tfs.length < 2) return [];
  const nested = [];
  const htf = tfs[0];
  const ltf = tfs[tfs.length - 1];
  const htfObjs = perTf[htf]?.liquiditySmc?.objects || [];
  const ltfObjs = perTf[ltf]?.liquiditySmc?.objects || [];
  for (const h of htfObjs) {
    if (!Number.isFinite(h.low) || !Number.isFinite(h.high)) continue;
    for (const l of ltfObjs) {
      if (!Number.isFinite(l.low) || !Number.isFinite(l.high)) continue;
      if (l.low >= h.low && l.high <= h.high) {
        nested.push({ htf: htf.toUpperCase(), htfObjectId: h.id, ltf: ltf.toUpperCase(), ltfObjectId: l.id, low: l.low, high: l.high });
      }
    }
  }
  return nested.slice(-6);
}

/**
 * Chronological detector for "SMC Liquidity Sweep + OB + FVG Retest".
 * Strictly enforces: Context -> Sweep (t_sweep) -> Displacement/OB+FVG (t_zone > t_sweep)
 * -> Retest in zone (t_retest > t_zone) -> Closed-candle confirmation (t_confirm >= t_retest).
 * Never confirms if any step is missing or out of chronological order.
 */
function evaluateSmcSweepObFvgRetest({
  contextCandles = [],
  execCandles = [],
  tf = '15m',
  contextTf = '4h',
  nowMs = Date.now()
} = {}) {
  const execAnalysis = analyzeCandles(execCandles, tf, nowMs);
  const closed = execAnalysis.closedCandles || [];
  if (closed.length < 15) {
    return {
      strategy: 'SMC_SWEEP_OB_FVG_RETEST',
      tf: String(tf).toUpperCase(),
      confirmed: false,
      status: 'INSUFFICIENT_DATA',
      reason: 'Moins de 15 bougies clôturées disponibles',
      steps: { context: false, sweep: false, displacement: false, obFvg: false, retest: false, confirmation: false }
    };
  }

  let contextBias = 'NEUTRAL';
  let contextChecked = false;
  if (Array.isArray(contextCandles) && contextCandles.length >= 10) {
    const ctxAnalysis = analyzeCandles(contextCandles, contextTf, nowMs);
    if (ctxAnalysis.closedCandles.length >= 10) {
      const ctxStruct = analyzeMarketStructure(ctxAnalysis.closedCandles);
      contextBias = ctxStruct.dominantTrend || 'NEUTRAL';
      contextChecked = true;
    }
  }

  const atr = execAnalysis.atr14 > 0
    ? execAnalysis.atr14
    : closed.slice(-10).reduce((s, c) => s + (c.h - c.l), 0) / Math.min(10, closed.length);
  const structure = analyzeMarketStructure(closed);

  // Scan closed candles directly for historical sweeps (not just the last candle).
  const detectedSweeps = [];
  for (let i = 5; i < closed.length - 2; i++) {
    const c = closed[i];
    const priorWindow = closed.slice(Math.max(0, i - 15), i);
    const priorLow = Math.min(...priorWindow.map((x) => x.l));
    const priorHigh = Math.max(...priorWindow.map((x) => x.h));
    if (c.l < priorLow && c.c > priorLow) {
      detectedSweeps.push({ type: 'SSL_SWEEP', direction: 'BULLISH', level: priorLow, t: c.t, idx: i });
    }
    if (c.h > priorHigh && c.c < priorHigh) {
      detectedSweeps.push({ type: 'BSL_SWEEP', direction: 'BEARISH', level: priorHigh, t: c.t, idx: i });
    }
  }

  if (!detectedSweeps.length) {
    return {
      strategy: 'SMC_SWEEP_OB_FVG_RETEST',
      tf: String(tf).toUpperCase(),
      confirmed: false,
      status: 'NO_SWEEP',
      contextBias,
      reason: 'Aucun balayage de liquidité (Sweep) détecté sur bougies clôturées',
      steps: { context: contextChecked, sweep: false, displacement: false, obFvg: false, retest: false, confirmation: false }
    };
  }

  // Evaluate from the most recent sweep backwards to see if a complete chronological sequence exists.
  const orderedSweeps = [...detectedSweeps].sort((a, b) => b.t - a.t);
  let bestIncomplete = null;

  for (const sweep of orderedSweeps) {
    const targetDir = sweep.direction; // BULLISH (SSL swept) or BEARISH (BSL swept)
    const contextAligned = !contextChecked || contextBias === 'NEUTRAL' || contextBias === targetDir;

    // Step 2: Displacement & OB/FVG strictly AFTER sweep.t
    let ob = null;
    let fvg = null;
    let hasDisplacement = false;

    for (let i = sweep.idx + 1; i < closed.length; i++) {
      const prev = closed[i - 1];
      const cur = closed[i];
      const body = Math.abs(cur.c - cur.o);
      const dirOk = targetDir === 'BULLISH' ? cur.c > cur.o : cur.c < cur.o;
      if (dirOk && body >= atr * 0.9) {
        hasDisplacement = true;
        if (!ob && prev.t >= sweep.t) {
          if (targetDir === 'BULLISH' && prev.c <= prev.o && cur.c > prev.h) {
            ob = { type: 'OB', direction: 'BULLISH', low: prev.l, high: prev.h, t: cur.t, idx: i };
          } else if (targetDir === 'BEARISH' && prev.c >= prev.o && cur.c < prev.l) {
            ob = { type: 'OB', direction: 'BEARISH', low: prev.l, high: prev.h, t: cur.t, idx: i };
          }
        }
      }
      if (!fvg && i >= sweep.idx + 2) {
        const c1 = closed[i - 2];
        if (c1.t >= sweep.t) {
          if (targetDir === 'BULLISH' && cur.l > c1.h) {
            fvg = { type: 'FVG', direction: 'BULLISH', low: c1.h, high: cur.l, t: cur.t, idx: i };
          } else if (targetDir === 'BEARISH' && cur.h < c1.l) {
            fvg = { type: 'FVG', direction: 'BEARISH', low: cur.h, high: c1.l, t: cur.t, idx: i };
          }
        }
      }
    }

    if (!hasDisplacement || (!ob && !fvg)) {
      bestIncomplete = bestIncomplete || {
        strategy: 'SMC_SWEEP_OB_FVG_RETEST',
        tf: String(tf).toUpperCase(),
        direction: targetDir,
        confirmed: false,
        status: !hasDisplacement ? 'AWAITING_DISPLACEMENT' : 'AWAITING_OB_FVG',
        contextBias,
        contextAligned,
        sweep,
        reason: !hasDisplacement
          ? 'Sweep détecté, mais aucun déplacement impulsif postérieur confirmé'
          : 'Sweep détecté, mais aucun OB/FVG formé postérieurement au sweep',
        steps: { context: contextAligned, sweep: true, displacement: hasDisplacement, obFvg: Boolean(ob || fvg), retest: false, confirmation: false }
      };
      continue;
    }

    const zoneLow = ob && fvg ? Math.min(ob.low, fvg.low) : (ob || fvg).low;
    const zoneHigh = ob && fvg ? Math.max(ob.high, fvg.high) : (ob || fvg).high;
    const tZone = Math.max(ob?.t || 0, fvg?.t || 0);

    if (!(tZone > sweep.t)) {
      bestIncomplete = bestIncomplete || {
        strategy: 'SMC_SWEEP_OB_FVG_RETEST',
        tf: String(tf).toUpperCase(),
        direction: targetDir,
        confirmed: false,
        status: 'OUT_OF_ORDER',
        contextBias,
        contextAligned,
        sweep,
        reason: 'Ordre chronologique invalide : OB/FVG antérieur au Sweep',
        steps: { context: contextAligned, sweep: true, displacement: hasDisplacement, obFvg: false, retest: false, confirmation: false }
      };
      continue;
    }

    // Step 3: Retest strictly AFTER tZone
    const retestCandles = closed.filter((c) => c.t > tZone && c.l <= zoneHigh && c.h >= zoneLow);
    if (!retestCandles.length) {
      bestIncomplete = bestIncomplete || {
        strategy: 'SMC_SWEEP_OB_FVG_RETEST',
        tf: String(tf).toUpperCase(),
        direction: targetDir,
        confirmed: false,
        status: 'AWAITING_RETEST',
        contextBias,
        contextAligned,
        sweep,
        zone: { low: zoneLow, high: zoneHigh, t: tZone, ob, fvg },
        reason: 'OB/FVG identifiés après sweep — attente du retour (retest) du prix dans la zone',
        steps: { context: contextAligned, sweep: true, displacement: true, obFvg: true, retest: false, confirmation: false }
      };
      continue;
    }

    const firstRetest = retestCandles[0];
    const lastClosed = closed[closed.length - 1];
    const confirmCandle = retestCandles.find((c) =>
      targetDir === 'BULLISH' ? (c.c > c.o && c.c >= zoneLow) : (c.c < c.o && c.c <= zoneHigh)
    ) || (lastClosed.t >= firstRetest.t && (targetDir === 'BULLISH' ? lastClosed.c > lastClosed.o && lastClosed.c >= zoneLow : lastClosed.c < lastClosed.o && lastClosed.c <= zoneHigh) ? lastClosed : null);

    if (!confirmCandle || !(confirmCandle.t >= firstRetest.t && firstRetest.t > tZone && tZone > sweep.t)) {
      bestIncomplete = bestIncomplete || {
        strategy: 'SMC_SWEEP_OB_FVG_RETEST',
        tf: String(tf).toUpperCase(),
        direction: targetDir,
        confirmed: false,
        status: 'AWAITING_CONFIRMATION',
        contextBias,
        contextAligned,
        sweep,
        zone: { low: zoneLow, high: zoneHigh, t: tZone, ob, fvg },
        retestAt: firstRetest.t,
        reason: 'Retest observé dans la zone — attente de bougie de confirmation clôturée',
        steps: { context: contextAligned, sweep: true, displacement: true, obFvg: true, retest: true, confirmation: false }
      };
      continue;
    }

    const invalidation = targetDir === 'BULLISH'
      ? Math.min(sweep.level, zoneLow) - atr * 0.1
      : Math.max(sweep.level, zoneHigh) + atr * 0.1;
    const entry = confirmCandle.c;
    const risk = targetDir === 'BULLISH' ? entry - invalidation : invalidation - entry;
    const invalidated = targetDir === 'BULLISH' ? lastClosed.c < invalidation : lastClosed.c > invalidation;

    if (!contextAligned || risk <= 0 || invalidated) {
      return {
        strategy: 'SMC_SWEEP_OB_FVG_RETEST',
        tf: String(tf).toUpperCase(),
        direction: targetDir,
        confirmed: false,
        status: invalidated ? 'INVALIDATED' : !contextAligned ? 'CONTEXT_CONFLICT' : 'INVALID_RISK',
        contextBias,
        contextAligned,
        sweep,
        zone: { low: zoneLow, high: zoneHigh, t: tZone, ob, fvg },
        retestAt: firstRetest.t,
        confirmAt: confirmCandle.t,
        reason: invalidated
          ? 'Setup invalidé après franchissement du niveau d’invalidation'
          : !contextAligned
            ? `Conflit de contexte (${contextBias}) vs direction du setup (${targetDir})`
            : 'Distance de risque invalide',
        steps: { context: contextAligned, sweep: true, displacement: true, obFvg: true, retest: true, confirmation: !invalidated }
      };
    }

    const tp1 = targetDir === 'BULLISH' ? entry + risk * 1.5 : entry - risk * 1.5;
    const tp2 = targetDir === 'BULLISH' ? entry + risk * 2.5 : entry - risk * 2.5;

    return {
      strategy: 'SMC_SWEEP_OB_FVG_RETEST',
      tf: String(tf).toUpperCase(),
      direction: targetDir,
      confirmed: true,
      status: 'CONFIRMED',
      contextBias,
      contextAligned: true,
      chronology: {
        tSweep: sweep.t,
        tZone,
        tRetest: firstRetest.t,
        tConfirm: confirmCandle.t,
        strictlyOrdered: true
      },
      sweep,
      zone: { low: zoneLow, high: zoneHigh, t: tZone, ob, fvg },
      entry: Number(entry.toFixed(5)),
      invalidation: Number(invalidation.toFixed(5)),
      tp1: Number(tp1.toFixed(5)),
      tp2: Number(tp2.toFixed(5)),
      riskReward: { tp1: 1.5, tp2: 2.5 },
      steps: { context: true, sweep: true, displacement: true, obFvg: true, retest: true, confirmation: true }
    };
  }

  return bestIncomplete || {
    strategy: 'SMC_SWEEP_OB_FVG_RETEST',
    tf: String(tf).toUpperCase(),
    confirmed: false,
    status: 'INCOMPLETE',
    contextBias,
    reason: 'Séquence chronologique Sweep → Déplacement/OB+FVG → Retest → Confirmation incomplète',
    steps: { context: contextChecked, sweep: true, displacement: false, obFvg: false, retest: false, confirmation: false }
  };
}

module.exports = {
  MTF_PROFILES,
  analyzeCandles,
  detectCandlestickPatterns,
  analyzeMarketStructure,
  analyzeLiquidityAndSmc,
  analyzeChartPatterns,
  classifyPriceAction,
  evaluateReversal,
  buildReasoningChain,
  classifyMarketRegime,
  checkStrategyRegimeCompatibility,
  findNestedMtfZones,
  analyzeMarketStructureIntelligence,
  evaluateSmcSweepObFvgRetest
};
