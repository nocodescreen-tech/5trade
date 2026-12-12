/**
 * Strategy Engine — contrat d'une stratégie et contrôle de compatibilité.
 *
 * Une fiche de stratégie doit décrire une exécution, pas une intention. Ce module
 * valide la fiche (et le dit précisément quand elle est incomplète), puis vérifie
 * qu'elle peut réellement s'appliquer à un instrument, un régime et des unités de
 * temps donnés.
 *
 * Aucune fiche valide ne garantit une rentabilité : elle garantit seulement que
 * le moteur sait quoi exécuter.
 */

const CLASSES_CONNUES = ['forex', 'indices', 'metaux', 'energies', 'crypto', 'synthetique'];
const REGIMES_CONNUS = ['trending', 'ranging', 'volatil', 'faible volatilite', 'reversal'];
const TF_VALIDES = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'];
const ROLE_ALIASES = {
  context: ['context', 'contexte'], setup: ['setup'], confirmation: ['confirmation'],
  execution: ['execution', 'entree'], refinement: ['refinement', 'affinement'],
  surveillance: ['surveillance', 'veille'],
};

function normaliserUnites(tfs) {
  const { tfCanonique, minutes } = require('./orchestrateur-tf');
  const erreurs = [], timeframes = { context: [], confirmation: [], execution: [] };
  const seen = new Set();
  const nettoyer = (raw, role) => {
    const units = raw == null ? [] : Array.isArray(raw) ? raw : [raw];
    return units.map(entry => {
      const tf = tfCanonique(entry);
      if (!tf || !TF_VALIDES.includes(tf)) {
        erreurs.push(`timeframes.${role} : unité inconnue « ${String(entry)} »`); return null;
      }
      if (seen.has(tf)) erreurs.push(`timeframes : unité répétée « ${tf} »`);
      seen.add(tf);
      return tf;
    }).filter(Boolean);
  };
  if (Array.isArray(tfs)) {
    const units = nettoyer(tfs, 'legacy').sort((a,b) => minutes(b)-minutes(a));
    if (units.length >= 2) {
      timeframes.context = [units[0]];
      timeframes.confirmation = units.slice(1,-1);
    }
    timeframes.execution = units.length ? [units.at(-1)] : [];
  } else if (tfs && typeof tfs === 'object') {
    for (const [role,aliases] of Object.entries(ROLE_ALIASES)) {
      const found = aliases.filter(k=>Object.hasOwn(tfs,k));
      if (found.length > 1) erreurs.push(`timeframes.${role} : rôle déclaré plusieurs fois`);
      if (found.length) timeframes[role] = nettoyer(tfs[found[0]],role);
    }
    const unknown = Object.keys(tfs).filter(k=>!Object.values(ROLE_ALIASES).flat().includes(k));
    if(unknown.length) erreurs.push(`timeframes : rôle(s) inconnu(s) ${unknown.join(', ')}`);
  }
  const descending=['context','setup','confirmation','execution','refinement'].filter(role=>timeframes[role]?.length);
  for(let i=1;i<descending.length;i++){
    const h=descending[i-1], l=descending[i];
    if(Math.min(...timeframes[h].map(minutes))<=Math.max(...timeframes[l].map(minutes)))
      erreurs.push(`timeframes.${l} : doit utiliser des unités inférieures à ${h}`);
  }
  if (!timeframes.execution.length) erreurs.push("aucune unité de temps d'exécution exploitable");
  return { timeframes, erreurs };
}

