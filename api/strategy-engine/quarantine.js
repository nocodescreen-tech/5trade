'use strict';
/**
 * 5TRADE PRO V2.0 — Quarantaine et cycle de vie des stratégies (Lot 06).
 *
 * États officiels : DRAFT, QUARANTINED, TESTED, VALIDATED, ACTIVE, ARCHIVED.
 * - Une stratégie vide ou sans règles vérifiables est mise en quarantaine.
 * - Aucun code exécutable arbitraire généré par IA n'est toléré dans une fiche.
 */

const STATES = Object.freeze({
  DRAFT: 'DRAFT',
  QUARANTINED: 'QUARANTINED',
  TESTED: 'TESTED',
  VALIDATED: 'VALIDATED',
  ACTIVE: 'ACTIVE',
  ARCHIVED: 'ARCHIVED'
});

const ALLOWED_TRANSITIONS = Object.freeze({
  DRAFT: ['QUARANTINED', 'TESTED', 'ARCHIVED'],
  QUARANTINED: ['DRAFT', 'ARCHIVED'],
  TESTED: ['VALIDATED', 'QUARANTINED', 'ARCHIVED'],
  VALIDATED: ['ACTIVE', 'QUARANTINED', 'ARCHIVED'],
  ACTIVE: ['QUARANTINED', 'ARCHIVED'],
  ARCHIVED: ['DRAFT']
});

const FORBIDDEN_CODE_RE = /\b(eval|Function|require|process|child_process|__proto__|constructor|prototype)\b|=>\s*\{/;

function auditStrategy(strategy) {
  const reasons = [];
  if (!strategy || typeof strategy !== 'object' || Array.isArray(strategy)) {
    return { valid: false, status: STATES.QUARANTINED, executable: false, reasons: ['Stratégie absente ou malformée'] };
  }

  const title = typeof strategy.title === 'string' ? strategy.title.trim() : (typeof strategy.titre === 'string' ? strategy.titre.trim() : '');
  if (!title) reasons.push('Titre manquant');

  const rules = Array.isArray(strategy.rules)
    ? strategy.rules
    : (Array.isArray(strategy.moteur?.regles) ? strategy.moteur.regles : []);
  if (!rules.length) {
    reasons.push('Aucune règle vérifiable définie');
  }

  const timeframes = Array.isArray(strategy.timeframes)
    ? strategy.timeframes
    : (Array.isArray(strategy.moteur?.timeframes) ? strategy.moteur.timeframes : []);
  if (!timeframes.length) {
    reasons.push('Aucun timeframe déclaré');
  }

  const serialized = JSON.stringify(strategy);
  if (FORBIDDEN_CODE_RE.test(serialized)) {
    reasons.push('Motif de code exécutable arbitraire détecté et interdit');
  }

  if (reasons.length > 0) {
    return { valid: false, status: STATES.QUARANTINED, executable: false, reasons };
  }

  const currentStatus = Object.values(STATES).includes(strategy.status) ? strategy.status : STATES.DRAFT;
  return {
    valid: true,
    status: currentStatus,
    executable: currentStatus === STATES.ACTIVE,
    reasons: []
  };
}

function canTransition(fromState, toState) {
  const allowed = ALLOWED_TRANSITIONS[fromState];
  return Array.isArray(allowed) && allowed.includes(toState);
}

module.exports = {
  STATES,
  ALLOWED_TRANSITIONS,
  auditStrategy,
  canTransition
};
