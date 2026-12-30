'use strict';
/**
 * 5trade — Apprentissage autonome du modèle de scoring (IA qui apprend).
 *
 * Boucle autonome et honnête : OBSERVER → APPRENDRE → VALIDER → CONSEILLER.
 *
 *  1. APPRENDRE : réentraînement périodique du modèle de scoring
 *     (signalScoring.js — régression logistique, découpe chronologique,
 *     normalisation, régularisation L2) sur les issues RÉELLES du journal.
 *  2. VALIDER : mesure hors échantillon (passé → futur) + calibrage
 *     (score de Brier, écart de calibration ECE). Sans validation, pas de
 *     promotion : le modèle reste en OMBRE.
 *  3. PROMOUVOIR / RÉTROGRADER : le modèle passe seul en état « conseil »
 *     s'il bat le taux de base hors échantillon ET s'il reste calibré ;
 *     il est rétrogradé seul dès qu'un cycle ne satisfait plus les critères.
 *  4. CONSEILLER : chaque décision reçoit une annotation sourcée, versionnée
 *     — probabilité de succès prédite, calibrage, taille d'apprentissage.
 *     Ce conseil N'OUVRE PAS, NE BLOQUE PAS et NE DIMENSIONNE PAS une
 *     position : il éclaire, il ne décide pas. Aucun ordre n'en découle.
 *
 * Ce module complète la boucle quotidienne existante (apprentissage/ :
 * post-mortems, ajustement de seuils, mémoire) par la seule pièce qui
 * manquait : un modèle probabiliste appris des issues, validé avant de
 * parler, et auto-évalué à chaque cycle.
 */

const fs = require('node:fs');
const path = require('node:path');
const { entrainerModele, predireSucces, evaluerModele, decouper, MIN_ENTRAINEMENT } = require('./signalScoring');

const VERSION_SCHEMA = 1;
const MAX_CYCLES = 50;              // historique des cycles borné (fichier lisible)
const CRITERES = Object.freeze({
  testMin: 20,                      // trades OOS minimum pour une mesure honnête
  avantageBaseMin: 0.03,            // accuracy OOS − taux de base OOS (points)
  eceMax: 0.15                      // écart de calibration moyen maximum
});

let CHEMIN_ETAT = (typeof process !== 'undefined' && process.env && process.env.APPRENTISSAGE_MODELE_ETAT)
  || path.join(__dirname, '..', 'data', 'apprentissage-modele.json');
let etat = null;                    // cache mémoire, chargé paresseusement

function etatInitial() {
  return {
    versionSchema: VERSION_SCHEMA,
    etatModele: 'ombre',           // 'ombre' (apprend, se tait) | 'conseil' (annoté sur les décisions)
    modele: null,                   // dernier modèle entraîné (sérialisable)
    version: 0,                     // incrémenté à chaque cycle qui entraîne
    calibrage: { n: 0, brier: null, ece: null },
    dernierCycle: null,
    cycles: []                      // historique borné des rapports
  };
}

function chargerEtat() {
  try {
    const brut = fs.readFileSync(CHEMIN_ETAT, 'utf8');
    const d = JSON.parse(brut);
    if (d && d.versionSchema === VERSION_SCHEMA) return d;
  } catch { /* fichier absent ou illisible : état neuf */ }
  return etatInitial();
}

function persister() {
  try {
    fs.mkdirSync(path.dirname(CHEMIN_ETAT), { recursive: true });
    fs.writeFileSync(CHEMIN_ETAT, JSON.stringify(etat, null, 1));
    return true;
  } catch { return false; }
}

function assurerEtat() { if (!etat) etat = chargerEtat(); return etat; }

/** Trades clôturés exploitables (issues connues, les deux classes présentes). */
function fermees(trades) {
  return (trades || []).filter(t => t && t.status === 'closed' && (t.result === 'win' || t.result === 'loss'));
}

/** Calibrage OOS : Brier (probabilité mal notée) + ECE (probabilité mal calibrée). */
function calibrer(modele, echantillon) {
  const lot = fermees(echantillon);
  if (!lot.length) return { n: 0, brier: null, ece: null };
  let brier = 0;
  const bacs = Array.from({ length: 5 }, () => ({ n: 0, somme: 0, gagnants: 0 }));
  for (const t of lot) {
    const p = predireSucces(t, modele);
    const y = t.result === 'win' ? 1 : 0;
    brier += (p - y) ** 2;
    const b = Math.min(4, Math.floor(p * 5));
    bacs[b].n++; bacs[b].somme += p; bacs[b].gagnants += y;
  }
  const n = lot.length;
  let ece = 0;
  for (const b of bacs) if (b.n) ece += (b.n / n) * Math.abs(b.somme / b.n - b.gagnants / b.n);
  return { n, brier: +(brier / n).toFixed(4), ece: +ece.toFixed(4) };
}

/** Taux de base : la meilleure prédiction triviale (toujours la classe majoritaire). */
function tauxBase(echantillon) {
  const lot = fermees(echantillon);
  if (!lot.length) return 0;
  const gains = lot.filter(t => t.result === 'win').length;
  return Math.max(gains, lot.length - gains) / lot.length;
}

/**
 * Un cycle d'apprentissage. Autonome : promotion et rétrogradation sont
 * décidées ici, sur critères mesurés, sans intervention humaine.
 * @param {Array} trades journal complet (les clôturés seuls comptent)
 * @returns {object} rapport du cycle (aussi archivé dans l'historique)
 */
