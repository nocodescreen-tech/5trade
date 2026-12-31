/**
 * 5TRADE — DECISION ENGINE
 *
 * Arbitrage central : prend TOUS les signaux (stratégies + motifs + structure)
 * et produit UN verdict global cohérent avec traçabilité complète.
 *
 * 6 NIVEAUX SÉPARÉS (jamais mélangés) :
 *  1. DÉTECTION    — le moteur a trouvé une configuration (signaux bruts)
 *  2. VALIDATION   — conditions propres à la stratégie remplies (filtres, règles obligatoires)
 *  3. CONFIRMATION — confirmations obligatoires réunies (seuil règles, force, alignement MTF)
 *  4. EXÉCUTION    — setup réellement admissible (niveaux valides, RR, frais, modèle)
 *  5. ARBITRAGE    — décision finale : ACHAT / VENTE / ATTENTE / NO TRADE
 *  6. RISQUE       — les plafonds du compte autorisent-ils cette prise ?
 *
 * Chaque niveau expose : ok (bool), details[], raison si KO.
 * Le verdict final porte la traçabilité niveau par niveau.
 */

const Signals = require('./signals');
// SIGNAL NORMALIZER : la décision ne devine plus le dialecte qu'elle reçoit.
const Contrat = require('./contrat');
const Frais = require('../core/frais');
const Modele = require('./modele');
const { evaluateRiskGuard } = require('../risk/risk-guard');
const { createCanonicalSignal } = require('./signal-lifecycle');
const { detectStructure, detectLiquidity, detectOrderBlocks, detectFVG, computePremiumDiscount } = require('./smc-zones');
const ApprentissageModele = require('./apprentissage-modele');

const r2 = x => (Number.isFinite(x) ? +x.toFixed(2) : null);
const r3 = x => (Number.isFinite(x) ? +x.toFixed(3) : null);

/** Seuil par défaut pour considérer un signal comme "confirmé" au niveau stratégie. */
const SEUIL_FORCE_DEFAUT = 0.35;
const SEUIL_REGLES_DEFAUT = 2;

/**
 * NIVEAU 1 — DÉTECTION
 * Entrée : signaux bruts de detecterTout()
 * Sortie : signaux classés par source, avec leur statut moteur
 */
function niveauDetection(signaux) {
  const details = [];
  const parSource = { strategie: [], motif: [], structure: [] };

  for (const s of signaux) {
    const src = s.source || 'inconnu';
    if (!parSource[src]) parSource[src] = [];
    parSource[src].push({
      id: s.id,
      nom: s.nom,
      sens: s.sens,
      force: s.force,
      status: s.status,
      regles: s.regles || [],
      conditions: s.conditions || []
    });
    details.push({
      source: src,
      nom: s.nom,
      sens: s.sens,
      status: s.status,
      force: s.force
    });
  }

  const total = signaux.length;
  const confirmes = signaux.filter(s => s.status === 'confirme').length;
  const surveiller = signaux.filter(s => s.status === 'surveiller').length;

  return {
    ok: total > 0,
    details,
    resume: `${total} signal(s) détecté(s) — ${confirmes} confirmé(s), ${surveiller} à surveiller`,
    parSource,
    signauxBruts: signaux
  };
}

/**
 * NIVEAU 2 — VALIDATION
 * Vérifie : filtres exigés, règles obligatoires, conditions de la stratégie
 * Ne vote PAS sur la direction — dit seulement si la stratégie PEUT s'exprimer
 */
function niveauValidation(signaux, options = {}) {
  const details = [];
  let valides = 0;
  let bloques = 0;

  for (const s of signaux) {
    const nom = s.nom || s.id;
    const source = s.source || 'inconnu';
    const blocages = [];

    // Filtres exigés par la stratégie (ex: volatilité, session, structure)
    // Seulement pour les signaux de type 'strategie' qui ont ces champs
    if (source === 'strategie' && Array.isArray(s.filtresExiges) && s.filtresExiges.length) {
      const filtres = s.filtres || [];
      for (const cle of s.filtresExiges) {
        const f = filtres.find(x => x.cle === cle);
        if (!f) {
          // Absent ≠ satisfait. Avant, un filtre obligatoire jamais évalué
          // passait pour rempli : la condition la plus importante d'une
          // stratégie pouvait être ignorée en silence.
          blocages.push(`filtre obligatoire « ${cle} » NON ÉVALUÉ : condition non vérifiable, donc non remplie`);
        } else if (!f.ok) {
          blocages.push(`filtre « ${f.label} » non rempli : ${f.detail}`);
        }
      }
    }

    // Règles obligatoires (ex: une stratégie qui exige R1 ET R2)
    if (source === 'strategie' && Array.isArray(s.obligatoires) && s.obligatoires.length) {
      for (const cle of s.obligatoires) {
        if (!s.reglesPour?.includes(cle) && !s.reglesConcordantes?.includes(cle)) {
          blocages.push(`règle obligatoire ${cle} absente`);
        }
      }
    }

    // Conditions du motif (pour les signaux de type 'motif')
    if (source === 'motif' && Array.isArray(s.conditions)) {
      const exigees = s.conditions.filter(c => c && (c.obligatoire === true || c.bloquant === true) && c.ok === false);
      if (exigees.length) {
        blocages.push(`${exigees.length} condition(s) obligatoire(s) du motif non remplie(s) : ${exigees.map(c => c.nom).join(', ')}`);
      }
    }

    // Structure : conditions de contexte (tendance, position dans le range)
    // NE PAS bloquer : structureContexte est informatif, pas un filtre exigé par la stratégie.
    // Les conditions de structure font partie du contexte de marché (comme le filtre 'structure' qui est optionnel).
    // Si la stratégie EXIGE le filtre 'structure', c'est géré plus haut via filtresExiges.
    // Ici on ne fait que remonter l'info, sans bloquer.
    // Conditions STRUCTURELLES : le contexte reste informatif, mais une
    // condition que le setup lui-même déclare OBLIGATOIRE ne peut pas échouer
    // sans bloquer. Un balayage pouvait être « confirmé » alors que le niveau
    // n'avait pas été repris : la définition du setup contredisait son statut.
    if (source === 'structure') {
      const conds = (s.structureContexte && s.structureContexte.conditions) || s.conditions || [];
      const exigees = conds.filter(c => c && c.obligatoire === true && c.ok === false);
      if (exigees.length) {
        blocages.push(`condition obligatoire non remplie : ${exigees.map(c => c.nom).join(', ')}`);
      }
    }

    if (blocages.length) {
      bloques++;
      details.push({ source, nom, ok: false, blocages, sens: s.sens, force: s.force });
    } else {
      valides++;
      details.push({ source, nom, ok: true, blocages: [], sens: s.sens, force: s.force });
    }
  }

  return {
    ok: valides > 0,
    details,
    resume: `${valides} signal(s) valide(s) sur ${signaux.length} — ${bloques} bloqué(s) par validation`,
    valides,
    bloques
  };
}

/**
 * NIVEAU 3 — CONFIRMATION
 * Vérifie : seuils de règles, force, alignement multi-timeframe, désaccord
 * C'est ici qu'on décide si un signal VALIDE devient CONFIRMÉ
 * Pour les signaux 'strategie' : seuils, force, confluence, contradiction
 * Pour les signaux 'structure'/'motif' : on garde leur status s'ils sont valides
 */
