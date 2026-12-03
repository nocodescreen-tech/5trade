'use strict';
/**
 * 5TRADE PRO V2.0 — Internationalisation FR / EN (Lot 21).
 */

const TRANSLATIONS = Object.freeze({
  fr: {
    'nav.dashboard': 'Tableau de bord',
    'nav.terminal': 'Terminal Trading',
    'nav.radar': 'Market Radar',
    'nav.signals': 'Centre des signaux',
    'nav.strategies': 'Strategy Studio',
    'nav.quant': 'Quant Lab',
    'nav.patterns': 'Motifs & Patterns',
    'nav.journal': 'Journal',
    'nav.risk': 'Risk Center',
    'nav.macro': 'Macro Center',
    'nav.ai': 'Chat IA',
    'nav.alerts': 'Alertes',
    'nav.settings': 'Paramètres',
    'signal.waiting': 'En attente',
    'signal.blocked': 'Bloqué',
    'signal.expired': 'Expiré',
    'signal.invalidated': 'Invalidé',
    'risk.killSwitch': 'Kill switch actif',
    'risk.realOrdersDisabled': 'Ordres réels désactivés',
    'data.realtime': 'Temps réel',
    'data.cached': 'En cache',
    'data.stale': 'Données périmées',
    'common.save': 'Enregistrer',
    'common.cancel': 'Annuler'
  },
  en: {
    'nav.dashboard': 'Dashboard',
    'nav.terminal': 'Trading Terminal',
    'nav.radar': 'Market Radar',
    'nav.signals': 'Signal Center',
    'nav.strategies': 'Strategy Studio',
    'nav.quant': 'Quant Lab',
    'nav.patterns': 'Chart Patterns',
    'nav.journal': 'Journal',
    'nav.risk': 'Risk Center',
    'nav.macro': 'Macro Center',
    'nav.ai': 'AI Chat',
    'nav.alerts': 'Alerts',
    'nav.settings': 'Settings',
    'signal.waiting': 'Waiting',
    'signal.blocked': 'Blocked',
    'signal.expired': 'Expired',
    'signal.invalidated': 'Invalidated',
    'risk.killSwitch': 'Kill switch active',
    'risk.realOrdersDisabled': 'Real orders disabled',
    'data.realtime': 'Real-time',
    'data.cached': 'Cached',
    'data.stale': 'Stale data',
    'common.save': 'Save',
    'common.cancel': 'Cancel'
  }
});

function t(key, locale = 'fr') {
  const lang = TRANSLATIONS[locale] ? locale : 'fr';
  return TRANSLATIONS[lang][key] || TRANSLATIONS.fr[key] || key;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { TRANSLATIONS, t };
}
