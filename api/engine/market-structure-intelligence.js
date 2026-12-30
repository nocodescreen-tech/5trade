'use strict';
/**
 * 5trade — Market Structure Intelligence : point d'entrée.
 *
 * NOTE DE RÉPARATION : ce fichier avait été corrompu sur cette branche par un
 * envoi tronqué. Le contenu exact du module est désormais réparti en trois
 * fichiers, SANS AUCUNE modification fonctionnelle par rapport à main hormis
 * le correctif EQH/EQL documenté dans msi-core.js :
 *   - msi-core.js        : constantes, analyse de bougies, patterns, swings,
 *                          structure de marché, liquidité/SMC (correctif EQH/EQL)
 *   - msi-suite.js       : figures graphiques, régimes de price action, moteur
 *                          de retournement, chaîne de raisonnement, orchestrateur MTF
 *   - msi-smc-retest.js  : détecteur SMC Sweep → OB/FVG → Retest
 * Les exports publics restent STRICTEMENT IDENTIQUES à ceux du module
 * monolithique de main (mêmes 14 noms) : TF_MS et findSwings restent des
 * détails internes de msi-core/msi-suite et ne fuient pas dans l'API publique.
 * Vérifié par la suite de tests existante (market-structure-intelligence.test.js).
 */
const core = require('./msi-core');
const suite = require('./msi-suite');
const { evaluateSmcSweepObFvgRetest } = require('./msi-smc-retest');

module.exports = {
  MTF_PROFILES: core.MTF_PROFILES,
  analyzeCandles: core.analyzeCandles,
  detectCandlestickPatterns: core.detectCandlestickPatterns,
  analyzeMarketStructure: core.analyzeMarketStructure,
  analyzeLiquidityAndSmc: core.analyzeLiquidityAndSmc,
  analyzeChartPatterns: suite.analyzeChartPatterns,
  classifyPriceAction: suite.classifyPriceAction,
  evaluateReversal: suite.evaluateReversal,
  buildReasoningChain: suite.buildReasoningChain,
  classifyMarketRegime: suite.classifyMarketRegime,
  checkStrategyRegimeCompatibility: suite.checkStrategyRegimeCompatibility,
  findNestedMtfZones: suite.findNestedMtfZones,
  analyzeMarketStructureIntelligence: suite.analyzeMarketStructureIntelligence,
  evaluateSmcSweepObFvgRetest
};
