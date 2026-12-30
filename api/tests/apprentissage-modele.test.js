'use strict';
/**
 * IA autonome qui apprend — apprentissage-modele.js.
 * Ce qui est exigé, et mesuré :
 *  - pas assez d'issues réelles → refus explicite, modèle null, état « ombre » ;
 *  - un motif réellement apprenable → promotion AUTONOME en « conseil »,
 *    avec avantage mesuré sur le taux de base et calibrage publiés ;
 *  - un motif qui ne bat pas le taux de base → reste en « ombre » ;
 *  - le conseil s'annote, ne décide jamais (advisory pur) ;
 *  - l'état persiste : un redémarrage retrouve le modèle et son historique.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const cheminEtat = path.join(os.tmpdir(), `apprentissage-modele-test-${process.pid}.json`);
if (fs.existsSync(cheminEtat)) fs.unlinkSync(cheminEtat);
const IA = require('../engine/apprentissage-modele');
IA.reinitialiser({ chemin: cheminEtat });

/** Générateur d'issues réelles avec un motif APPRENABLE :
 *  force élevée + confirmé → gain ; force faible → perte. */
function tradesApprenables(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const gagnant = i % 2 === 0; // alternance stricte, chronologique
    out.push({
      status: 'closed',
      result: gagnant ? 'win' : 'loss',
      closedAt: new Date(2026, 0, 1 + i).toISOString(),
      signalStrength: gagnant ? 0.9 : 0.1,
      signalStatus: gagnant ? 'confirme' : 'surveiller',
      trend: gagnant ? 'bullish' : 'bearish',
      position: 'premium', session: 'london', atrRel: 0.5
    });
  }
  return out;
}

test('cycle refusé sans issues réelles suffisantes — aucun modèle inventé', () => {
  const r = IA.executerCycle(tradesApprenables(8));
  assert.equal(r.decision, 'refuse');
  assert.ok(r.raison);
  assert.equal(IA.etatApprentissage().etatModele, 'ombre');
  const c = IA.conseil({ force: 0.9, status: 'confirme' });
  assert.equal(c.disponible, false);
});

test('motif apprenable : promotion autonome en « conseil », avantage et calibrage publiés', () => {
  const r = IA.executerCycle(tradesApprenables(80)); // 56 apprentissage / 24 OOS
  assert.equal(r.decision, 'promu', `raison du non-promu : ${r.raison}`);
  assert.ok(r.oos.avantage >= IA.CRITERES.avantageBaseMin);
  assert.ok(Number.isFinite(r.oos.calibrage.ece));
  const etat = IA.etatApprentissage();
  assert.equal(etat.etatModele, 'conseil');
  assert.equal(etat.apprisSur, 80);
  assert.ok(etat.version >= 1);
  // Le conseil s'annote : probabilité tranchée côté gagnant pour le motif appris.
  const cGagnant = IA.conseil({ force: 0.9, status: 'confirme', trend: 'bullish' });
  assert.equal(cGagnant.disponible, true);
  assert.ok(cGagnant.probaSucces > 0.5, 'un motif appris gagnant doit prédire au-dessus de 0,5');
  const cPerdant = IA.conseil({ force: 0.1, status: 'surveiller', trend: 'bearish' });
  assert.ok(cPerdant.probaSucces < 0.5, 'un motif appris perdant doit prédire en-dessous de 0,5');
  // Advisory pur : la lecture l'interdit explicitement.
  assert.match(cGagnant.lecture, /n'ouvre, ne bloque ni ne dimensionne/i);
});

test('motif non apprenable (bruit) : le modèle reste en ombre', () => {
  const bruit = Array.from({ length: 80 }, (_, i) => ({
    status: 'closed',
    result: i % 2 === 0 ? 'win' : 'loss',
    closedAt: new Date(2026, 0, 1 + i).toISOString(),
    signalStrength: 0.5, signalStatus: 'surveiller', trend: null, position: null, session: null, atrRel: 0.5
  }));
  const r = IA.executerCycle(bruit);
  assert.notEqual(r.decision, 'promu');
  assert.equal(IA.etatApprentissage().etatModele, 'ombre');
  assert.equal(IA.conseil({ force: 0.9 }).disponible, false);
});

test('rétrogradation autonome : un cycle dégradé retire l\'état « conseil »', () => {
  // Re-promotion d'abord.
  IA.executerCycle(tradesApprenables(80));
  assert.equal(IA.etatApprentissage().etatModele, 'conseil');
  // Puis un historique sans motif (features constantes, issues alternées) :
  // plus aucun avantage mesurable sur le taux de base → rétrogradation seule.
  const bruit = Array.from({ length: 80 }, (_, i) => ({
    status: 'closed',
    result: i % 2 === 0 ? 'win' : 'loss',
    closedAt: new Date(2026, 0, 1 + i).toISOString(),
    signalStrength: 0.5, signalStatus: 'surveiller', trend: null, position: null, session: null, atrRel: 0.5
  }));
  IA.executerCycle(bruit);
  assert.equal(IA.etatApprentissage().etatModele, 'ombre', 'le modèle rétrogradé seul');
  assert.equal(IA.conseil({ force: 0.9 }).disponible, false, 'plus de conseil après rétrogradation');
});

test('persistance : l\'état survit à un rechargement (redémarrage)', () => {
  IA.executerCycle(tradesApprenables(80));
  assert.equal(IA.etatApprentissage().etatModele, 'conseil');
  // Nouvelle instance (le cache mémoire est isolé au module : on vérifie le fichier).
  const brut = JSON.parse(fs.readFileSync(cheminEtat, 'utf8'));
  assert.equal(brut.etatModele, 'conseil');
  assert.ok(Array.isArray(brut.cycles) && brut.cycles.length > 0);
  assert.ok(brut.modele && typeof brut.modele.weights !== 'undefined');
  assert.ok(brut.cycles.length <= 50, 'historique des cycles borné');
});

test('process.exit propre : fichier temporaire nettoyé', () => {
  // Le conseil reste advisory même en état promu : jamais de champ d'action.
  const c = IA.conseil({});
  if (c.disponible) {
    assert.equal(c.etat, 'conseil');
    assert.ok(!('action' in c) && !('ordre' in c));
  }
  if (fs.existsSync(cheminEtat)) fs.unlinkSync(cheminEtat);
});
