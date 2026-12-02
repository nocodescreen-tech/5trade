'use strict';
/**
 * 5TRADE PRO V2.0 — Analytique & Registres du Journal de Trading (Lot 16).
 *
 * - Sépare strictement : manual, observation, paper, backtest, broker_confirmed.
 * - Détecte le surtrading (volume journalier excessif ou revenge-trading post-pertes).
 * - Mesure le taux de respect du plan.
 */

const LEDGERS = Object.freeze({
  MANUAL: 'manual',
  OBSERVATION: 'observation',
  PAPER: 'paper',
  BACKTEST: 'backtest',
  BROKER_CONFIRMED: 'broker_confirmed'
});

function partitionByLedger(records = []) {
  const buckets = {
    manual: [],
    observation: [],
    paper: [],
    backtest: [],
    broker_confirmed: []
  };
  for (const r of (Array.isArray(records) ? records : [])) {
    if (!r || typeof r !== 'object') continue;
    const ledger = Object.values(LEDGERS).includes(r.ledger) ? r.ledger : LEDGERS.MANUAL;
    buckets[ledger].push(r);
  }
  return buckets;
}

function detectOvertrading(trades = [], { maxTradesPerDay = 5, revengeWindowMs = 15 * 60_000 } = {}) {
  const sorted = (Array.isArray(trades) ? trades : [])
    .filter(t => t && t.openedAt)
    .map(t => ({ ...t, openedMs: new Date(t.openedAt).getTime() }))
    .filter(t => Number.isFinite(t.openedMs))
    .sort((a, b) => a.openedMs - b.openedMs);

  const perDay = new Map();
  const warnings = [];

  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i];
    const day = new Date(t.openedMs).toISOString().slice(0, 10);
    const count = (perDay.get(day) || 0) + 1;
    perDay.set(day, count);
    if (count === maxTradesPerDay + 1) {
      warnings.push({ type: 'daily_limit_exceeded', day, count, limit: maxTradesPerDay });
    }

    if (i > 0) {
      const prev = sorted[i - 1];
      if (Number(prev.pnl) < 0 && (t.openedMs - prev.openedMs) <= revengeWindowMs) {
        warnings.push({
          type: 'rapid_reentry_after_loss',
          tradeId: t.id || null,
          deltaMs: t.openedMs - prev.openedMs
        });
      }
    }
  }

  return {
    overtradingDetected: warnings.length > 0,
    warnings
  };
}

function computePlanAdherence(trades = []) {
  const tagged = (Array.isArray(trades) ? trades : []).filter(t => t && typeof t.followedPlan === 'boolean');
  if (!tagged.length) return { evaluated: 0, adherencePct: null };
  const followed = tagged.filter(t => t.followedPlan).length;
  return {
    evaluated: tagged.length,
    adherencePct: Number(((followed / tagged.length) * 100).toFixed(2))
  };
}

module.exports = {
  LEDGERS,
  partitionByLedger,
  detectOvertrading,
  computePlanAdherence
};
