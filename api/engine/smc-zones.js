'use strict';
/**
 * 5TRADE PRO V2.0 — Zones Institutionnelles SMC/ICT (Lot 04).
 *
 * Règles déterministes sur bougies CLÔTURÉES uniquement (zéro look-ahead).
 * Chaque détection retourne : type, direction, zone, timestamp, timeframe,
 * instrument, evidenceCandles, confirmed, invalidation, confidence.
 */

function isClosedCandle(c) {
  if (!c || typeof c !== 'object' || c.closed !== true) return false;
  const {o,h,l,c:close,t}=c;
  return [o,h,l,close].every(v=>typeof v==='number' && Number.isFinite(v) && v>0) &&
    Number.isSafeInteger(t) && t>=0 && l<=Math.min(o,close) && h>=Math.max(o,close);
}

// Never silently bridge an invalid closed bar or reorder a historical sequence.
function closedSeries(candles) {
  if (!Array.isArray(candles)) return [];
  const closed=[];
  for (const bar of candles) {
    if (bar?.closed === false) continue;
    if (!isClosedCandle(bar) || (closed.length && bar.t<=closed.at(-1).t)) return [];
    closed.push(bar);
  }
  return closed;
}

function detectFVG(candles = [], { instrument = 'XAUUSD', timeframe = '5m', minGap = 0 } = {}) {
  const closed = closedSeries(candles);
  const zones = [];

  for (let i = 2; i < closed.length; i++) {
    const c0 = closed[i - 2], c1 = closed[i - 1], c2 = closed[i];
    if (Number(c0.h) < Number(c2.l) && (Number(c2.l) - Number(c0.h)) > minGap) {
      const low = Number(c0.h), high = Number(c2.l);
      let inverted = false, confirmedAt = c2.t;
      for (let j = i + 1; j < closed.length; j++) {
        if (Number(closed[j].c) < low) { inverted = true; confirmedAt = closed[j].t; break; }
      }
      zones.push({
        type: inverted ? 'INVERSE_FVG' : 'FVG',
        direction: inverted ? 'BEARISH' : 'BULLISH',
        zone: { low, high },
        timestamp: Number(c2.t),
        confirmedAt,
        timeframe,
        instrument: String(instrument).toUpperCase(),
        evidenceCandles: [c0.t, c1.t, c2.t, ...(inverted ? [confirmedAt] : [])],
        confirmed: true,
        invalidation: inverted ? high : low,
        confidence: inverted ? 0.65 : 0.75
      });
    } else if (Number(c0.l) > Number(c2.h) && (Number(c0.l) - Number(c2.h)) > minGap) {
      const low = Number(c2.h), high = Number(c0.l);
      let inverted = false, confirmedAt = c2.t;
      for (let j = i + 1; j < closed.length; j++) {
        if (Number(closed[j].c) > high) { inverted = true; confirmedAt = closed[j].t; break; }
      }
      zones.push({
        type: inverted ? 'INVERSE_FVG' : 'FVG',
        direction: inverted ? 'BULLISH' : 'BEARISH',
        zone: { low, high },
        timestamp: Number(c2.t),
        confirmedAt,
        timeframe,
        instrument: String(instrument).toUpperCase(),
        evidenceCandles: [c0.t, c1.t, c2.t, ...(inverted ? [confirmedAt] : [])],
        confirmed: true,
        invalidation: inverted ? low : high,
        confidence: inverted ? 0.65 : 0.75
      });
    }
  }
  return zones;
}

