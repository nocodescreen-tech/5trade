'use strict';

// Standalone research receipt. No server, account, persistent storage or delivery adapter.
const { createHash } = require('node:crypto');
const { prepare } = require('../../api/data-engine/research-candles');
const { ruleEmaCross } = require('../../api/engine/signals');
const STEP = 900000;
const WARM = 100;
const SCOPE = Object.freeze({ provider: 'deriv', symbol: 'frxEURUSD', timeframe: '15m' });
const PROTOCOL = 'EMA9/21-EURUSD-M15-forward-evidence-v1';

function evaluate(input, { startedAt, now = Date.now() } = {}) {
  const base = { protocol: PROTOCOL, ...SCOPE, evaluated: false, publication: false, orders: false, costsVerified: false };
  const refuse = (reason, extra = {}) => ({ ...base, ...extra, reason });
  if (!Number.isSafeInteger(startedAt) || !Number.isSafeInteger(now) || startedAt <= 0 || startedAt > now) {
    return refuse('DATE_DE_DEPART_NON_VERIFIEE');
  }
  if (input?.provider !== SCOPE.provider || input?.symbol !== SCOPE.symbol || input?.timeframe !== SCOPE.timeframe ||
      input?.source !== 'deriv-public-options' || input?.cached !== false || !Array.isArray(input?.candles) ||
      input.candles.length > 800 ||
      input.candles.some(b => b?.provider !== undefined && b.provider !== SCOPE.provider)) {
    return refuse('SOURCE_OU_MARCHE_NON_CONFORME');
  }
  if (!Number.isSafeInteger(input.requestedAt) || !Number.isSafeInteger(input.observedAt) ||
      input.requestedAt < startedAt || input.observedAt < input.requestedAt ||
      input.observedAt - input.requestedAt > 9000 || input.observedAt > now || now - input.observedAt >= STEP) return refuse('COLLECTE_NON_RECENTE');
  let prepared;
  try { prepared = prepare(input.candles, { provider: SCOPE.provider, step: STEP, now: input.requestedAt }); }
  catch { return refuse('CLOTURES_INVALIDES'); }
  const bars = prepared.candles;
  const lastClose = bars.length ? bars.at(-1).t + STEP : null;
  if (lastClose === null || now - lastClose >= STEP) return refuse('DERNIERE_CLOTURE_NON_RECENTE', { lastClose });
  if (lastClose <= startedAt) return refuse('AUCUNE_NOUVELLE_CLOTURE', { lastClose });
  if (bars.length < WARM) return refuse('AMORCAGE_EMA_INSUFFISANT', { lastClose, available: bars.length });
  const window = bars.slice(-WARM);
  if (window.some((b, i) => i > 0 && b.t - window[i - 1].t !== STEP)) {
    return refuse('CONTINUITE_M15_NON_PROUVEE', { lastClose });
  }
  const digest = createHash('sha256').update(JSON.stringify(window.map(b => [b.t, b.o, b.h, b.l, b.c]))).digest('hex');
  const read = ruleEmaCross(window);
  return { ...base, evaluated: true, lastClose, candles: WARM, digest,
    observationId: [PROTOCOL, SCOPE.provider, SCOPE.symbol, SCOPE.timeframe, lastClose].join(':'),
    reason: read ? 'CROISEMENT_RECHERCHE' : 'PAS_DE_CROISEMENT',
    cross: read?.direction ?? null,
  };
}

module.exports = { evaluate, PROTOCOL, SCOPE };
