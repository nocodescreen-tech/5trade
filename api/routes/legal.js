'use strict';

/**
 * 5Trade Legal, Financial Risk Disclaimer & RGPD Public Endpoints.
 */
const LEGAL_VERSION = '2026-12-18';

const DOCUMENTS = Object.freeze({
  version: LEGAL_VERSION,
  financialDisclaimer: {
    title: 'Avertissement sur les risques financiers',
    summary: '5TRADE est un outil logiciel d’aide à l’analyse technique et au backtest historique. Il ne fournit aucun conseil en investissement, aucune recommandation personnalisée et aucune garantie de performance.',
    details: 'Le trading sur le Forex, les matières premières, les indices, les cryptomonnaies et les indices synthétiques comporte un risque élevé de perte rapide en capital. Les résultats passés ou simulés (Walk-Forward, backtest) ne préjugent jamais des résultats futurs.'
  },
  cgu: {
    title: 'Conditions Générales d’Utilisation (CGU)',
    version: LEGAL_VERSION,
    keyClauses: [
      'Usage strictement personnel du compte ; partage des identifiants interdit.',
      'L’utilisateur reste seul responsable de ses décisions de trading et de la configuration de ses brokers.',
      'Les quotas IA et backtests dépendent du plan souscrit.'
    ]
  },
  cgv: {
    title: 'Conditions Générales de Vente (CGV)',
    version: LEGAL_VERSION,
    keyClauses: [
      'Abonnements mensuels sans engagement, résiliables à tout moment via le portail de facturation Stripe.',
      'Facturation sécurisée par Stripe ; aucune donnée de carte bancaire n’est stockée sur les serveurs 5TRADE.'
    ]
  },
  privacy: {
    title: 'Politique de confidentialité (RGPD)',
    version: LEGAL_VERSION,
    rights: [
      'Droit d’accès et de portabilité : GET /api/account/export',
      'Droit à l’effacement : DELETE /api/account',
      'Chiffrement au repos AES-256-GCM des jetons externes (Deriv, Telegram) et hachage scrypt des mots de passe.'
    ]
  }
});

function registerLegalRoutes(app) {
  app.get('/api/legal/documents', (_req, res) => {
    res.json({ success: true, ...DOCUMENTS });
  });
}

module.exports = {
  LEGAL_VERSION,
  DOCUMENTS,
  registerLegalRoutes
};