function computePremiumDiscount(candles = [], { instrument = 'XAUUSD', timeframe = '30m', lookback = 50 } = {}) {
  const closed = closedSeries(candles).slice(-Math.max(5, lookback));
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

function detectStructure(candles = [], { instrument = 'XAUUSD', timeframe = '5m', pivotLen = 2 } = {}) {
  const closed = closedSeries(candles);
  const swings = [];
  const events = [];
  const p = Number.isSafeInteger(pivotLen) && pivotLen >= 1 ? pivotLen : 2;
  let lastHigh = null, lastLow = null, trend = null;

  for (let i = p; i < closed.length - p; i++) {
    const cur = closed[i];
    let isHigh = true, isLow = true;
    for (let k = 1; k <= p; k++) {
      if (Number(closed[i - k].h) >= Number(cur.h) || Number(closed[i + k].h) >= Number(cur.h)) isHigh = false;
      if (Number(closed[i - k].l) <= Number(cur.l) || Number(closed[i + k].l) <= Number(cur.l)) isLow = false;
    }
    const confirmedAt = Number(closed[i + p].t); // Confirmé uniquement après clôture de i+p (zéro look-ahead)
    if (isHigh) {
      const label = lastHigh === null ? 'SH' : (Number(cur.h) > lastHigh.price ? 'HH' : 'LH');
      lastHigh = { price: Number(cur.h), timestamp: Number(cur.t), confirmedAt, label, index: i };
      swings.push({ type: 'SWING_HIGH', label, price: lastHigh.price, timestamp: lastHigh.timestamp, confirmedAt });
    }
    if (isLow) {
      const label = lastLow === null ? 'SL' : (Number(cur.l) > lastLow.price ? 'HL' : 'LL');
      lastLow = { price: Number(cur.l), timestamp: Number(cur.t), confirmedAt, label, index: i };
      swings.push({ type: 'SWING_LOW', label, price: lastLow.price, timestamp: lastLow.timestamp, confirmedAt });
    }
  }

  let brokenHighTs = null, brokenLowTs = null;
  for (let i = 0; i < closed.length; i++) {
    const c = closed[i];
    const t = Number(c.t);
    const activeHigh = swings.filter(s => s.type === 'SWING_HIGH' && s.confirmedAt < t).at(-1);
    const activeLow = swings.filter(s => s.type === 'SWING_LOW' && s.confirmedAt < t).at(-1);

    if (activeHigh && brokenHighTs !== activeHigh.timestamp && Number(c.c) > activeHigh.price) {
      const type = trend === 'BEARISH' ? 'CHOCH' : 'BOS';
      trend = 'BULLISH';
      brokenHighTs = activeHigh.timestamp;
      events.push({
        type, direction: 'BULLISH', level: activeHigh.price, timestamp: t, timeframe,
        instrument: String(instrument).toUpperCase(),
        evidenceCandles: [activeHigh.timestamp, t],
        confirmed: true,
        invalidation: activeLow ? activeLow.price : null,
        confidence: type === 'CHOCH' ? 0.78 : 0.72
      });
    } else if (activeLow && brokenLowTs !== activeLow.timestamp && Number(c.c) < activeLow.price) {
      const type = trend === 'BULLISH' ? 'CHOCH' : 'BOS';
      trend = 'BEARISH';
      brokenLowTs = activeLow.timestamp;
      events.push({
        type, direction: 'BEARISH', level: activeLow.price, timestamp: t, timeframe,
        instrument: String(instrument).toUpperCase(),
        evidenceCandles: [activeLow.timestamp, t],
        confirmed: true,
        invalidation: activeHigh ? activeHigh.price : null,
        confidence: type === 'CHOCH' ? 0.78 : 0.72
      });
    }
  }

  return { trend, swings, events };
}

function detectLiquidity(candles = [], { instrument = 'XAUUSD', timeframe = '5m', tolerancePct = 0.0015 } = {}) {
  const closed = closedSeries(candles);
  const { swings } = detectStructure(closed, { instrument, timeframe });
  const pools = [];
  const sweeps = [];

  const highs = swings.filter(s => s.type === 'SWING_HIGH');
  const lows = swings.filter(s => s.type === 'SWING_LOW');

  for (let i = 1; i < highs.length; i++) {
    const a = highs[i - 1], b = highs[i];
    if (Math.abs(b.price - a.price) / Math.max(1e-9, a.price) <= tolerancePct) {
      pools.push({ type: 'BSL_EQH', direction: 'BEARISH_TARGET', price: Number(((a.price + b.price) / 2).toFixed(4)), confirmedAt: b.confirmedAt, evidenceCandles: [a.timestamp, b.timestamp] });
    }
  }
  for (let i = 1; i < lows.length; i++) {
    const a = lows[i - 1], b = lows[i];
    if (Math.abs(b.price - a.price) / Math.max(1e-9, a.price) <= tolerancePct) {
      pools.push({ type: 'SSL_EQL', direction: 'BULLISH_TARGET', price: Number(((a.price + b.price) / 2).toFixed(4)), confirmedAt: b.confirmedAt, evidenceCandles: [a.timestamp, b.timestamp] });
    }
  }

  for (const c of closed) {
    const t = Number(c.t);
    const activeBsl = pools.filter(p => p.type === 'BSL_EQH' && p.confirmedAt < t);
    const activeSsl = pools.filter(p => p.type === 'SSL_EQL' && p.confirmedAt < t);
    const sweptHigh = activeBsl.find(p => Number(c.h) > p.price && Number(c.c) < p.price);
    const sweptLow = activeSsl.find(p => Number(c.l) < p.price && Number(c.c) > p.price);
    if (sweptHigh && sweptLow) continue; // Rejeter les balayages ambigus des deux côtés
    if (sweptHigh) {
      sweeps.push({ type: 'LIQUIDITY_SWEEP', side: 'BSL', direction: 'BEARISH', level: sweptHigh.price, timestamp: t, timeframe, instrument: String(instrument).toUpperCase(), confirmed: true, invalidation: Number(c.h) });
    } else if (sweptLow) {
      sweeps.push({ type: 'LIQUIDITY_SWEEP', side: 'SSL', direction: 'BULLISH', level: sweptLow.price, timestamp: t, timeframe, instrument: String(instrument).toUpperCase(), confirmed: true, invalidation: Number(c.l) });
    }
  }

  return { pools, sweeps };
}

function detectOrderBlocks(candles = [], { instrument = 'XAUUSD', timeframe = '5m' } = {}) {
  const closed = closedSeries(candles);
  const { events } = detectStructure(closed, { instrument, timeframe });
  const orderBlocks = [];

  for (const ev of events) {
    const idx = closed.findIndex(c => Number(c.t) === ev.timestamp);
    if (idx < 1) continue;
    for (let j = idx - 1; j >= Math.max(0, idx - 6); j--) {
      const cand = closed[j];
      const isBearishCandle = Number(cand.c) < Number(cand.o);
      const isBullishCandle = Number(cand.c) > Number(cand.o);
      if ((ev.direction === 'BULLISH' && isBearishCandle) || (ev.direction === 'BEARISH' && isBullishCandle)) {
        const low = Number(cand.l), high = Number(cand.h);
        let mitigated = false, invalidated = false;
        for (let k = idx + 1; k < closed.length; k++) {
          const nxt = closed[k];
          if (ev.direction === 'BULLISH') {
            if (Number(nxt.l) <= high && Number(nxt.c) >= low) mitigated = true;
            if (Number(nxt.c) < low) { invalidated = true; break; }
          } else {
            if (Number(nxt.h) >= low && Number(nxt.c) <= high) mitigated = true;
            if (Number(nxt.c) > high) { invalidated = true; break; }
          }
        }
        orderBlocks.push({
          type: 'ORDER_BLOCK',
          direction: ev.direction,
          zone: { low, high },
          timestamp: Number(cand.t),
          confirmedAt: ev.timestamp,
          timeframe,
          instrument: String(instrument).toUpperCase(),
          evidenceCandles: [Number(cand.t), ev.timestamp],
          confirmed: true,
          mitigated,
          invalidated,
          invalidation: ev.direction === 'BULLISH' ? low : high,
          confidence: invalidated ? 0 : 0.76
        });
        break;
      }
    }
  }
  return orderBlocks;
}

module.exports = {
  detectFVG,
  computePremiumDiscount,
  detectStructure,
  detectLiquidity,
  detectOrderBlocks
};