function confluencePourSignal(s,options) {
  if (s.source !== 'strategie') return s.confluence;
  // A supplied per-strategy map is authoritative. Missing evidence never falls
  // back to a global or another strategy's alignment.
  if (options.confluencesStrategie) return Object.hasOwn(options.confluencesStrategie,s.id) ? options.confluencesStrategie[s.id] : null;
  return options.confluenceStrategie || s.confluence;
}
function niveauConfirmation(signaux, options = {}) {
  const details = [];
  let confirmes = 0;
  let surveiller = 0;
  let nonConfirmes = 0;

  const exigerAlignement = options.exigerAlignement !== false;
  // « Exigé » et « exigé EXPLICITEMENT » ne sont pas la même chose : un appelant
  // qui demande l'alignement doit fournir les unités, sinon sa condition n'est
  // pas remplie. Un appelant qui ne le demande pas (backtest, tests isolés) ne
  // doit pas se retrouver bloqué faute de données qu'il n'a jamais demandées.
  const alignementImpose = options.exigerAlignement === true;
  const refuserDesaccord = options.refuserDesaccord !== false;
  const refuserContreTendance = options.refuserContreTendance !== false;
  const seuilAlignes = options.seuilAlignes || 2;

  for (const s of signaux) {
    const nom = s.nom || s.id;
    const source = s.source || 'inconnu';
    const blocages = [];
    // Chaînage : un signal que la validation a rejeté ne peut pas être confirmé.
    if (s.valide === false) {
      blocages.push('validation non acquise : signal non valide, confirmation impossible');
    }
    if(s.diagnosticOnly===true)blocages.push('observation de structure ou de motif : non publiable seule');
    let statusFinal = s.status;
    let alignementMTF = s.confluence ? (s.confluence.aligne ? 'aligné' : 'insuffisant') : null;

    if (source === 'strategie') {
      // Seulement les signaux de stratégie ont ces champs
      const confirmations = s.confirmations || 0;
      const seuilRegles = s.seuils?.regles || SEUIL_REGLES_DEFAUT;
      if (confirmations < seuilRegles) {
        blocages.push(`preuves distinctes ${confirmations}/${seuilRegles} < seuil`);
      }

      const force = Number(s.strength || s.force || 0);
      const seuilForce = s.seuils?.force || SEUIL_FORCE_DEFAUT;
      if (force < seuilForce) {
        blocages.push(`force ${force.toFixed(2)} < ${seuilForce.toFixed(2)}`);
      }

      if (refuserDesaccord && s.contradiction?.franche) {
        blocages.push(`désaccord franc entre règles (${s.contradiction.pour?.length || 0} pour / ${s.contradiction.contre?.length || 0} contre)`);
      }

      if (s.structureContexte?.ajustement <= -0.10 && s.status === 'confirme') {
        blocages.push(`structure défavorable (ajustement ${(s.structureContexte.ajustement || 0).toFixed(2)})`);
      }
    }
    // ── CONTEXTE DE MARCHÉ — commun à TOUTES les sources ──────────────────
    // Motifs et structures n'ont pas de seuils de fiche : on ne leur applique
    // donc pas ceux des stratégies. Mais ils vivent dans le MÊME marché.
    // Mesuré : un CHoCH et un Doji étaient confirmés et produisaient un ACHAT
    // alors que la trace notait « alignement 0/2 insuffisant ». Le contexte
    // n'est pas une propriété de la source, c'est une propriété du marché.
    // La confluence d'une STRATÉGIE est celle de SES unités : elle prime sur
    // celle calculée à la volée pour le signal. Sans cette priorité, une fiche
    // H1+M15 restait jugée sur une confluence vide (« 0 unité »).
    const confSign = confluencePourSignal(s,options);
    alignementMTF = confSign ? (confSign.aligne ? 'aligné' : 'insuffisant') : null;
    const alignementRequis = exigerAlignement || (s.source === 'strategie' && options.confluencesStrategie != null);
    if (alignementRequis && confSign) {
      const conf = confSign;
      if (s.source === 'strategie' && options.confluencesStrategie && ((s.sens === 'long' && conf.direction !== 'BUY') || (s.sens === 'short' && conf.direction !== 'SELL'))) blocages.push('direction MTF incompatible avec le signal');
      if (!conf.aligne) {
        const nb = Number.isFinite(conf.nbAlignes) ? conf.nbAlignes
          : (Array.isArray(conf.detail) ? conf.detail.filter(x => x && x.aligne !== false).length : 0);
        const total = Number.isFinite(conf.total) ? conf.total : (conf.detail?.length || 0);
        const seuil = Number.isFinite(conf.seuilAlignes) ? conf.seuilAlignes : 'défaut';
        blocages.push(`alignement MTF insuffisant : ${nb}/${total} unités d'accord (seuil ${seuil})`
          + (conf.motif ? ` — ${conf.motif}` : ''));
      }
      if (refuserContreTendance && conf.contreTendance) {
        blocages.push(`contre-tendance détectée : ${conf.motif}`);
      }
    }
    // Alignement exigé mais données absentes : on ne peut pas inventer les
    // autres unités — donc la condition n'est PAS remplie. Laisser passer en
    // écrivant seulement « non vérifié » revenait à exiger pour la forme : un
    // signal confirmé restait exécutable sans qu'aucune vérification ait eu lieu.
    if (alignementRequis && !confSign) {
      alignementMTF = 'non vérifié';
      // Bloquant seulement si l'appelant a RÉELLEMENT exigé l'alignement.
      if (alignementImpose || (s.source === 'strategie' && options.confluencesStrategie)) {
        blocages.push('alignement MTF exigé mais données absentes : condition non vérifiable, donc non remplie');
      }
    }
    // Pour 'structure' et 'motif' : pas de seuils additionnels, leur status vient de leur propre logique

    if (blocages.length) {
      if (s.status === 'confirme') {
        statusFinal = 'surveiller';
        surveiller++;
      } else if (s.status === 'surveiller') {
        nonConfirmes++;
      } else {
        nonConfirmes++;
      }
    } else if (s.status === 'confirme') {
      confirmes++;
      statusFinal = 'confirme';
    } else if (s.status === 'surveiller') {
      const forceVal = Number(s.strength || s.force || 0);
      const seuilPromotion = Number.isFinite(options.seuilForceMotif) ? options.seuilForceMotif : 0.60;
      // Pour les signaux issus de motifs ou de structures validés sans aucun blocage,
      // s'ils disposent d'une force suffisante, ils peuvent être promus en statut confirmé
      // au lieu d'être bloqués perpétuellement en simple "à surveiller".
      if ((source === 'motif' || source === 'structure') && forceVal >= seuilPromotion && s.sens && s.sens !== 'inconnu' && s.sens !== 'neutre') {
        confirmes++;
        statusFinal = 'confirme';
      } else {
        surveiller++;
        blocages.push("statut « à surveiller » : la source ne le donne pas comme confirmé");
      }
    } else {
      nonConfirmes++;
      blocages.push(`statut « ${s.status} » : signal non confirmé`);
    }

    details.push({
      source,
      nom,
      statusInitial: s.status,
      statusFinal,
      ok: statusFinal === 'confirme',
      blocages,
      confirmations: s.confirmations || 0,
      force: Number(s.strength || s.force || 0),
      confluence: confSign ? { aligne: confSign.aligne, nbAlignes: confSign.nbAlignes, direction: confSign.direction } : null,
      // « non vérifié » = l'alignement était exigé mais aucune donnée multi-unités
      // n'a été fournie. L'écran doit pouvoir l'afficher au lieu de laisser croire
      // que le contrôle a eu lieu.
      alignementMTF: alignementMTF || 'non vérifié',
      contradiction: s.contradiction?.franche,
      ajustementStructure: s.structureContexte?.ajustement
    });
  }

  return {
    ok: confirmes > 0,
    details,
    resume: `${confirmes} confirmé(s), ${surveiller} à surveiller, ${nonConfirmes} non confirmé(s)`,
    confirmes,
    surveiller,
    nonConfirmes
  };
}

