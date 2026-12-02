'use strict';
/**
 * 5TRADE PRO V2.0 — Zones Institutionnelles SMC/ICT (Lot 04).
 *
 * Règles déterministes sur bougies CLÔTURÉES uniquement (zéro look-ahead).
 * Chaque détection retourne : type, direction, zone, timestamp, timeframe,
 * instrument, evidenceCandles, confirmed, invalidation, confidence.
 */

function isClosedCandle(c) {
  return c && typeof c === 'object' && c.closed !== false &&
    Number.isFinite(Number(c.o)) && Number.isFinite(Number(c.h)) &&
    Number.isFinite(Number(c.l)) && Number.isFinite(Number(c.c)) &&
    Number.isFinite(Number(c.t));
}

function detectFVG(candles = [], { instrument = 'XAUUSD', timeframe = '5m', minGap = 0 } = {}) {
  const closed = (Array.isArray(candles) ? candles : []).filter(isClosedCandle);
  const zones = [];

  for (let i = 2; i < closed.length; i++) {
    const c0 = closed[i - 2], c1 = closed[i - 1], c2 = closed[i];
    if (Number(c0.h) < Number(c2.l) && (Number(c2.l) - Number(c0.h)) > minGap) {
      const low = Number(c0.h), high = Number(c2.l);
      let inverted = false;
      for (let j = i + 1; j < closed.length; j++) {
        if (Number(closed[j].c) < low) { inverted = true; break; }
      }
      zones.push({
        type: inverted ? 'INVERSE_FVG' : 'FVG',
        direction: inverted ? 'BEARISH' : 'BULLISH',
        zone: { low, high },
        timestamp: Number(c2.t),
        timeframe,
        instrument: String(instrument).toUpperCase(),
        evidenceCandles: [Number(c0.t), Number(c1.t), Number(c2.t)],
        confirmed: true,
        invalidation: inverted ? high : low,
        confidence: inverted ? 0.65 : 0.75
      });
    } else if (Number(c0.l) > Number(c2.h) && (Number(c0.l) - Number(c2.h)) > minGap) {
      const low = Number(c2.h), high = Number(c0.l);
      let inverted = false;
      for (let j = i + 1; j < closed.length; j++) {
        if (Number(closed[j].c) > high) { inverted = true; break; }
      }
      zones.push({
        type: inverted ? 'INVERSE_FVG' : 'FVG',
        direction: inverted ? 'BULLISH' : 'BEARISH',
        zone: { low, high },
        timestamp: Number(c2.t),
        timeframe,
        instrument: String(instrument).toUpperCase(),
        evidenceCandles: [Number(c0.t), Number(c1.t), Number(c2.t)],
        confirmed: true,
        invalidation: inverted ? low : high,
        confidence: inverted ? 0.65 : 0.75
      });
    }
  }
  return zones;
}

function computePremiumDiscount(candles = [], { instrument = 'XAUUSD', timeframe = '30m', lookback = 50 } = {}) {
  const closed = (Array.isArray(candles) ? candles : []).filter(isClosedCandle).slice(-Math.max(5, lookback));
  if (closed.length < 5) return null;

  let swingHigh = -Infinity, swingLow = Infinity;
  for (const c of closed) {
    if (Number(c.h) > swingHigh) swingHigh = Number(c.h);
    if (Number(c.l) < swingLow) swingLow = Number(c.l);
  }
  const range = swingHigh - swingLow;
  if (!(range > 0)) return null;

  const last = closed[closed.length - 1];
  const price = Number(last.c);
  const equilibrium = swingLow + range * 0.5;
  const positionPct = Number((((price - swingLow) / range) * 100).toFixed(2));
  const zoneLabel = price > equilibrium ? 'PREMIUM' : (price < equilibrium ? 'DISCOUNT' : 'EQUILIBRIUM');

  return {
    type: 'PREMIUM_DISCOUNT',
    direction: zoneLabel === 'DISCOUNT' ? 'BULLISH_ZONE' : (zoneLabel === 'PREMIUM' ? 'BEARISH_ZONE' : 'NEUTRAL'),
    zone: {
      low: swingLow,
      high: swingHigh,
      equilibrium: Number(equilibrium.toFixed(4)),
      oteBullish: { low: Number((swingHigh - range * 0.79).toFixed(4)), high: Number((swingHigh - range * 0.62).toFixed(4)) },
      oteBearish: { low: Number((swingLow + range * 0.62).toFixed(4)), high: Number((swingLow + range * 0.79).toFixed(4)) }
    },
    price,
    positionPct,
    zoneLabel,
    timestamp: Number(last.t),
    timeframe,
    instrument: String(instrument).toUpperCase(),
    confirmed: true
  };
}

module.exports = {
  detectFVG,
  computePremiumDiscount
};