// Exact scopes are kept in the immutable market list instead of widening
// XAUUSD to all metals or Deriv synthetics to every synthetic provider.
const MARKET_ALIASES = new Map([
  ['indices boursiers','indices'],
  ['indices synthetiques deriv','synthetique:deriv'],
  ['indice synthetique deriv','synthetique:deriv'],
  ['xauusd','symbol:xauusd'],
]);
function marcheCanonique(value) {
  const v=String(value??'').trim().toLowerCase();
  const key=v.normalize('NFD').replace(/\p{M}/gu,'').replace(/\s+/g,' ');
  return MARKET_ALIASES.get(key) || (CLASSES_CONNUES.includes(key)?key:v);
}
const SCOPE_EXACT=/^instrument:([a-z][a-z0-9-]{0,31}):([a-z0-9][a-z0-9_./-]{0,39})$/;
const scopeExact=v=>typeof v==='string'?SCOPE_EXACT.exec(v):null;
function marcheConnu(v) {
  return v==='*'||CLASSES_CONNUES.includes(v)||v==='synthetique:deriv'||v==='symbol:xauusd'||!!scopeExact(v);
}
function marcheCompatible(marches,{classe,symbol,symbole,provider,proxy}={}) {
  if (!Array.isArray(marches) || !marches.length || marches.some(m=>!marcheConnu(m))) return false;
  const sym=String(symbol??symbole??'').trim().toLowerCase();
  const source=String(provider??'').trim().toLowerCase();
  return marches.some(m=>{
    const exact=scopeExact(m);
    if(exact)return !proxy&&source===exact[1]&&sym===exact[2];
    return m==='*'||m===classe||
      (m==='synthetique:deriv'&&classe==='synthetique'&&source==='deriv')||
      (m==='symbol:xauusd'&&classe==='metaux'&&!proxy&&
         (sym==='xauusd'||sym==='xau/usd'||(source==='deriv'&&sym==='frxxauusd')));
  });
}

function marchesDeclares(fiche) {
  const s = fiche?.structured;
  const m = fiche?.moteur;
  const complement = require('./fiches').complement(fiche?.id);
  const brut = [fiche?.supportedMarkets, fiche?.marches, m?.supportedMarkets, m?.marches, m?.markets,
    s?.supportedMarkets, s?.marches, s?.marchesDeclares, s?.rules?.marches, complement?.supportedMarkets]
    .find(v=>Array.isArray(v) || typeof v === 'string');
  const vals=(Array.isArray(brut)?brut:brut?[brut]:[]).map(marcheCanonique).filter(Boolean);
  return [...new Set(vals)];
}

function normaliserEtapes(raw, declaredRules, timeframes) {
  if (raw == null) return { roleStages: undefined, erreurs: [] };
  const erreurs = [], roleStages = {};
  if (typeof raw !== 'object' || Array.isArray(raw))
    return { roleStages: undefined, erreurs: ['roleStages : objet requis'] };
  const nonVide = vals => Array.isArray(vals) && vals.length && vals.every(r => declaredRules.includes(r));
  for (const [role, stage] of Object.entries(raw)) {
    if (!['context','setup','confirmation','execution','refinement'].includes(role) ||
        !timeframes[role]?.length || !stage || typeof stage !== 'object' || Array.isArray(stage)) {
      erreurs.push(`roleStages.${role} : rôle inconnu, sans unité ou invalide`); continue;
    }
    if (role === 'context') {
      if (!['trend','range','reversal'].includes(stage.mode) || Object.keys(stage).some(k=>k!=='mode'))
        erreurs.push('roleStages.context : mode trend, range ou reversal requis');
      else roleStages.context = { mode: stage.mode };
      continue;
    }
    const regles = stage.regles, obligatoires = stage.obligatoires ?? [];
    if (!nonVide(regles) || !Array.isArray(obligatoires) || obligatoires.some(r=>!regles.includes(r))) {
      erreurs.push(`roleStages.${role} : règles non déclarées ou obligatoires non implémentées`); continue;
    }
    const options = {};
    if (Object.hasOwn(stage,'seuilRegles')) {
      if (!Number.isInteger(stage.seuilRegles) || stage.seuilRegles<1 || stage.seuilRegles>new Set(regles).size)
        erreurs.push(`roleStages.${role} : seuil de règles invalide`);
      else options.seuilRegles = stage.seuilRegles;
    }
    if (Object.hasOwn(stage,'seuilForce')) {
      if (!Number.isFinite(stage.seuilForce) || stage.seuilForce<0 || stage.seuilForce>1)
        erreurs.push(`roleStages.${role} : seuil de force invalide`);
      else options.seuilForce = stage.seuilForce;
    }
    if (Object.keys(stage).some(k=>!['regles','obligatoires','seuilRegles','seuilForce'].includes(k)))
      erreurs.push(`roleStages.${role} : champ inconnu`);
    roleStages[role] = {regles:[...new Set(regles)], obligatoires:[...new Set(obligatoires)], ...options};
  }
  return {roleStages, erreurs};
}