/**
 * NIVEAU 4 — EXÉCUTION
 * Vérifie : niveaux valides, RR minimum, frais, modèle (R attendu)
 * Un signal confirmé mais non exécutable = "à surveiller" (pas d'entrée publiée)
 */
function niveauExecution(signaux, meta, options = {}) {
  const details = [];
  let executables = 0;
  let nonExecutables = 0;

  const rrMin = options.rrMin || 0;
  const verifierFrais = options.verifierFrais !== false;
  const verifierModele = options.verifierModele !== false;

  for (const s of signaux) {
    const nom = s.nom || s.id;
    const source = s.source || 'inconnu';
    const blocages = [];
    if(s.diagnosticOnly===true){
      details.push({source,nom,ok:false,blocages:['diagnostic sans permission de signal'],sens:s.sens});
      nonExecutables++;
      continue;
    }
    // DIRECTION INCONNUE : la stratégie n'a pas dit ce qu'elle voit. Ce n'est
    // pas « neutre » (un avis sans biais), c'est une absence d'avis — et une
    // absence d'avis ne s'exécute pas.
    if (!['long', 'short'].includes(s.sens) || s.direction === 'UNKNOWN') {
      blocages.push("direction inconnue : la stratégie n'a pas déterminé de sens, aucun trade possible");
    }
    let executable = false;

    // 0 bis. CHAÎNAGE DES NIVEAUX — l'exécution ne juge pas un signal que la
    //        confirmation a rejeté. Mesuré avant ce garde-fou : une décision
    //        « ACHAT » avec 0 confirmation et 1 exécutable, parce que les cinq
    //        niveaux étaient calculés EN PARALLÈLE et que l'arbitrage ne lisait
    //        que `executable`. Un niveau qui ne conditionne rien n'est pas un
    //        niveau, c'est une décoration.
    if (s.confirme === false) {
      blocages.push(`confirmation non acquise : un signal non confirmé n'est pas exécutable`);
      details.push({ source, nom, ok: false, blocages, sens: s.sens, confirme: false });
      nonExecutables++;
      continue;
    }

    // 0. Contrat de sortie : un signal qui ne respecte pas la forme commune
    //    (niveaux incohérents, statut inconnu, force hors bornes) n'est JAMAIS
    //    exécutable, quelle que soit la suite de l'analyse.
    if (s.contrat && s.contrat.ok === false) {
      blocages.push('hors contrat : '
        + [...(s.contrat.manquants || []), ...(s.contrat.invalides || [])].join(', '));
      details.push({ source, nom, ok: false, blocages, sens: s.sens });
      nonExecutables++;
      continue;
    }

    // Seuls les signaux "confirme" au niveau 3 peuvent être exécutables
    if (s.confirme === false || (s.status !== 'confirme' && s.confirme !== true)) {
      blocages.push(`statut ${s.status} : pas candidat à l'exécution`);
      details.push({ source, nom, ok: false, blocages, sens: s.sens });
      nonExecutables++;
      continue;
    }

    // Un seul vocabulaire : le SIGNAL NORMALIZER a déjà ramené les quatre
    // dialectes du dépôt (levels.entry, entree, symbole+target, cle+symbol) à la
    // forme du contrat. Ce bloc devinait auparavant lequel des deux il recevait.
    const c = Contrat.normaliser(s, { source: s.source });
    const entry = c.entree;
    const stop = c.stop;
    const target1 = c.objectifs[0];
    const target2 = c.objectifs[1];
    const target3 = c.objectifs[2];
    if (s.direction && s.direction !== (s.sens === 'long' ? 'BUY' : 'SELL')) blocages.push('direction et sens contradictoires');
    if (c.objectifs.some(v => !Number.isFinite(v) || v <= 0)) blocages.push('objectif invalide');
    if (c.objectifs.some((v,j,a)=>j>0 && (c.sens==='long'?v<=a[j-1]:v>=a[j-1]))) blocages.push('ordre des objectifs incohérent');

    // 1. Niveaux valides (entrée, stop, objectifs du bon côté et ordonnés)
    if (!Number.isFinite(entry) || !Number.isFinite(stop) || entry <= 0 || stop <= 0) {
      blocages.push('niveaux absents ou invalides');
    } else {
      const long = c.sens === 'long';
      if (long && stop >= entry) blocages.push('stop AU-DESSUS de l\'entrée (achat)');
      if (!long && stop <= entry) blocages.push('stop EN-DESSOUS de l\'entrée (vente)');

      // TP1 obligatoire pour toute exécution, indépendamment du seuil RR
      if (!Number.isFinite(target1)) {
        blocages.push('objectif 1 absent : exécution refusée sans cible');
      } else {
        if (long && target1 <= entry) blocages.push('objectif 1 du mauvais côté (achat)');
        if (!long && target1 >= entry) blocages.push('objectif 1 du mauvais côté (vente)');
      }

      if (!Number.isFinite(target2)) blocages.push('objectif 2 absent ou invalide : plan incomplet');
      if (Number.isFinite(target2) && long && target2 <= entry) blocages.push('objectif 2 du mauvais côté (achat)');
      if (Number.isFinite(target2) && !long && target2 >= entry) blocages.push('objectif 2 du mauvais côté (vente)');
      if (Number.isFinite(target1) && Number.isFinite(target2)) {
        if (long && target2 <= target1) blocages.push('objectif 2 doit être supérieur à objectif 1 (achat)');
        if (!long && target2 >= target1) blocages.push('objectif 2 doit être inférieur à objectif 1 (vente)');
      }
    }

    // 2. RR minimum recalculé exclusivement sur les niveaux normalisés réels.
    // L'ancien s.rr hérité ne peut JAMAIS remplacer un calcul sur les niveaux définitifs.
    const rrCalcule = (Number.isFinite(entry) && Number.isFinite(stop) && Number.isFinite(target1) && Math.abs(entry - stop) > 0)
      ? Math.abs(target1 - entry) / Math.abs(entry - stop)
      : null;
    const rr = rrCalcule;
    if (rr === null || !Number.isFinite(rr)) {
      blocages.push('RR indéterminable sur les niveaux normalisés : exécution refusée');
    } else if (rrMin > 0 && rr < rrMin) {
      blocages.push(`RR ${rr.toFixed(2)} < ${rrMin} minimum`);
    }

    // 3. Frais de transaction (plafond de coût)
    if (verifierFrais && Number.isFinite(entry) && Number.isFinite(stop)) {
      const verdictFrais = Frais.plafondCout(entry, stop, meta.symbol, null, options.frais);
      if (verdictFrais && !verdictFrais.ok) {
        blocages.push(`coût trop élevé : ${verdictFrais.raison} (part ${verdictFrais.part.toFixed(1)}% > ${verdictFrais.partMax.toFixed(1)}%)`);
        s.ecarteFrais = verdictFrais;
      }
      // Coût JAMAIS renseigné : ce n'est pas « gratuit ». En mode strict (ou imposé par l'environnement),
      // on refuse d'exécuter ce qu'on ne sait pas chiffrer ; sinon on l'écrit.
      if (verdictFrais && verdictFrais.statut === 'COUT_INCONNU') {
        s.fraisNonVerifies = true;
        if (options.verifierFrais === 'strict' || process.env.FRAIS_STRICT === '1') {
          blocages.push(`frais NON VÉRIFIÉS : ${verdictFrais.raison} — exécution refusée en mode strict`);
        }
      }
    }

    // 4. Modèle (R attendu)
    if (verifierModele && s.modele && Number.isFinite(s.modele.rAttendu)) {
      const seuil = s.modele.seuil ?? 0;
      if (s.modele.rAttendu < seuil) {
        blocages.push(`R attendu ${s.modele.rAttendu} < seuil ${seuil} (modèle v${s.modele.version})`);
        s.ecarteModele = s.modele;
      }
    }

    if (blocages.length) {
      nonExecutables++;
      details.push({ source, nom, ok: false, blocages, sens: s.sens, force: s.force, rr });
    } else {
      executables++;
      executable = true;
      details.push({ source, nom, ok: true, blocages: [], sens: s.sens, force: s.force, rr, levels: { entry, stop, target1, target2, ...(target3 != null ? { target3 } : {}) } });
    }
  }

  return {
    ok: executables > 0,
    details,
    resume: `${executables} exécutable(s), ${nonExecutables} non exécutable(s)`,
    executables,
    nonExecutables
  };
}

