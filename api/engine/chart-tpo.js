'use strict';

const { computeTpoProfile } = require('./continuous-surveillance');

const STEPS = Object.freeze({
  '1m': 60000, '5m': 300000, '15m': 900000, '30m': 1800000,
  '1h': 3600000, '2h': 7200000, '4h': 14400000, '8h': 28800000, '1d': 86400000, '1w': 604800000
});

// Read-only projection of exactly the terminal's candle response, not of
// user-submitted candles, cached surveillance snapshots or broker volume.
function projectChartTpo({ symbol, timeframe, provider, source, offline, candles }, now = Date.now()) {
  const scope = { symbol, provider, timeframe, source };
  const empty = reason => ({ ...scope, available: false, reason });
  if (typeof symbol !== 'string' || !symbol || typeof provider !== 'string' || !provider ||
      !Object.hasOwn(STEPS, timeframe) || !Number.isSafeInteger(now) || !Array.isArray(candles)) {
    return empty('Provenance des bougies non vérifiée');
  }
  if (offline || !['live', 'rest'].includes(source)) return empty('Flux direct indisponible');
  const step = STEPS[timeframe];
  const closed = candles.filter(c => c?.closed === true);
  if (closed.some(c => !Number.isSafeInteger(c.t) || c.t <= 0 || c.t + step > now)) {
    return empty('Horodatage de clôture invalide');
  }
  const result = computeTpoProfile(closed);
  if (!result.available) return empty(result.reason);
  const { method, sampleCandles, poc, vah, val, actualCoverage } = result;
  return { ...scope, available: true, method, sampleCandles, poc, vah, val, actualCoverage,
    firstOpenAt: closed[0].t, lastCloseAt: closed.at(-1).t + step };
}

module.exports = { projectChartTpo };
