'use strict';
/**
 * 5TRADE PRO V2.0 — Moteur de cycle de vie des signaux (Lot 07 — Signal Engine).
 *
 * - États distincts : WAITING, BUY, SELL, BLOCKED, EXPIRED, INVALIDATED.
 * - Un biais directionnel ne constitue jamais automatiquement un signal exécutable.
 * - Validation stricte de la cohérence des niveaux (Entry / SL / TP1 / TP2 / TP3) et du R:R.
 * - Déduplication déterministe par instrument/fournisseur/timeframe/stratégie/direction/bougie.
 * - Aucun score de confluence n'est présenté comme une probabilité statistique.
 */

const SIGNAL_STATES = Object.freeze({
  WAITING: 'WAITING',
  BUY: 'BUY',
  SELL: 'SELL',
  BLOCKED: 'BLOCKED',
  EXPIRED: 'EXPIRED',
  INVALIDATED: 'INVALIDATED'
});

function validateLevels({ direction, entry, stopLoss, tp1, tp2 = null, tp3 = null, minRR = 1.5 }) {
  const dir = String(direction || '').toUpperCase();
  const e = Number(entry), sl = Number(stopLoss), t1 = Number(tp1);
  if (!['BUY', 'SELL'].includes(dir)) return { ok: false, reason: 'Direction invalide (BUY ou SELL requis)', rr: null };
  if (!Number.isFinite(e) || !Number.isFinite(sl) || !Number.isFinite(t1) || e <= 0 || sl <= 0 || t1 <= 0) {
    return { ok: false, reason: 'Niveaux Entry/SL/TP1 non numériques ou <= 0', rr: null };
  }

  if (tp2 !== null && (!Number.isFinite(Number(tp2)) || Number(tp2) <= 0)) {
    return { ok: false, reason: 'TP2 non numérique ou <= 0', rr: null };
  }
  if (tp3 !== null && (!Number.isFinite(Number(tp3)) || Number(tp3) <= 0)) {
    return { ok: false, reason: 'TP3 non numérique ou <= 0', rr: null };
  }

  if (dir === 'BUY') {
    if (!(sl < e && e < t1)) return { ok: false, reason: 'Incohérence BUY : requis SL < Entry < TP1', rr: null };
    if (tp2 !== null && !(Number(tp2) > t1)) return { ok: false, reason: 'Incohérence BUY : TP2 doit être > TP1', rr: null };
    if (tp3 !== null && !(Number(tp3) > (tp2 !== null ? Number(tp2) : t1))) return { ok: false, reason: 'Incohérence BUY : TP3 doit être > TP2/TP1', rr: null };
  } else {
    if (!(sl > e && e > t1)) return { ok: false, reason: 'Incohérence SELL : requis SL > Entry > TP1', rr: null };
    if (tp2 !== null && !(Number(tp2) < t1)) return { ok: false, reason: 'Incohérence SELL : TP2 doit être < TP1', rr: null };
    if (tp3 !== null && !(Number(tp3) < (tp2 !== null ? Number(tp2) : t1))) return { ok: false, reason: 'Incohérence SELL : TP3 doit être < TP2/TP1', rr: null };
  }

  if (typeof minRR !== 'number' || !Number.isFinite(minRR) || minRR <= 0) {
    return { ok: false, reason: 'Seuil R:R invalide', rr: null };
  }
  const risk = Math.abs(e - sl);
  const reward = Math.abs(t1 - e);
  const rawRR = risk > 0 ? (reward / risk) : null;
  if (!Number.isFinite(rawRR) || rawRR < minRR) {
    return { ok: false, reason: `Ratio R:R insuffisant (${Number.isFinite(rawRR) ? rawRR.toFixed(2) : 'N/A'} < ${minRR})`, rr: Number.isFinite(rawRR) ? Number(rawRR.toFixed(2)) : null };
  }
  return { ok: true, reason: null, rr: Number(rawRR.toFixed(2)) };
}

function buildDeduplicationKey({ instrument, provider, timeframe, strategyId, strategyVersion = '1.0.0', direction, barTimestamp }) {
  return [
    String(instrument || '').toUpperCase(),
    String(provider || '').toLowerCase(),
    String(timeframe || '').toLowerCase(),
    String(strategyId || ''),
    String(strategyVersion??'non-versionnee'),
    String(direction || '').toUpperCase(),
    String(barTimestamp ?? '')
  ].join(':');
}