/**
 * NIVEAU 5 — ARBITRAGE (décision finale)
 * Prend les signaux EXÉCUTABLES et rend UN verdict global :
 *   ACHAT      — au moins un exécutable long, aucun short exécutable contradictoire
 *   VENTE      — au moins un exécutable short, aucun long exécutable contradictoire
 *   ATTENTE    — exécutables des deux côtés (conflit), ou un seul côté mais force faible
 *   NO_TRADE   — aucun exécutable, ou bloqué par garde-fous
 */
function niveauArbitrage(signaux, meta, options = {}) {
  // Ce n'est pas redondant : le niveau d'exécution peut un jour être appelé
  // seul. L'arbitrage ne retient un signal que si les TROIS verdicts sont
  // acquis — validé, confirmé, exécutable.
  const executables = signaux.filter(s => s.executable === true
    && s.confirme !== false && s.valide !== false);
  // PRIORITY AUX STRATÉGIES UTILISATEUR :
  // Si des signaux exécutables proviennent d'une STRATÉGIE utilisateur, ils sont prioritaires
  // absolus sur les simples figures géométriques génériques (motifs, structure).
  // Une simple Pin bar ou un BOS générique ne doit JAMAIS écraser ou contredire une stratégie choisie par l'utilisateur.
  const stratsExecutables = executables.filter(s => s.source === 'strategie');
  const strategieStricte = options.strategieStricte === true || (options.strategieStricte !== false && Array.isArray(options.profils) && options.profils.some(Boolean));
  const pool = strategieStricte || stratsExecutables.length > 0 ? stratsExecutables : executables;

  const longs = pool.filter(s => s.sens === 'long' || s.direction === 'BUY');
  const shorts = pool.filter(s => s.sens === 'short' || s.direction === 'SELL');

  let decision = 'NO_TRADE';
  let raison = 'aucun signal exécutable';
  let signauxRetenus = [];
  let biais = 'neutre';
  /** Renseigné seulement quand achats ET ventes sont exécutables. */
  let conflit = null;

  if (longs.length > 0 && shorts.length === 0) {
    // Au moins un achat, aucune vente
    const meilleur = longs.sort((a, b) => (b.force || 0) - (a.force || 0))[0];
    decision = 'ACHAT';
    raison = `${longs.length} signal(s) d'achat exécutable(s), aucune vente — meilleur : ${meilleur.nom} (force ${(meilleur.force || 0).toFixed(2)})`;
    signauxRetenus = longs;
    biais = 'haussier';
  } else if (shorts.length > 0 && longs.length === 0) {
    // Au moins une vente, aucun achat
    const meilleur = shorts.sort((a, b) => (b.force || 0) - (a.force || 0))[0];
    decision = 'VENTE';
    raison = `${shorts.length} signal(s) de vente exécutable(s), aucun achat — meilleur : ${meilleur.nom} (force ${(meilleur.force || 0).toFixed(2)})`;
    signauxRetenus = shorts;
    biais = 'baissier';
  } else if (longs.length > 0 && shorts.length > 0) {
    // Conflit : les deux côtés ont des signaux exécutables
    const forceLongs = longs.reduce((a, b) => a + (b.force || 0), 0) / longs.length;
    const forceShorts = shorts.reduce((a, b) => a + (b.force || 0), 0) / shorts.length;
    const diff = Math.abs(forceLongs - forceShorts);

    // Le conflit est PUBLIÉ même quand l'arbitrage tranche : l'écran et les
    // alertes doivent pouvoir dire que deux stratégies se contredisaient.
    conflit = {
      achats: longs.length, ventes: shorts.length,
      forceAchats: +forceLongs.toFixed(2), forceVentes: +forceShorts.toFixed(2),
      ecart: +diff.toFixed(2), tranche: diff >= 0.15
    };
    if (diff < 0.15) {
      decision = 'ATTENTE';
      raison = `conflit : ${longs.length} achat(s) (force moy. ${forceLongs.toFixed(2)}) vs ${shorts.length} vente(s) (force moy. ${forceShorts.toFixed(2)}) — écart ${diff.toFixed(2)} < 0.15`;
      biais = 'partagé';
    } else if (forceLongs > forceShorts) {
      decision = 'ACHAT';
      const meilleur = longs.sort((a, b) => (b.force || 0) - (a.force || 0))[0];
      raison = `achat l'emporte (force moy. ${forceLongs.toFixed(2)} vs ${forceShorts.toFixed(2)}) — ${meilleur.nom}`;
      signauxRetenus = longs;
      biais = 'haussier';
    } else {
      decision = 'VENTE';
      const meilleur = shorts.sort((a, b) => (b.force || 0) - (a.force || 0))[0];
      raison = `vente l'emporte (force moy. ${forceShorts.toFixed(2)} vs ${forceLongs.toFixed(2)}) — ${meilleur.nom}`;
      signauxRetenus = shorts;
      biais = 'baissier';
    }
  } else {
    decision = 'NO_TRADE';
    raison = strategieStricte ? 'Aucune stratégie sélectionnée exécutable après tous les filtres' : 'aucun signal exécutable après tous les filtres';
    biais = 'neutre';
  }

  // Meilleur signal retenu (pour l'affichage entrée/SL/TP)
  let meilleurSignal = null;
  if (signauxRetenus.length) {
    meilleurSignal = signauxRetenus.sort((a, b) => {
      // Priorité : R attendu du modèle > force > RR
      const rA = (a.modele && Number.isFinite(a.modele.rAttendu)) ? a.modele.rAttendu : -999;
      const rB = (b.modele && Number.isFinite(b.modele.rAttendu)) ? b.modele.rAttendu : -999;
      if (rA !== rB) return rB - rA;
      return (b.force || 0) - (a.force || 0);
    })[0];
  }

  return {
    decision,
    raison,
    biais,
    // null quand un seul côté était exécutable. Sinon : qui disait quoi.
    conflit,
    signauxRetenus: signauxRetenus.map(s => ({
      id: s.id, nom: s.nom, source: s.source, sens: s.sens,
      direction: s.direction || (s.sens === 'long' ? 'BUY' : s.sens === 'short' ? 'SELL'
        : s.sens === 'neutre' ? 'NEUTRAL' : 'UNKNOWN'),
      force: s.force, rr: s.rr,
      status: s.statusFinal || s.status,
      entree: s.entree ?? s.levels?.entry,
      stop: s.stop ?? s.levels?.stop,
      objectifs: s.objectifs || [s.levels?.target1,s.levels?.target2].filter(Number.isFinite),
      levels:s.levels, at:s.at, conditions:s.conditions,
      modele:s.modele, structureContexte:s.structureContexte
    })),
    meilleurSignal: meilleurSignal ? {
      id: meilleurSignal.id,
      nom: meilleurSignal.nom,
      source: meilleurSignal.source,
      sens: meilleurSignal.sens,
      direction: meilleurSignal.direction || (meilleurSignal.sens === 'long' ? 'BUY'
        : meilleurSignal.sens === 'short' ? 'SELL' : meilleurSignal.sens === 'neutre' ? 'NEUTRAL' : 'UNKNOWN'),
      force: meilleurSignal.force,
      // Le MARCHÉ doit suivre le signal jusqu'au contrôle de risque.
      // `Risque.verifierPrise` lit `trade.symbol` pour appliquer le plafond
      // d'exposition de l'instrument : sans lui, il retombait sur « ? » et le
      // plafond propre au marché (R_75, BTCUSDT, XAUUSD) n'était jamais vérifié.
      symbol: meta && meta.symbol ? meta.symbol : meilleurSignal.symbol,
      provider: meta && meta.provider ? meta.provider : meilleurSignal.provider,
      timeframe: meta && meta.timeframe ? meta.timeframe : meilleurSignal.timeframe,
      classe: meilleurSignal.classe || (meta && meta.classe) || null,
      // Publié : le statut APRÈS tous les filtres. La liste brute, elle, garde
      // le statut d'avant — c'est la source des divergences écran/journal.
      status: meilleurSignal.statusFinal || meilleurSignal.status,
      // Les niveaux existent sous DEUX formes dans le dépôt (levels.entry pour les
      // stratégies, entree/objectifs pour motifs et structure). On transporte les
      // deux : le garde-fou de risque et l'écran ne doivent pas dépendre du dialecte.
      levels: meilleurSignal.levels,
      entree: meilleurSignal.entree,
      stop: meilleurSignal.stop,
      objectifs: meilleurSignal.objectifs,
      rr: meilleurSignal.rr,
      modele: meilleurSignal.modele,
      structureContexte: meilleurSignal.structureContexte
    } : null,
    comptes: {
      total: signaux.length,
      detection: signaux.length,
      validation: signaux.filter(s => s.valide).length,
      confirmation: signaux.filter(s => s.confirme).length,
      execution: executables.length,
      arbitrage: signauxRetenus.length
    }
  };
}