const VERSION = /^\d+\.\d+\.\d+$/;

/**
 * Valide et normalise une fiche de stratégie.
 * @returns {{ok:boolean, erreurs:string[], avertissements:string[], fiche:object|null}}
 */
function valider(brut) {
  const erreurs = [];
  const avertissements = [];
  if (!brut || typeof brut !== 'object') {
    return { ok: false, erreurs: ['fiche absente ou non objet'], avertissements, fiche: null };
  }

  if (!brut.id || typeof brut.id !== 'string') erreurs.push('id manquant');
  if (!brut.name || typeof brut.name !== 'string') erreurs.push('name manquant');
  if (!VERSION.test(String(brut.version || ''))) erreurs.push('version absente ou non semver (x.y.z)');

  // `marches` et `supportedMarkets` sont deux orthographes du même champ dans le
  // dépôt. N'en lire qu'une faisait ignorer la déclaration de la moitié des
  // fiches. Le joker « * » = « la fiche ne restreint pas son marché », ce qui est
  // une déclaration explicite, pas une compatibilité supposée.
  const marches = marchesDeclares(brut);
  if (!marches.length) {
    // Avertissement, pas erreur : la fiche reste enregistrable (brouillon), mais
    // aucun contrôle de compatibilité ne pourra la déclarer utilisable.
    avertissements.push('supportedMarkets vide : la stratégie ne sera compatible avec aucun marché');
  }
  for (const m of marches) {
    if (!marcheConnu(m)) erreurs.push(`marché inconnu « ${m} » (attendu : ${CLASSES_CONNUES.join(', ')})`);
  }

  const regimes = brut.supportedRegimes === undefined ? null : brut.supportedRegimes;
  if (regimes !== null) {
    if (!Array.isArray(regimes)) erreurs.push('supportedRegimes doit être un tableau');
    else for (const r of regimes) {
      if (!REGIMES_CONNUS.includes(r)) erreurs.push(`régime inconnu « ${r} »`);
    }
  } else {
    avertissements.push('supportedRegimes non déclaré : la stratégie sera évaluée sur tous les régimes');
  }

  // Le registre et le moteur interprètent la même répartition des rôles.
  const { timeframes: tf, erreurs: erreursTf } = normaliserUnites(brut.timeframes);
  erreurs.push(...erreursTf);

  // Conditions : le cœur de la fiche. Aucune condition obligatoire = aucun contrat.
  const requises = Array.isArray(brut.requiredConditions) ? brut.requiredConditions.filter(Boolean) : [];
  if (!requises.length) {
    erreurs.push('requiredConditions vide : sans condition obligatoire, la stratégie ne peut pas refuser un setup');
  }
  const optionnelles = Array.isArray(brut.optionalConditions) ? brut.optionalConditions.filter(Boolean) : [];
  const doublons = requises.filter(c => optionnelles.includes(c));
  if (doublons.length) erreurs.push(`condition(s) à la fois obligatoire(s) et optionnelle(s) : ${doublons.join(', ')}`);

  const etapes = normaliserEtapes(brut.roleStages, [...requises, ...optionnelles], tf);
  erreurs.push(...etapes.erreurs);

  const risque = brut.riskModel || {};
  if (!risque.stopLoss) avertissements.push('riskModel.stopLoss non déclaré');
  if (!risque.takeProfit) avertissements.push('riskModel.takeProfit non déclaré');

  const ok = erreurs.length === 0;
  return {
    ok, erreurs, avertissements,
    fiche: ok ? {
      id: brut.id,
      name: brut.name,
      version: String(brut.version),
      supportedMarkets: [...new Set(marches)],
      supportedRegimes: regimes === null ? null : [...new Set(regimes)],
      timeframes: tf,
      ...(etapes.roleStages ? { roleStages: etapes.roleStages } : {}),
      requiredConditions: [...new Set(requises)],
      optionalConditions: [...new Set(optionnelles)],
      riskModel: { stopLoss: risque.stopLoss || null, takeProfit: risque.takeProfit || null },
      parameters: brut.parameters && typeof brut.parameters === 'object' ? brut.parameters : {}
    } : null
  };
}

/**
 * Compatibilité d'une fiche validée avec un profil de marché.
 * @returns {{compatible:boolean, bloquants:string[], avertissements:string[]}}
 */
