'use strict';
/**
 * 5TRADE PRO V2.0 — Garde-fou Risk Engine indépendant de l'IA (Lot 08).
 *
 * Vérifie avant toute autorisation d'exécution :
 * - Kill switch global
 * - Fraîcheur des données de marché
 * - Connaissance effective des paramètres du contrat (tickSize, tickValue, contractSize)
 * - Nombre maximal de positions ouvertes
 * - Perte quotidienne maximale et perte hebdomadaire maximale
 * - Cooldown après série de pertes consécutives
 */

function evaluateRiskGuard({
  mode = 'broker_execution',
  killSwitch = false,
  dataFresh = true,
  contract = null,
  openPositionsCount = 0,
  maxOpenPositions = 3,
  dailyPnlPct = 0,
  maxDailyLossPct = 3,
  weeklyPnlPct = 0,
  maxWeeklyLossPct = 6,
  consecutiveLosses = 0,
  maxConsecutiveLosses = 3,
  cooldownUntilMs = 0,
  nowMs = Date.now()
} = {}) {
  const blocks = [];

  if (killSwitch) {
    blocks.push('Kill switch actif : toute nouvelle exécution est bloquée');
  }

  if (mode !== 'manual_journal') {
    if (!dataFresh) {
      blocks.push('Données de marché périmées ou invalides');
    }

    const tickSize = Number(contract?.tickSize);
    const tickValue = Number(contract?.tickValue);
    const contractSize = Number(contract?.contractSize);
    if (!contract || !Number.isFinite(tickSize) || tickSize <= 0 || !Number.isFinite(tickValue) || tickValue <= 0 || !Number.isFinite(contractSize) || contractSize <= 0) {
      blocks.push('Paramètres de contrat inconnus ou invalides (tickSize, tickValue, contractSize requis)');
    }
  }

  if (Number(openPositionsCount) >= Number(maxOpenPositions)) {
    blocks.push(`Nombre maximal de positions ouvertes atteint (${openPositionsCount}/${maxOpenPositions})`);
  }

  if (Number.isFinite(dailyPnlPct) && dailyPnlPct <= -Math.abs(maxDailyLossPct)) {
    blocks.push(`Perte quotidienne maximale atteinte (${dailyPnlPct.toFixed(2)}% <= -${Math.abs(maxDailyLossPct)}%)`);
  }

  if (Number.isFinite(weeklyPnlPct) && weeklyPnlPct <= -Math.abs(maxWeeklyLossPct)) {
    blocks.push(`Perte hebdomadaire maximale atteinte (${weeklyPnlPct.toFixed(2)}% <= -${Math.abs(maxWeeklyLossPct)}%)`);
  }

  if (Number(consecutiveLosses) >= Number(maxConsecutiveLosses) && Number(cooldownUntilMs) > nowMs) {
    blocks.push(`Cooldown actif après ${consecutiveLosses} pertes consécutives`);
  }

  return {
    allowed: blocks.length === 0,
    blocks
  };
}

module.exports = { evaluateRiskGuard };