/**
 * NIVEAU 6 — RISQUE (garde-fou de compte)
 *
 * Le moteur de risque (`risk/risque`, six plafonds) existait mais n'était appelé
 * qu'à l'INSCRIPTION au journal, donc APRÈS l'affichage. Mesuré : une décision
 * « VENTE, 1 exécutable » était publiée avec un compte en perte de 9 % pour un
 * plafond de 3 %.
 *
 * Fonction PURE : elle ne touche pas à l'arbitrage, elle rend ce qu'il faut
 * appliquer. `etat.consulte === false` signifie « aucun état de compte fourni »,
 * jamais « risque validé ».
 */
function niveauRisque(arbitrage, options = {}) {
  const etat = { consulte: false, ok: null, refus: [] };

  const hasAccountState = Boolean(options.compte && typeof options.compte === 'object');
  if (options.killSwitch === true || hasAccountState) {
    const c = options.compte || {};
    const guard = evaluateRiskGuard({
      mode: c.contract ? 'broker_execution' : 'manual_journal',
      killSwitch: Boolean(options.killSwitch || c.killSwitch),
      dataFresh: options.dataFresh !== false,
      contract: c.contract || null,
      openPositionsCount: Array.isArray(c.positions) ? c.positions.length : (Number(c.openPositionsCount) || 0),
      maxOpenPositions: Number.isFinite(c.maxOpenPositions) ? c.maxOpenPositions : 20,
      dailyPnlPct: Number.isFinite(c.dailyPnlPct) ? c.dailyPnlPct : 0,
      maxDailyLossPct: Number.isFinite(c.maxDailyLossPct) ? c.maxDailyLossPct : 3,
      weeklyPnlPct: Number.isFinite(c.weeklyPnlPct) ? c.weeklyPnlPct : 0,
      maxWeeklyLossPct: Number.isFinite(c.maxWeeklyLossPct) ? c.maxWeeklyLossPct : 6,
      consecutiveLosses: Number(c.consecutiveLosses) || 0,
      maxConsecutiveLosses: Number.isFinite(c.maxConsecutiveLosses) ? c.maxConsecutiveLosses : 3,
      cooldownUntilMs: Number(c.cooldownUntilMs) || 0
    });
    if (!guard.allowed) {
      const motif = guard.blocks.join(' ; ');
      return {
        etat: { consulte: true, ok: false, verifie: true, refus: guard.blocks, motif },
        decision: 'NO_TRADE',
        raison: motif
      };
    }
  }

  if (arbitrage.decision !== 'ACHAT' && arbitrage.decision !== 'VENTE') {
    // Pas de trade à soumettre ≠ pas d'état de compte. L'écran affichait
    // « aucun état de compte fourni » alors que le compte était fourni : il n'y
    // avait simplement rien à contrôler. On nomme la vraie raison.
    return { etat: { ...etat, motif: `aucun trade à soumettre au risque (décision ${arbitrage.decision})` },
      decision: null };
  }

  if (typeof options.verificateurRisque !== 'function') {
    if (options.exigerVerificateurRisque === true) {
      return {
        etat: { consulte: false, ok: false, verifie: false, refus: ['vérificateur de risque absent'] },
        decision: 'ATTENTE',
        raison: "Risque NON vérifié : aucun vérificateur de risque fourni au moteur — décision suspendue"
      };
    }
    return { etat: { ...etat, motif: 'aucun vérificateur de risque fourni' }, decision: null };
  }

  const c = arbitrage.meilleurSignal
    ? Contrat.normaliser(arbitrage.meilleurSignal, { source: 'verdict' }) : null;
  try {
    const v = options.verificateurRisque(c || {});
    if (!v || typeof v !== 'object') {
      // Réponse inexploitable : ce n'est pas une autorisation.
      return {
        etat: { consulte: true, ok: false, verifie: false, refus: [], erreur: 'réponse vide' },
        decision: 'ATTENTE',
        raison: "Risque NON vérifié : le vérificateur n'a rien renvoyé — aucune exécution autorisée"
      };
    }
    // Exigence stricte : v.ok === true obligatoire
    if (v.ok !== true) {
      const refus = v.refus || [v.raison].filter(Boolean);
      return {
        etat: { consulte: true, ok: false, verifie: true, refus },
        decision: 'ATTENTE',
        raison: 'Risque refusé : ' + (refus.join(' · ') || 'plafond atteint ou autorisation non explicite')
      };
    }
    return { etat: { consulte: true, ok: true, verifie: true, refus: [] }, decision: null };
  } catch (e) {
    // Un vérificateur en panne ne peut pas AUTORISER. Avant, il renvoyait
    // `decision: null` : la décision ACHAT/VENTE survivait à un contrôle de
    // risque qui avait échoué. Trois états distincts désormais : validé,
    // refusé, NON VÉRIFIÉ — et seul le premier laisse exécuter.
    return {
      etat: { consulte: true, ok: null, verifie: false, refus: [], erreur: e.message },
      decision: 'ATTENTE',
      raison: 'Risque NON vérifié (' + e.message + ') — aucune exécution autorisée'
    };
  }
}