function compatibilite(fiche, profil) {
  const bloquants = [];
  const avertissements = [];
  if (!fiche) return { compatible: false, bloquants: ['fiche de stratégie invalide'], avertissements };
  if (!profil || !profil.instrument) return { compatible: false, bloquants: ['profil de marché absent'], avertissements };

  const { instrument, regime } = profil;

  // Marché : la classe doit être explicitement déclarée. Un indice synthétique
  // n'est pas « du forex » : il n'est accepté que s'il est nommé.
  if (!instrument.reconnu) {
    bloquants.push(`instrument non identifié (${instrument.symbole}) : aucun profil à confronter`);
  } else if (!marcheCompatible(marchesDeclares(fiche),{...instrument,provider:profil.provider??instrument.provider})) {
    bloquants.push(`marché « ${instrument.classe} » non déclaré par la stratégie (${fiche.supportedMarkets.join(', ')})`);
  }

  // Régime : s'il est déclaré et connu, il doit être dans la liste.
  if (fiche.supportedRegimes && fiche.supportedRegimes.length) {
    if (!regime || !regime.regime || regime.regime === 'UNKNOWN') {
      bloquants.push('régime non déterminable : impossible de vérifier la compatibilité');
    } else if (!fiche.supportedRegimes.includes(regime.regime)) {
      bloquants.push(`régime « ${regime.regime} » hors des régimes déclarés (${fiche.supportedRegimes.join(', ')})`);
    }
    if (regime && Number.isFinite(regime.confiance) && regime.confiance < 0.5) {
      avertissements.push(`confiance du régime faible (${regime.confiance})`);
    }
  }

  // Unités de temps : si le profil dit lesquelles sont disponibles, on vérifie.
  if (Array.isArray(profil.timeframesDisponibles) && profil.timeframesDisponibles.length) {
    const manquantes = [...new Set([
      ...(fiche.timeframes.context || []), ...(fiche.timeframes.setup || []),
      ...(fiche.timeframes.confirmation || []), ...(fiche.timeframes.execution || [])
    ])].filter(t => !profil.timeframesDisponibles.includes(t));
    if (manquantes.length) bloquants.push(`unité(s) de temps indisponible(s) : ${manquantes.join(', ')}`);
  }

  return { compatible: bloquants.length === 0, bloquants, avertissements };
}


/**
 * Filtre de compatibilité marché : confronte des fiches à la CLASSE réelle d'un
 * instrument. Une fiche qui ne déclare aucun marché n'est pas « compatible » :
 * elle est NON ÉVALUABLE. C'est la distinction qui empêche un mot-clé de faire
 * office de preuve.
 */
function filtrerParClasse(matched, symbole, meta = {}) {
  const { classifier } = require('../market-intelligence/instrument-classifier');
  const instrument = classifier(symbole, meta);

  const compatibles = [], refusees = [], nonDeclarees = [];
  for (const f of (matched || [])) {
    const declarees = marchesDeclares(f);
    if (!declarees.length) { nonDeclarees.push(f); continue; }
    if (!instrument.reconnu) { refusees.push({ ...f, raison: `instrument non identifié : ${symbole}` }); continue; }
    if (declarees.some(m=>!marcheConnu(m))) { refusees.push({ ...f, raison: `déclaration de marché invalide (${declarees.join(', ')})` }); continue; }
    if (marcheCompatible(declarees.filter(m=>m!=='*'),{...instrument,provider:meta.provider})) compatibles.push(f);
    // « * » : la fiche ne restreint pas son marché. Elle est compatible, mais on
    // le signale — ce n'est pas la même chose qu'un marché explicitement nommé.
    else if (declarees.includes('*')) compatibles.push({ ...f, marcheNonRestreint: true });
    else {
      refusees.push({
        ...f,
        raison: `marché « ${instrument.classe} » hors de ceux déclarés (${declarees.join(', ')})`
      });
    }
  }
  return { instrument, compatibles, refusees, nonDeclarees };
}

module.exports = { valider, compatibilite, filtrerParClasse, CLASSES_CONNUES, REGIMES_CONNUS, TF_VALIDES, marchesDeclares, marcheConnu, marcheCompatible, normaliserUnites, normaliserEtapes };
