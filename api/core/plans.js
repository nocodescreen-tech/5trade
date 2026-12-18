'use strict';

/**
 * 5Trade Commercial SaaS Plans & Per-User Quota Policy.
 */
const PLANS = Object.freeze({
  free: Object.freeze({
    id: 'free',
    name: 'Découverte',
    priceEurMonth: 0,
    limits: Object.freeze({
      maxActiveStrategies: 2,
      maxAiCallsPerMonth: 10,
      maxMonitoredMarkets: 1,
      maxBacktestCandles: 800,
      brokerExecution: false,
      telegramAlerts: false
    }),
    features: [
      'Jusqu’à 2 stratégies actives',
      '10 analyses IA / mois',
      '1 marché surveillé',
      'Walk-Forward 800 bougies'
    ]
  }),
  pro: Object.freeze({
    id: 'pro',
    name: 'Pro',
    priceEurMonth: 39,
    limits: Object.freeze({
      maxActiveStrategies: 15,
      maxAiCallsPerMonth: 200,
      maxMonitoredMarkets: 10,
      maxBacktestCandles: 2400,
      brokerExecution: false,
      telegramAlerts: true
    }),
    features: [
      'Jusqu’à 15 stratégies actives',
      '200 analyses IA / mois',
      '10 marchés surveillés + alertes Telegram & Email',
      'Walk-Forward complet (2 400 bougies) + Quant Lab'
    ]
  }),
  elite: Object.freeze({
    id: 'elite',
    name: 'Elite',
    priceEurMonth: 99,
    limits: Object.freeze({
      maxActiveStrategies: 100,
      maxAiCallsPerMonth: 1000,
      maxMonitoredMarkets: 50,
      maxBacktestCandles: 10000,
      brokerExecution: true,
      telegramAlerts: true
    }),
    features: [
      'Jusqu’à 100 stratégies actives',
      '1 000 analyses IA / mois',
      '50 marchés surveillés + alertes temps réel',
      'Walk-Forward étendu (10 000 bougies) + exécution Démo/Broker'
    ]
  })
});

function getPlan(planId) {
  return PLANS[String(planId || 'free').toLowerCase()] || PLANS.free;
}

function publicPlans() {
  return Object.values(PLANS).map((p) => ({
    id: p.id,
    name: p.name,
    priceEurMonth: p.priceEurMonth,
    limits: { ...p.limits },
    features: [...p.features]
  }));
}

function checkQuota(planId, metric, currentValue, { isOwner = false } = {}) {
  if (isOwner) return { allowed: true, unlimited: true, plan: getPlan(planId).id };
  const plan = getPlan(planId);
  const limit = plan.limits[metric];
  if (typeof limit === 'boolean') {
    return {
      allowed: limit,
      limit,
      current: currentValue,
      plan: plan.id,
      reason: limit ? null : `Fonctionnalité non incluse dans le plan ${plan.name}.`
    };
  }
  if (!Number.isFinite(limit)) return { allowed: true, plan: plan.id };
  const ok = Number(currentValue || 0) < limit;
  return {
    allowed: ok,
    limit,
    current: Number(currentValue || 0),
    remaining: Math.max(0, limit - Number(currentValue || 0)),
    plan: plan.id,
    reason: ok ? null : `Quota ${metric} atteint (${currentValue}/${limit}) pour le plan ${plan.name}.`
  };
}

module.exports = {
  PLANS,
  getPlan,
  publicPlans,
  checkQuota
};