/**
 * PIPELINE COMPLET — point d'entrée unique
 * Prend la sortie de detecterTout() et renvoie le verdict global + traçabilité
 */
function decider(candles, meta, options = {}) {
  const contexte=options.contexteMarche;
  if(contexte&&contexte.ok!==true){
    const raison=(contexte.refus||[]).join(' · ')||'Contexte marché non vérifié';
    return {decision:'NO_TRADE',raison,biais:'neutre',signal:null,signaux:[],signauxRetenus:[],contexteMarche:contexte,risque:{consulte:false,ok:false},arbitrage:{decision:'NO_TRADE',raison,signauxRetenus:[]}};
  }
  // Garde-fou temporel de session : si la vérification de session est demandée (ou en direct),
  // refuser toute prise sur un marché fermé (ex: Forex le week-end, métaux en pause).
  if ((options.verifierSession === true || (meta && meta.verifierSession === true)) && meta && meta.symbol) {
    try {
      const Sessions = require('../temporal/sessions');
      // Résolution robuste de l'horodatage : date, time, epoch, t (utilisé dans le rejeu), ou Date.now()
      let horodatage = options.date || options.time || (meta && (meta.date || meta.time || meta.at));
      if (!horodatage && candles && candles.length) {
        const derniere = candles[candles.length - 1];
        horodatage = derniere.t || derniere.time || (derniere.epoch ? derniere.epoch * 1000 : null) || derniere.timestamp;
      }
      if (!horodatage) horodatage = Date.now();
      const session = Sessions.statutMarche(meta.symbol, horodatage);
      if (session && !session.ouvert) {
        return {
          decision: 'NO_TRADE',
          raison: `Marché fermé : ${session.raison}`,
          biais: 'neutre',
          statutSession: session,
          detection: { ok: false, details: [], resume: `Session fermée (${session.statut})` },
          validation: { ok: false, details: [], resume: 'Session fermée' },
          confirmation: { ok: false, details: [] },
          execution: { ok: false, details: [] },
          arbitrage: { decision: 'NO_TRADE', raison: `Marché fermé : ${session.raison}`, biais: 'neutre', signauxRetenus: [] },
          risque: { etat: { consulte: false, motif: 'marché fermé' } },
          traçabilite: { detection: 0, validation: 0, confirmation: 0, execution: 0, arbitrage: 'NO_TRADE', risque: 'ignore' }
        };
      }
    } catch { /* session non-bloquante si indisponible */ }
  }

  // Garde-fou cognitif : consignes et contraintes permanentes enregistrées par l'utilisateur
  if (options.ignorerPreferences !== true && meta && meta.symbol) {
    try {
      const Prefs = require('../memoire/preferences');
      const last = candles?.[candles.length - 1];
      const horodatage = options.date ?? last?.t ?? last?.time ?? (Number.isFinite(last?.epoch) ? last.epoch * 1000 : Date.now());
      const d = new Date(horodatage);
      if (!Number.isFinite(d.getTime())) throw new Error('Horodatage des contraintes invalide');
      const jour = new Date(d.getTime() + 3600000).getUTCDay(); // Kinshasa UTC+1
      const contraintes = options.contraintes || (typeof Prefs.obtenirContraintesActivesSync === 'function' ? Prefs.obtenirContraintesActivesSync() : null);

      if (contraintes) {
        if (contraintes.symbolesInterdits && [...contraintes.symbolesInterdits].some(sym => String(sym).toUpperCase().replace(/^FRX/, '') === String(meta.symbol).toUpperCase().replace(/^FRX/, ''))) {
          return {
            decision: 'NO_TRADE',
            raison: `Consigne permanente utilisateur : trading interdit sur ${meta.symbol.toUpperCase()}`,
            biais: 'neutre',
            consigneBloquante: true,
            detection: { ok: false, details: [], resume: `Symbole ${meta.symbol} interdit par consigne permanente` },
            validation: { ok: false, details: [], resume: 'Interdiction utilisateur' },
            confirmation: { ok: false, details: [] },
            execution: { ok: false, details: [] },
            arbitrage: { decision: 'NO_TRADE', raison: `Interdit par consigne permanente sur ${meta.symbol}`, biais: 'neutre', signauxRetenus: [] },
            risque: { etat: { consulte: false, motif: 'symbole exclu par consigne' } },
            traçabilite: { detection: 0, validation: 0, confirmation: 0, execution: 0, arbitrage: 'NO_TRADE', risque: 'ignore' }
          };
        }

        if (Array.isArray(contraintes.joursInterdits) && contraintes.joursInterdits.includes(jour)) {
          const nomsJours = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
          return {
            decision: 'NO_TRADE',
            raison: `Consigne permanente utilisateur : trading interdit le ${nomsJours[jour]}`,
            biais: 'neutre',
            consigneBloquante: true,
            detection: { ok: false, details: [], resume: `Jour ${nomsJours[jour]} interdit par consigne permanente` },
            validation: { ok: false, details: [], resume: 'Interdiction utilisateur' },
            confirmation: { ok: false, details: [] },
            execution: { ok: false, details: [] },
            arbitrage: { decision: 'NO_TRADE', raison: `Interdit le ${nomsJours[jour]} par consigne permanente`, biais: 'neutre', signauxRetenus: [] },
            risque: { etat: { consulte: false, motif: 'jour exclu par consigne' } },
            traçabilite: { detection: 0, validation: 0, confirmation: 0, execution: 0, arbitrage: 'NO_TRADE', risque: 'ignore' }
          };
        }
      }
    } catch {
      return {
        decision: 'NO_TRADE', biais: 'neutre', raison: 'Mémoire des consignes indisponible ou non synchronisée', consigneBloquante: true,
        detection: {ok:false,details:[],resume:'Préférences non vérifiées'},
        validation: {ok:false,details:[],resume:'Préférences non vérifiées'},
        confirmation: {ok:false,details:[]}, execution: {ok:false,details:[]},
        arbitrage: {decision:'NO_TRADE',raison:'Préférences non vérifiées',biais:'neutre',signauxRetenus:[]},
        risque: {etat:{consulte:false,motif:'préférences non vérifiées'}},
        traçabilite: {detection:0,validation:0,confirmation:0,execution:0,arbitrage:'NO_TRADE',risque:'ignore'}
      };
    }
  }

  // 0. On récupère TOUS les signaux (stratégies + motifs + structure)
  const multi = require('./signaux').detecterTout(candles, meta, options);
  const signaux = multi.signaux || [];

  // Enrichir chaque signal avec les infos nécessaires aux niveaux suivants
  const signauxEnrichis = signaux.map(s => ({
    ...s,
    // Pour niveauValidation
    filtres: s.filtres || [],
    filtresExiges: s.filtresExiges || [],
    obligatoires: s.obligatoires || [],
    reglesPour: s.reglesPour || [],
    reglesConcordantes: s.reglesConcordantes || [],
    // Pour niveauConfirmation
    confirmations: s.confirmations || 0,
    seuils: s.seuils || {},
    confluence: confluencePourSignal(s,options) || null,
    contradiction: s.contradiction || null,
    structureContexte: s.structureContexte || null,
    // Pour niveauExecution
    levels: s.levels || null,
    rr: s.rr || null,
    ecartesFrais: s.ecarteFrais || null,
    modele: s.modele || null
  }));

  // Pipeline des 5 niveaux
  const detection = niveauDetection(signauxEnrichis);
  const validation = niveauValidation(signauxEnrichis, options);
  // Le niveau 3 reçoit le verdict du niveau 2. Sans cette transmission, une
  // validation pouvait déclarer un signal non valide sans que la confirmation
  // en tienne compte : la chaîne détection → validation → confirmation était
  // rompue, et seul l'arbitrage décidait, sur `executable` seul.
  const confirmation = niveauConfirmation(
    signauxEnrichis.map((s, i) => ({ ...s, valide: validation.details[i]?.ok })), options);
  // Le niveau 4 reçoit le verdict du niveau 3 : sans cette transmission, il
  // jugeait des signaux que la confirmation venait de rejeter.
  const execution = niveauExecution(
    signauxEnrichis.map((s, i) => ({ ...s, confirme: confirmation.details[i]?.ok })),
    meta, options
  );
  const arbitrage = niveauArbitrage(
    signauxEnrichis.map((s, i) => ({
      ...s,
      valide: validation.details[i]?.ok,
      confirme: confirmation.details[i]?.ok,
      status: confirmation.details[i]?.statusFinal || s.status,
      executable: execution.details[i]?.ok
    })),
    meta,
    options
  );

  // 6. RISQUE — garde-fou de COMPTE (niveau pur, appliqué ici)
  const garde = niveauRisque(arbitrage, options);
  if (garde.decision) {
    arbitrage.decision = garde.decision;
    arbitrage.raison = garde.raison;
  }
  const risque = garde.etat;

  // Verdict final unifié
  const verdict = {
    // Décision finale
    decision: arbitrage.decision,           // ACHAT | VENTE | ATTENTE | NO_TRADE
    raison: arbitrage.raison,
    // Garde-fou de compte : consulte=false signifie « aucun état de compte fourni »,
    // jamais « risque validé ». L'écran doit pouvoir le dire.
    risque,
    biais: arbitrage.biais,
    // Deux informations distinctes pour l'affichage : la direction vient des
    // signaux, la décision vient de la chaîne de validation.
    direction: arbitrage.decision === 'ACHAT' ? 'BUY'
      : arbitrage.decision === 'VENTE' ? 'SELL'
      : arbitrage.decision === 'NO_TRADE' ? 'NEUTRAL' : 'NEUTRAL',
    conflit: arbitrage.conflit || null,

    // Meilleur signal pour exécution
    signal: arbitrage.meilleurSignal,

    // Tous les signaux classés (pour l'affichage liste — y compris les rejetés,
    // avec leur motif dans la trace).
    signaux: multi.signaux,

    // Ceux qui ont passé les SIX niveaux, avec leur statut final. C'est cette
    // liste, et elle seule, que le journal et le flux doivent consommer : la
    // liste brute contient des signaux « confirme » d'avant les filtres.
    // L'autorisation d'exécution sur chaque signal retenu dépend strictement du risque.
    signauxRetenus: (arbitrage.signauxRetenus || []).map(x => ({
      ...x,
      statusFinal: x.status,
      executable: (arbitrage.decision === 'ACHAT' || arbitrage.decision === 'VENTE') && (risque.ok === true || options.sansRisqueCompte === true)
    })),
    idsRetenus: (arbitrage.signauxRetenus || []).map(x => x.id || x.nom),
    synthese: {
      ...multi.synthese,
      confirmes: confirmation.confirmes,
      aSurveiller: confirmation.surveiller
    },

    // Contexte de marché (carte)
    carte: multi.carte,
    contexteMarche:contexte||null,

    // Traçabilité complète niveau par niveau
    trace: {
      // Les COMPTEURS voyagent avec la trace : sans eux, un consommateur qui
      // veut « 3 / 17 » doit recompter `details`, et finit par afficher
      // « undefined / 17 » quand il cherche un champ qui n'existe pas.
      detection: {
        ok: detection.ok, resume: detection.resume, details: detection.details,
        total: (detection.details || []).length
      },
      validation: {
        ok: validation.ok, resume: validation.resume, details: validation.details,
        valides: validation.valides, bloques: validation.bloques,
        total: (validation.details || []).length
      },
      confirmation: {
        ok: confirmation.ok, resume: confirmation.resume, details: confirmation.details,
        confirmes: confirmation.confirmes, surveiller: confirmation.surveiller,
        nonConfirmes: confirmation.nonConfirmes,
        total: (confirmation.details || []).length
      },
      execution: {
        ok: execution.ok, resume: execution.resume, details: execution.details,
        executables: execution.executables, nonExecutables: execution.nonExecutables,
        total: (execution.details || []).length
      },
      arbitrage: { decision: arbitrage.decision, raison: arbitrage.raison, biais: arbitrage.biais,
        conflit: arbitrage.conflit || null, comptes: arbitrage.comptes },
      risque: { consulte: risque.consulte, ok: risque.ok, refus: risque.refus, motif: risque.motif || null }
    },

    // Métadonnées
    at: multi.at,
    symbol: multi.symbol,
    timeframe: multi.timeframe,
    price: multi.price,
    atr: multi.atr,
    options: {
      exigerAlignement: options.exigerAlignement !== false,
      refuserDesaccord: options.refuserDesaccord !== false,
      refuserContreTendance: options.refuserContreTendance !== false,
      rrMin: options.rrMin || 0,
      seuilAlignes: options.seuilAlignes || 2
    }
  };

  let smcZones = null;
  if (Array.isArray(candles) && candles.length > 0) {
    try {
      const smcOpts = { instrument: (meta && meta.symbol) || 'XAUUSD', timeframe: (meta && meta.timeframe) || '5m' };
      smcZones = {
        structure: detectStructure(candles, smcOpts),
        liquidity: detectLiquidity(candles, smcOpts),
        orderBlocks: detectOrderBlocks(candles, smcOpts),
        fvg: detectFVG(candles, smcOpts),
        premiumDiscount: computePremiumDiscount(candles, smcOpts)
      };
    } catch {
      smcZones = null;
    }
  }

  const closedCandles = Array.isArray(candles) ? candles.filter(c => c && c.closed !== false && Number.isFinite(Number(c.t))) : [];
  const last=closedCandles.at(-1);
  const step=require('../sources/market').TF_MS[meta?.timeframe];
  const lastBarTs=last&&Number.isFinite(step)?Number(last.t)+step:null;
  const sig = verdict.signal;
  const dir = sig?.direction === 'BUY' || verdict.decision === 'ACHAT'
    ? 'BUY'
    : (sig?.direction === 'SELL' || verdict.decision === 'VENTE' ? 'SELL' : null);
  const entry = sig?.levels?.entry ?? sig?.entree ?? null;
  const stopLoss = sig?.levels?.stop ?? sig?.stop ?? null;
  const tp1 = sig?.levels?.target1 ?? (Array.isArray(sig?.objectifs) ? sig.objectifs[0] : null) ?? null;
  const tp2 = sig?.levels?.target2 ?? (Array.isArray(sig?.objectifs) ? sig.objectifs[1] : null) ?? null;
  const tp3 = sig?.levels?.target3 ?? (Array.isArray(sig?.objectifs) ? sig.objectifs[2] : null) ?? null;
  const confirmedConditions = (verdict.signauxRetenus || []).map(x => x.nom || x.id).filter(Boolean);
  const missingConditions = (verdict.decision === 'ACHAT' || verdict.decision === 'VENTE')
    ? []
    : [verdict.raison || `Décision ${verdict.decision}`].filter(Boolean);

  verdict.smcZones = smcZones;
  verdict.canonicalSignal = createCanonicalSignal({
    instrument: (meta && meta.symbol) || 'XAUUSD',
    provider: (meta && meta.provider) || 'deriv',
    timeframe: (meta && meta.timeframe) || '5m',
    strategyId: sig?.id || 'decision-engine',
    strategyVersion:options.profils?.find(p=>'strat:'+p.id===sig?.id)?.version||null,
    bias: verdict.biais === 'haussier' ? 'BULLISH' : (verdict.biais === 'baissier' ? 'BEARISH' : 'NEUTRAL'),
    direction: dir,
    entry,
    stopLoss,
    tp1,
    tp2,
    tp3,
    // Aligné sur le défaut de validateLevels (signal-lifecycle) et sur la
    // politique de publication (alerts) : 1,5. L'ancien défaut « 1 » laissait
    // naître des BUY à R:R 1,0-1,4 que la publication refusait ensuite.
    minRR: options.rrMin > 0 ? options.rrMin : 1.5,
    barTimestamp: lastBarTs,
    timestamp:lastBarTs??Date.now(),
    confirmedConditions,
    missingConditions,
    dataQualityOk: options.dataFresh !== false && closedCandles.length > 0,
    riskDecision: {
      allowed: risque.ok === true || (options.sansRisqueCompte === true && risque.ok !== false),
      blocks: Array.isArray(risque.refus) && risque.refus.length ? risque.refus : (risque.motif ? [risque.motif] : ['Contrôle de risque serveur requis'])
    },
    macroBlocked: options.macroBlocked === true
  });

  if (options.fundamentalContext && typeof options.fundamentalContext === 'object') {
    const { alignmentFor } = require('../market-intelligence/fundamental-context');
    const alignment = alignmentFor(options.fundamentalContext.bias, verdict.biais);
    verdict.fundamentalContext = {
      ...options.fundamentalContext,
      alignment
    };
    const isDirectional = verdict.decision === 'ACHAT' || verdict.decision === 'VENTE';
    if (isDirectional && options.fundamentalContext.macroBlocked === true && options.reserverNews !== false) {
      verdict.decision = 'ATTENTE';
      verdict.raison = options.fundamentalContext.macroReason || 'Fenêtre macro/news à haut impact — exécution différée';
      verdict.canonicalSignal = { ...verdict.canonicalSignal, state: 'BLOCKED', executionPermission: false };
    } else if (
      isDirectional &&
      (options.exigerConfluenceFondamentale === true || options.fundamentalContext.enforceAlignment === true) &&
      alignment === 'COUNTER'
    ) {
      verdict.decision = 'ATTENTE';
      verdict.raison = `Biais fondamental/news (${options.fundamentalContext.bias}) opposé au setup technique`;
      verdict.canonicalSignal = { ...verdict.canonicalSignal, state: 'WAITING', executionPermission: false };
    } else if (isDirectional && alignment === 'ALIGNED') {
      verdict.newsAligned = true;
      verdict.raison = `${verdict.raison} · Confluence News/Macro ${options.fundamentalContext.bias} alignée (${verdict.decision})`;
    }
  }

  // IA autonome qui apprend — annotation ADVISORY du signal retenu.
  // Elle n'ouvre, ne bloque et ne dimensionne aucune position.
  try {
    verdict.apprentissage = ApprentissageModele.conseil(verdict.signal);
  } catch {
    verdict.apprentissage = { disponible: false, raison: 'apprentissage indisponible' };
  }

  return verdict;
}

