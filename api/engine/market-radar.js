'use strict';
/**
 * 5TRADE PRO V2.0 — Market Radar & Scanner (Lot 13).
 *
 * - Scanne uniquement les instruments et timeframes autorisés.
 * - Classe les opportunités avec explication transparente des composantes du score.
 * - Affiche la fraîcheur des résultats et élimine les analyses redondantes.
 */

function rankOpportunities({
  candidates = [],
  allowedInstruments = ['XAUUSD'],
  allowedTimeframes = ['1h', '30m', '5m'],
  nowMs = Date.now(),
  maxAgeMs = 5 * 60_000
} = {}) {
  const instSet = new Set(allowedInstruments.map(s => String(s).trim().toUpperCase()));
  const tfSet = new Set(allowedTimeframes.map(t => String(t).trim().toLowerCase()));
  const seen = new Set();
  const ranked = [];

  for (const c of (Array.isArray(candidates) ? candidates : [])) {
    if (!c || typeof c !== 'object') continue;
    const instrument = String(c.instrument || '').trim().toUpperCase();
    const timeframe = String(c.timeframe || '').trim().toLowerCase();
    if (!instSet.has(instrument) || !tfSet.has(timeframe)) continue;

    const provider=typeof c.provider==='string'?c.provider:null;
    const dedupKey = `${provider||''}:${instrument}:${timeframe}:${c.strategyId || 'default'}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const ts = Number.isSafeInteger(c.timestamp)&&c.timestamp>0&&c.timestamp<=nowMs?c.timestamp:NaN;
    const ageMs = Number.isFinite(ts) ? Math.max(0, nowMs - ts) : Infinity;
    const isStale = ageMs > maxAgeMs;

    const breakdown = [];
    let score = 0;
    if (c.mtfAligned) { score += 40; breakdown.push('Alignement MTF (+40)'); }
    if (c.nearZone) { score += 25; breakdown.push('Proximité zone institutionnelle (+25)'); }
    if (c.liquiditySwept) { score += 20; breakdown.push('Sweep de liquidité confirmé (+20)'); }
    if (c.regimeCompatible) { score += 15; breakdown.push('Régime de marché compatible (+15)'); }
    if (isStale) { score = 0; breakdown.push('Données périmées (score annulé)'); }

    ranked.push({
      instrument,
      provider,
      timeframe,
      strategyId: c.strategyId || null,
      regime: c.regime || 'UNKNOWN',
      nearestZone: c.nearestZone || null,
      liquidityLevel: c.liquidityLevel || null,
      score,
      breakdown,
      ageMs,
      isStale,
      timestamp: Number.isFinite(ts) ? ts : null
    });
  }

  ranked.sort((a, b) => b.score - a.score || a.ageMs - b.ageMs);
  return ranked;
}

module.exports = { rankOpportunities };