function executerCycle(trades, { maintenant = Date.now(), persisterEtat = true } = {}) {
  const e = assurerEtat();
  const lot = fermees(trades);
  const rapport = {
    date: new Date(maintenant).toISOString(),
    echantillon: lot.length,
    decision: 'refuse',
    raison: null,
    oos: null
  };
  const { apprentissage, test } = decouper(lot);

  const insuffisant = (raison) => {
    rapport.decision = 'refuse';
    rapport.raison = raison;
    e.modele = null;
    e.etatModele = 'ombre';
  };

  if (apprentissage.length < MIN_ENTRAINEMENT) {
    insuffisant(`${apprentissage.length} trade(s) clôturé(s) exploitables, ${MIN_ENTRAINEMENT} requis pour apprendre honnêtement`);
  } else if (test.length < CRITERES.testMin) {
    insuffisant(`${test.length} trade(s) hors échantillon, ${CRITERES.testMin} requis pour une mesure`);
  } else {
    // Modèle évalué : entraîné sur le passé, mesuré sur la suite.
    const modeleOOS = entrainerModele(apprentissage);
    if (!modeleOOS.entraine) {
      insuffisant(modeleOOS.avertissement || 'entraînement impossible');
    } else {
      const metriques = evaluerModele(modeleOOS, test, { type: 'hors-echantillon' });
      const calibrage = calibrer(modeleOOS, test);
      const base = tauxBase(test);
      const avantage = metriques.accuracy - base;
      rapport.oos = {
        apprentissage: apprentissage.length,
        test: test.length,
        accuracy: metriques.accuracy,
        tauxBase: +base.toFixed(3),
        avantage: +avantage.toFixed(3),
        calibrage
      };
      // Modèle de production : réentraîné sur TOUT l'historique clôturé.
      const modeleProduction = entrainerModele(lot);
      if (!modeleProduction.entraine) {
        insuffisant(modeleProduction.avertissement || 'entraînement impossible');
      } else {
        e.version = (e.version || 0) + 1;
        e.modele = { ...modeleProduction, version: e.version };
        if (avantage >= CRITERES.avantageBaseMin && calibrage.ece !== null && calibrage.ece <= CRITERES.eceMax) {
          e.etatModele = 'conseil';
          e.calibrage = calibrage;
          rapport.decision = 'promu';
          rapport.raison = `bat le taux de base OOS de ${(avantage * 100).toFixed(1)} pts et calibré (ECE ${calibrage.ece})`;
        } else {
          e.etatModele = 'ombre';
          e.calibrage = calibrage;
          rapport.decision = 'ombre';
          rapport.raison = `avantage insuffisant sur le taux de base (+${(avantage * 100).toFixed(1)} pts, ${CRITERES.avantageBaseMin * 100} requis)`
            + (calibrage.ece !== null && calibrage.ece > CRITERES.eceMax ? ` ou calibrage dégradé (ECE ${calibrage.ece} > ${CRITERES.eceMax})` : '');
        }
      }
    }
  }

  e.dernierCycle = rapport.date;
  e.cycles = [...(e.cycles || []), rapport].slice(-MAX_CYCLES);
  if (persisterEtat) persister();
  return rapport;
}

/**
 * Conseil attaché à une décision. Advisory pur : aucune influence sur
 * l'ouverture, le blocage ou le dimensionnement — la probabilité et sa
 * provenance sont publiées, c'est tout.
 */
function conseil(signal) {
  const e = assurerEtat();
  const refus = raison => ({ disponible: false, etat: e.etatModele, raison });
  if (e.etatModele !== 'conseil' || !e.modele || !e.modele.entraine) {
    return refus(e.modele
      ? 'le modèle apprend mais ne bat pas encore le taux de base hors échantillon : il reste en observation (ombre)'
      : "aucun modèle appris : l'IA apprend des issues réelles dès qu'elles suffisent");
  }
  if (!signal || typeof signal !== 'object') return refus('aucun signal à noter');
  // Le vecteur accepte les deux vocabulaires (journal vs décision vivante).
  const vecteur = {
    signalStrength: signal.signalStrength ?? signal.force,
    signalStatus: signal.signalStatus ?? signal.status,
    trend: signal.trend, position: signal.position, session: signal.session, atrRel: signal.atrRel
  };
  const proba = predireSucces(vecteur, e.modele);
  return {
    disponible: true,
    etat: 'conseil',
    version: e.modele.version || null,
    probaSucces: +proba.toFixed(4),
    calibrage: e.calibrage,
    apprisSur: e.modele.echantillon,
    lecture: "probabilité ADVISORY issue de l'apprentissage autonome — elle n'ouvre, ne bloque ni ne dimensionne une position"
  };
}

/** État complet (pour /api/apprentissage-modele/etat et le suivi). */
function etatApprentissage() {
  const e = assurerEtat();
  return {
    etatModele: e.etatModele,
    version: e.version,
    apprisSur: e.modele && e.modele.entraine ? e.modele.echantillon : 0,
    calibrage: e.calibrage,
    dernierCycle: e.dernierCycle,
    criteres: CRITERES,
    cycles: e.cycles
  };
}

/** Réinitialisation (tests uniquement) : nouvelle mémoire, nouveau chemin. */
function reinitialiser({ chemin } = {}) {
  if (chemin) CHEMIN_ETAT = chemin;
  etat = etatInitial();
  persister();
  return etat;
}

module.exports = { executerCycle, conseil, etatApprentissage, calibrer, tauxBase, CRITERES, MIN_ENTRAINEMENT, reinitialiser };