/**
 * Version simplifiée pour le flux SSE — réutilise decider() mais format allégé
 */
function deciderStream(verdict) {
  if (!verdict) return { status: 'indisponible', direction: 'NEUTRE' };

  const smcSummary = verdict.smcZones ? {
    trend: verdict.smcZones.structure?.trend || null,
    fvgCount: Array.isArray(verdict.smcZones.fvg) ? verdict.smcZones.fvg.length : 0,
    obCount: Array.isArray(verdict.smcZones.orderBlocks) ? verdict.smcZones.orderBlocks.length : 0,
    zoneLabel: verdict.smcZones.premiumDiscount?.zoneLabel || null
  } : null;

  const s = verdict.signal;
  if (!s) {
    return {
      status: verdict.decision === 'ATTENTE' ? 'surveiller' : 'neutre',
      direction: verdict.biais === 'haussier' ? 'BUY' : verdict.biais === 'baissier' ? 'SELL' : 'NEUTRE',
      decision: verdict.decision,
      canonicalState: verdict.canonicalSignal?.state || null,
      smcSummary,
      raison: verdict.raison,
      force: 0,
      trace: verdict.trace
    };
  }

  return {
    status: verdict.decision === 'ACHAT' || verdict.decision === 'VENTE' ? 'confirme' : 'surveiller',
    direction: s.sens === 'long' ? 'BUY' : 'SELL',
    decision: verdict.decision,
    canonicalState: verdict.canonicalSignal?.state || null,
    smcSummary,
    raison: verdict.raison,
    force: s.force,
    levels: s.levels,
    rr: s.rr,
    modele: s.modele,
    structureContexte: s.structureContexte,
    trace: verdict.trace
  };
}

module.exports = {
  decider,
  deciderStream,
  niveauDetection,
  niveauValidation,
  niveauConfirmation,
  niveauExecution,
  niveauArbitrage
};