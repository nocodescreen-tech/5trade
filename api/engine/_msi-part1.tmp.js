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

// ANALYSE_MSI_PARTIE_2
