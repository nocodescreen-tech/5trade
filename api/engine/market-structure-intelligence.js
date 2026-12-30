'use strict';
/**
 * 5trade — Market Structure Intelligence : point d'entrée.
 *
 * NOTE DE RÉPARATION : ce fichier avait été corrompu sur cette branche par un
 * envoi tronqué (commit baaa2bb — module sans exports, ne chargeait plus).
 * Le contenu exact du module est désormais réparti en deux fichiers, SANS
 * AUCUNE modification fonctionnelle par rapport à main hormis le correctif
 * EQH/EQL documenté dans msi-core.js :
 *   - msi-core.js  : constantes, analyse de bougies, patterns, swings,
 *                    structure de marché, liquidité/SMC (correctif EQH/EQL)
 *   - msi-suite.js : figures graphiques, régimes de price action, moteur de
 *                    retournement, chaîne de raisonnement, orchestrateur MTF,
 *                    détecteur SMC Sweep→OB/FVG→Retest
 * Les exports publics restent IDENTIQUES (mêmes noms, mêmes signatures) —
 * vérifié par la suite de tests existante (market-structure-intelligence.test.js).
 */
const core = require('./msi-core');
const suite = require('./msi-suite');

module.exports = { ...core, ...suite };
