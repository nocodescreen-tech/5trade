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

const TF_DURATION_MS = Object.freeze({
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

const DEFAULT_MAX_AGE_BY_TF = Object.freeze({
  '1w': 14 * 86_400_000,
  '1d': 3 * 86_400_000,
  '8h': 24 * 3_600_000,
  '4h': 12 * 3_600_000,
  '2h': 8 * 3_600_000,
  '1h': 4 * 3_600_000,
  '30m': 2 * 3_600_000,
  '15m': 90 * 60_000,
  '5m': 30 * 60_000,
  '1m': 10 * 60_000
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

/**
 * Universal Multi-Timeframe Alignment Engine (Phase 04).
 * Supports any strategy-specific ordered timeframe chain (e.g. D1->H4->H1, H4->H1->M15->M5,
 * H4->M15, H1->M5, M15->M1) without imposing a single global profile.
 * Enforces closed-candle synchronization and prevents look-ahead on unclosed HTF bars.
 */
function evaluateUniversalMTFAlignment({
  chain = [
    { role: 'bias', tf: '4h' },
    { role: 'zone', tf: '1h' },
    { role: 'confirmation', tf: '15m' },
    { role: 'execution', tf: '5m' }
  ],
  analyses = {},
  asOfMs = Date.now(),
  maxAgeMs = {}
} = {}) {
  const normDir = (d) => {
    const u = String(d || '').toUpperCase();
    if (u === 'BUY' || u === 'BULLISH') return 'BULLISH';
    if (u === 'SELL' || u === 'BEARISH') return 'BEARISH';
    return null;
  };

  const stages = [];
  const missingConditions = [];
  const contradictions = [];
  const lookAheadViolations = [];
  const invalidations = [];
  let primaryDir = null;

  for (let i = 0; i < chain.length; i++) {
    const step = chain[i];
    const role = step.role;
    const tf = String(step.tf || '').toLowerCase();
    const tfMs = step.stepMs || TF_DURATION_MS[tf] || 0;
    const item = analyses[role] || analyses[tf] || null;

    if (!item || !item.direction) {
      const reason = item?.reason || `Étape ${role} (${tf}) en attente de données ou de confirmation`;
      missingConditions.push(reason);
      stages.push({ role, tf, status: 'WAITING', direction: null, reason });
      continue;
    }

    if (item.closed === false) {
      const reason = `Bougie ${tf.toUpperCase()} non clôturée interdite (${role})`;
      lookAheadViolations.push(reason);
      stages.push({ role, tf, status: 'INVALIDATED', direction: normDir(item.direction), reason });
      continue;
    }

    if (Number.isFinite(item.openTimeMs) && tfMs > 0 && item.openTimeMs + tfMs > asOfMs) {
      const reason = `Utilisation anticipée d'une bougie ${tf.toUpperCase()} non clôturée (${role})`;
      lookAheadViolations.push(reason);
      stages.push({ role, tf, status: 'INVALIDATED', direction: normDir(item.direction), reason });
      continue;
    }

    const ts = Number(item.timestamp);
    if (!Number.isFinite(ts)) {
      const reason = `Horodatage ${role} (${tf}) invalide`;
      missingConditions.push(reason);
      stages.push({ role, tf, status: 'UNAVAILABLE', direction: null, reason });
      continue;
    }

    if (ts > asOfMs) {
      const reason = `Bougie future détectée sur ${role} (${tf})`;
      lookAheadViolations.push(reason);
      stages.push({ role, tf, status: 'INVALIDATED', direction: normDir(item.direction), reason });
      continue;
    }

    if (item.invalidated === true) {
      const reason = item.reason || `Étape ${role} (${tf}) invalidée avant déclenchement`;
      invalidations.push(reason);
      stages.push({ role, tf, status: 'INVALIDATED', direction: normDir(item.direction), reason });
      continue;
    }

    const ageLimit = maxAgeMs[role] ?? maxAgeMs[tf] ?? DEFAULT_MAX_AGE_BY_TF[tf] ?? 4 * 3_600_000;
    if (asOfMs - ts > ageLimit) {
      const reason = `Analyse ${role} (${tf}) périmée`;
      missingConditions.push(reason);
      stages.push({ role, tf, status: 'WAITING', direction: normDir(item.direction), reason });
      continue;
    }

    const dir = normDir(item.direction);
    if (!dir) {
      const reason = `Direction non déterminée sur ${role} (${tf})`;
      missingConditions.push(reason);
      stages.push({ role, tf, status: 'WAITING', direction: null, reason });
      continue;
    }

    if (i === 0) {
      primaryDir = dir;
    } else if (primaryDir && dir !== primaryDir) {
      const reason = `Contradiction ${role} (${tf}) : ${dir} vs biais ${primaryDir}`;
      contradictions.push(reason);
      stages.push({ role, tf, status: 'CONTRADICTED', direction: dir, reason });
      continue;
    }

    stages.push({
      role,
      tf,
      status: 'VALIDATED',
      direction: dir,
      timestamp: ts,
      reason: item.reason || `${role} (${tf.toUpperCase()}) validé (${dir})`
    });
  }

  const alignedCount = stages.filter((s) => s.status === 'VALIDATED').length;
  const aligned = chain.length > 0 &&
    alignedCount === chain.length &&
    lookAheadViolations.length === 0 &&
    contradictions.length === 0 &&
    invalidations.length === 0 &&
    missingConditions.length === 0;

  return {
    chain,
    alignedCount,
    totalStages: chain.length,
    alignmentLabel: `${alignedCount}/${chain.length}`,
    aligned,
    direction: aligned ? primaryDir : null,
    stages,
    contradictions,
    missingConditions,
    invalidations,
    lookAheadViolations
  };
}

module.exports = {
  DEFAULT_MTF_PROFILE,
  TF_DURATION_MS,
  evaluateMTFAlignment,
  evaluateUniversalMTFAlignment
};