function createCanonicalSignal({
  instrument = 'XAUUSD',
  provider = 'deriv',
  timeframe = '5m',
  strategyId,
  strategyVersion = '1.0.0',
  bias = 'NEUTRAL',
  direction = null,
  entry = null,
  stopLoss = null,
  tp1 = null,
  tp2 = null,
  tp3 = null,
  minRR = 1.5,
  barTimestamp = null,
  timestamp = Date.now(),
  ttlMs = 30 * 60_000,
  confirmedConditions = [],
  missingConditions = [],
  invalidation = null,
  dataQualityOk = false,
  riskDecision = { allowed: false, blocks: ['Décision de risque serveur requise'] },
  macroBlocked = false
} = {}) {
  const effectiveBarTs=barTimestamp!==null&&barTimestamp!==undefined&&barTimestamp!==''&&Number.isFinite(Number(barTimestamp))?Number(barTimestamp):timestamp;
  const dedupKey = buildDeduplicationKey({
    instrument,
    provider,
    timeframe,
    strategyId,
    strategyVersion,
    direction: direction || bias,
    barTimestamp: effectiveBarTs
  });

  const blocks = [];
  const validTimestamp = Number.isSafeInteger(timestamp) && timestamp > 0;
  const validTtl = Number.isSafeInteger(ttlMs) && ttlMs > 0;
  const expiresAt = validTimestamp && validTtl ? timestamp + Math.max(60_000, ttlMs) : null;
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= timestamp) blocks.push('Fenêtre de validité invalide');
  if (dataQualityOk !== true) blocks.push('Qualité des données non vérifiée ou périmée');
  if (macroBlocked) blocks.push('Restriction macroéconomique active');
  if (!riskDecision || riskDecision.allowed !== true) {
    blocks.push(...(Array.isArray(riskDecision?.blocks) && riskDecision.blocks.length ? riskDecision.blocks : ['Refusé ou non vérifié par le Risk Engine']));
  }

  const confirmed = Array.isArray(confirmedConditions) ? confirmedConditions.filter(Boolean) : [];
  const missing = Array.isArray(missingConditions) ? missingConditions.filter(Boolean) : [];

  let state = SIGNAL_STATES.WAITING;
  let rr = null;
  let executionPermission = false;

  if (blocks.length > 0) {
    state = SIGNAL_STATES.BLOCKED;
  } else if (confirmed.length > 0 && missing.length === 0 && ['BUY', 'SELL'].includes(String(direction || '').toUpperCase())) {
    const lvl = validateLevels({ direction, entry, stopLoss, tp1, tp2, tp3, minRR });
    rr = lvl.rr;
    if (!lvl.ok) {
      state = SIGNAL_STATES.BLOCKED;
      blocks.push(lvl.reason);
    } else {
      state = String(direction).toUpperCase() === 'BUY' ? SIGNAL_STATES.BUY : SIGNAL_STATES.SELL;
      executionPermission = true;
    }
  }

  return {
    dedupKey,
    state,
    bias: String(bias || 'NEUTRAL').toUpperCase(),
    executionPermission,
    instrument: String(instrument).toUpperCase(),
    provider,
    timeframe,
    strategyId,
    strategyVersion,
    direction: direction ? String(direction).toUpperCase() : null,
    entry,
    stopLoss,
    tp1,
    tp2,
    tp3,
    rr,
    timestamp,
    expiresAt: Number.isSafeInteger(expiresAt) ? expiresAt : null,
    confirmedConditions,
    missingConditions,
    invalidation,
    dataQualityOk,
    riskDecision,
    blocks
  };
}

function expireIfStale(signal, nowMs = Date.now()) {
  if (!signal) return null;
  if ([SIGNAL_STATES.BUY, SIGNAL_STATES.SELL, SIGNAL_STATES.WAITING].includes(signal.state)) {
    if (!Number.isSafeInteger(nowMs) || !Number.isSafeInteger(signal.timestamp) ||
        !Number.isSafeInteger(signal.expiresAt) || signal.timestamp <= 0 ||
        signal.expiresAt <= signal.timestamp || nowMs < signal.timestamp) {
      return { ...signal, state: SIGNAL_STATES.INVALIDATED, executionPermission: false };
    }
    if (nowMs >= signal.expiresAt) return { ...signal, state: SIGNAL_STATES.EXPIRED, executionPermission: false };
  }
  if (![SIGNAL_STATES.BUY, SIGNAL_STATES.SELL].includes(signal.state) && signal.executionPermission === true) {
    return { ...signal, executionPermission: false };
  }
  return signal;
}

module.exports = {
  SIGNAL_STATES,
  validateLevels,
  buildDeduplicationKey,
  createCanonicalSignal,
  expireIfStale
};
