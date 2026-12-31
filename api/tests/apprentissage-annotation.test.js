'use strict';
/**
 * Raccordement advisory de l'IA qui apprend dans DecisionEngine.
 * Le modèle n'ouvre, ne bloque et ne dimensionne jamais une position.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const DecisionEngine = require('../engine/DecisionEngine');
const ApprentissageModele = require('../engine/apprentissage-modele');

ApprentissageModele.reinitialiser({ chemin: path.join(os.tmpdir(), `apprentissage-annotation-${process.pid}-${Date.now()}.json`) });

const bars = Array.from({ length: 80 }, (_, i) => ({
  t: Date.UTC(2026, 11, 14) + i * 900_000,
  o: 2640 + i * 0.1,
  h: 2641 + i * 0.1,
  l: 2639 + i * 0.1,
  c: 2640.5 + i * 0.1,
  closed: true
}));

test("DecisionEngine : chaque verdict porte l'annotation advisory apprentissage", () => {
  const verdict = DecisionEngine.decider(bars, { symbol: 'frxXAUUSD', timeframe: '15m' }, {});
  assert.ok(verdict.apprentissage, "l'annotation apprentissage est présente sur le verdict");
  assert.equal(verdict.apprentissage.disponible, false,
    'sans modèle validé hors échantillon, le conseil dit indisponible — jamais inventé');
  assert.ok(verdict.apprentissage.raison, 'la raison du refus est explicite');
  assert.ok(['ACHAT', 'VENTE', 'ATTENTE', 'NO_TRADE'].includes(verdict.decision),
    "la décision reste l'une des valeurs canoniques : l'annotation ne change pas le verdict");
});

test("l'annotation est advisory pure : un modèle indisponible ne bloque aucune décision", () => {
  const v = DecisionEngine.decider(bars, { symbol: 'frxXAUUSD', timeframe: '15m' }, {});
  const conseilBrut = ApprentissageModele.conseil(v.signal);
  assert.equal(conseilBrut.disponible, false, 'le module confirme : pas de modèle');
  assert.equal(v.apprentissage.disponible, conseilBrut.disponible,
    "l'annotation du verdict reflète fidèlement l'état du module (pas de raccourci)");
});
