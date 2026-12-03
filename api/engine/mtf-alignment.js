'use strict';
/**
 * 5TRADE PRO V2.0 — Analyse Multi-Timeframe (Lot 05).
 *
 * Profil par défaut : H1 (biais) / M30 (structure) / M5 (entrée).
 * - Vérifie la chronologie stricte (rejet des bougies futures en backtest/live).
 * - Détecte les contradictions entre unités et la fraîcheur.
 * - Calcule l'alignement réel sans jamais inventer un 3/3.
 */

const DEFAULT_MTF_PROFILE = Object.freeze({
  bias: '1h',
  structure: '30m',
  entry: '5m'
});

function evaluateMTFAlignment({
  profile = DEFAULT_MTF_PROFILE,
  analyses = {},
  asOfMs = Date.now(),
  maxAgeMs = { bias: 4 * 3600_000, structure: 2 * 3600_000, entry: 30 * 60_000 }
} = {}) {
  const roles = ['bias', 'structure', 'entry'];
  const missingConditions = [];
  const contradictions = [];
  const lookAheadViolations = [];
  const details = {};

  for (const role of roles) {
    const tf = profile[role];
    const item = analyses[role] || analyses[tf] || null;
    if (!item || !item.direction) {
      missingConditions.push(`Analyse ${role} (${tf}) manquante`);
      details[role] = { timeframe: tf, direction: null, fresh: false };
      continue;
    }

    const ts = Number(item.timestamp);
    if (!Number.isFinite(ts)) {
      missingConditions.push(`Horodatage ${role} (${tf}) invalide`);
      details[role] = { timeframe: tf, direction: item.direction, fresh: false };
      continue;
    }

    if (ts > asOfMs) {
      lookAheadViolations.push(`Bougie future détectée sur ${role} (${tf})`);
      details[role] = { timeframe: tf, direction: item.direction, fresh: false, future: true };
      continue;
    }

    const limit = maxAgeMs[role] ?? 3600_000;
    const fresh = (asOfMs - ts) <= limit;
    if (!fresh) missingConditions.push(`Analyse ${role} (${tf}) périmée`);

    details[role] = {
      timeframe: tf,
      direction: String(item.direction).toUpperCase(),
      timestamp: ts,
      fresh
    };
  }

  const primaryDir = details.bias?.fresh ? details.bias.direction : null;
  let alignedCount = 0;

  if (primaryDir && ['BUY', 'SELL', 'BULLISH', 'BEARISH'].includes(primaryDir)) {
    const norm = d => (d === 'BUY' || d === 'BULLISH') ? 'UP' : ((d === 'SELL' || d === 'BEARISH') ? 'DOWN' : null);
    const target = norm(primaryDir);

    for (const role of roles) {
      const d = details[role];
      if (!d || !d.fresh || !d.direction) continue;
      const dirNorm = norm(d.direction);
      if (dirNorm === target) {
        alignedCount++;
      } else if (dirNorm && dirNorm !== target) {
        contradictions.push(`Contradiction ${role} (${d.timeframe}) : ${d.direction} vs biais ${primaryDir}`);
      }
    }
  }

  return {
    profile,
    alignedCount,
    totalRoles: roles.length,
    alignmentLabel: `${alignedCount}/${roles.length}`,
    aligned: lookAheadViolations.length === 0 && missingConditions.length === 0 && contradictions.length === 0 && alignedCount === roles.length,
    direction: alignedCount === roles.length && lookAheadViolations.length === 0 ? primaryDir : null,
    contradictions,
    missingConditions,
    lookAheadViolations,
    details
  };
}

module.exports = {
  DEFAULT_MTF_PROFILE,
  evaluateMTFAlignment
};
