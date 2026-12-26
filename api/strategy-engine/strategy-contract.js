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
const TF_VALIDES = [...require('../core/timeframes').TIMEFRAMES, '1w'];
const PROVIDER_UNSUPPORTED_TFS = Object.freeze({
  deriv: new Set(['1w']),
  yahoo: new Set(['2h','8h'])
});
function checkProviderTfSupport(tf, provider = '') {
  const { tfCanonique } = require('./orchestrateur-tf');
  const canon = tfCanonique(tf) || String(tf || '').toLowerCase();
  const prov = String(provider || '').trim().toLowerCase();
  if (!TF_VALIDES.includes(canon)) return { supported: false, reason: `Unité inconnue « ${tf} »` };
  if(canon==='1w'){
    const capability=require('../core/timeframes').nativeWeeklyCapability(prov);
    if(!capability.nativeData)return {supported:false,reason:'Unité 1w : '+capability.reason,engineSupported:false};
    return {supported:false,tf:canon,provider:prov,engineSupported:false,nativeData:true,reason:'W1 : '+capability.reason};
  }
  if (prov && PROVIDER_UNSUPPORTED_TFS[prov]?.has(canon)) {
    return { supported: false, reason: `Unité ${canon.toUpperCase()} non disponible nativement sur ${prov}` };
  }
  return { supported: true, tf: canon, provider: prov || null };
}
const ROLE_ALIASES = {
  context: ['context', 'contexte'],
  reference: ['reference', 'ref'],
  structure: ['structure'],
  zones: ['zones', 'zone'],
  liquidity: ['liquidity', 'liquidite'],
  setup: ['setup'],
  confirmation: ['confirmation'],
  execution: ['execution', 'entree', 'trigger', 'declenchement'],
  refinement: ['refinement', 'affinement'],
  surveillance: ['surveillance', 'veille', 'tracking', 'suivi']
};

function normaliserUnites(tfs, options = {}) {
  const { tfCanonique, minutes } = require('./orchestrateur-tf');
  const isProfileObj = Boolean(tfs && typeof tfs === 'object' && !Array.isArray(tfs) && (tfs.profileHash || tfs.activeTimeframes || tfs.roles));
  const allowSharedRoles = Boolean(options.allowSharedRoles || isProfileObj);
  const srcTfs = isProfileObj && tfs.roles ? tfs.roles : tfs;
  const erreurs = [], timeframes = { context: [], confirmation: [], execution: [] };
  const seen = new Set();
  const nettoyer = (raw, role) => {
    const units = raw == null ? [] : Array.isArray(raw) ? raw : [raw];
    return units.map(entry => {
      const tf = tfCanonique(entry);
      if (!tf || !TF_VALIDES.includes(tf)) {
        erreurs.push(`timeframes.${role} : unité inconnue « ${String(entry)} »`); return null;
      }
      if (!allowSharedRoles && seen.has(tf)) erreurs.push(`timeframes : unité répétée « ${tf} »`);
      seen.add(tf);
      return tf;
    }).filter(Boolean);
  };
  if (Array.isArray(srcTfs)) {
    const units = nettoyer(srcTfs, 'legacy').sort((a,b) => minutes(b)-minutes(a));
    if (units.length >= 2) {
      timeframes.context = [units[0]];
      timeframes.confirmation = units.slice(1,-1);
    }
    timeframes.execution = units.length ? [units.at(-1)] : [];
  } else if (srcTfs && typeof srcTfs === 'object') {
    for (const [role,aliases] of Object.entries(ROLE_ALIASES)) {
      const found = aliases.filter(k=>Object.hasOwn(srcTfs,k));
      if (found.length > 1) erreurs.push(`timeframes.${role} : rôle déclaré plusieurs fois`);
      if (found.length && srcTfs[found[0]] != null) timeframes[role] = nettoyer(srcTfs[found[0]],role);
    }
    const unknown = Object.keys(srcTfs).filter(k=>!Object.values(ROLE_ALIASES).flat().includes(k));
    if(unknown.length) erreurs.push(`timeframes : rôle(s) inconnu(s) ${unknown.join(', ')}`);
  }
  const descending=['context','reference','structure','zones','setup','liquidity','confirmation','execution','refinement'].filter(role=>timeframes[role]?.length);
  for(let i=1;i<descending.length;i++){
    const h=descending[i-1], l=descending[i];
    const hMin = Math.min(...timeframes[h].map(minutes));
    const lMax = Math.max(...timeframes[l].map(minutes));
    if (allowSharedRoles ? hMin < lMax : hMin <= lMax)
      erreurs.push(`timeframes.${l} : doit utiliser des unités inférieures à ${h}`);
  }
  if (!timeframes.execution.length && allowSharedRoles) {
    if (timeframes.confirmation?.length) {
      timeframes.execution = [...timeframes.confirmation];
    } else if (timeframes.context?.length) {
      timeframes.execution = [timeframes.context[timeframes.context.length - 1]];
    }
  }
  if (!timeframes.execution.length) {
    erreurs.push("aucune unité de temps d'exécution exploitable");
  }
  return { timeframes, erreurs };
}

function fromStrategyTimeframeProfile(profile, { provider = '' } = {}) {
  if (!profile || typeof profile !== 'object') {
    return { valid: false, erreurs: ['Profil temporel requis'] };
  }
  const { timeframes, erreurs } = normaliserUnites(profile, { allowSharedRoles: true });
  const providerErrors = [];
  if (provider) {
    for (const tf of (profile.required || [])) {
      const chk = checkProviderTfSupport(tf, provider);
      if (!chk.supported) providerErrors.push(chk.reason);
    }
  }
  const allErrors = [...erreurs, ...providerErrors];
  return {
    valid: allErrors.length === 0,
    erreurs: allErrors,
    timeframes,
    required: profile.required || [],
    optional: profile.optional || [],
    excluded: profile.excluded || [],
    profileHash: profile.profileHash || null
  };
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
  if (MARKET_ALIASES.has(key)) return MARKET_ALIASES.get(key);
  if (CLASSES_CONNUES.includes(key) || v === '*' || v === 'synthetique:deriv' || v.startsWith('symbol:')) return v;
  const inferred = require('../core/knowledge-description').normaliserMarchesDeclares([v]);
  return inferred.length === 1 ? inferred[0] : v;
}
function symboleSynthetiqueDeriv(v) {
  const m=/^symbol:([a-z0-9_]{1,32}):deriv$/.exec(v);
  return m&&require('../market-intelligence/instrument-classifier').classifier(m[1],{provider:'deriv'}).classe==='synthetique'?m[1]:null;
}
function marcheConnu(v) {
  return v==='*'||CLASSES_CONNUES.includes(v)||v==='synthetique:deriv'||v==='symbol:xauusd'||v==='symbol:frxeurusd:deriv'||Boolean(symboleSynthetiqueDeriv(v));
}
function marcheCompatible(marches,{classe,symbol,symbole,provider,proxy}={}) {
  if (!Array.isArray(marches) || !marches.length || marches.some(m=>!marcheConnu(m))) return false;
  const sym=String(symbol??symbole??'').trim().toLowerCase();
  const source=String(provider??'').trim().toLowerCase();
  return marches.some(m=>m==='*'||m===classe||
    (m==='synthetique:deriv'&&classe==='synthetique'&&source==='deriv')||
    (classe==='synthetique'&&!proxy&&source==='deriv'&&symboleSynthetiqueDeriv(m)===sym)||
    (m==='symbol:frxeurusd:deriv'&&classe==='forex'&&!proxy&&source==='deriv'&&sym==='frxeurusd')||
    (m==='symbol:xauusd'&&classe==='metaux'&&!proxy&&
       (sym==='xauusd'||sym==='xau/usd'||(source==='deriv'&&sym==='frxxauusd'))));
}

function marchesDeclares(fiche) {
  const s = fiche?.structured;
  const m = fiche?.moteur;
  const complement = require('./fiches').complement(fiche?.id);
  const brut = [fiche?.supportedMarkets, fiche?.marches, m?.supportedMarkets, m?.marches, m?.markets,
    s?.supportedMarkets, s?.marches, s?.marchesDeclares, s?.rules?.marches, complement?.supportedMarkets]
    .find(v=>(Array.isArray(v) && v.length > 0) || (typeof v === 'string' && v.trim().length > 0));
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
      ...(typeof brut.description === 'string' && brut.description.trim() ? { description: brut.description.trim() } : {}),
      version: String(brut.version),
      ...(brut.ruleProvenance && typeof brut.ruleProvenance === 'object' ? { ruleProvenance: brut.ruleProvenance } : {}),
      supportedMarkets: [...new Set(marches)],
      ...(Array.isArray(brut.supportedProviders) ? { supportedProviders: [...new Set(brut.supportedProviders.map(p => String(p).trim().toLowerCase()).filter(Boolean))] } : {}),
      supportedRegimes: regimes === null ? null : [...new Set(regimes)],
      timeframes: tf,
      ...(etapes.roleStages ? { roleStages: etapes.roleStages } : {}),
      requiredConditions: [...new Set(requises)],
      optionalConditions: [...new Set(optionnelles)],
      ...(Array.isArray(brut.chronologicalSequence) ? { chronologicalSequence: brut.chronologicalSequence.filter(Boolean) } : {}),
      ...(Array.isArray(brut.entryConditions) ? { entryConditions: [...new Set(brut.entryConditions.filter(Boolean))] } : {}),
      ...(Array.isArray(brut.invalidationConditions) ? { invalidationConditions: [...new Set(brut.invalidationConditions.filter(Boolean))] } : {}),
      riskModel: { stopLoss: risque.stopLoss || null, takeProfit: risque.takeProfit || null, ...(Number.isFinite(risque.maxRiskPct) ? { maxRiskPct: risque.maxRiskPct } : {}) },
      ...(brut.exitRules && typeof brut.exitRules === 'object' ? { exitRules: brut.exitRules } : {}),
      ...(brut.executionAssumptions && typeof brut.executionAssumptions === 'object' ? { executionAssumptions: brut.executionAssumptions } : {}),
      ...(brut.qualificationCriteria && typeof brut.qualificationCriteria === 'object' ? { qualificationCriteria: brut.qualificationCriteria } : {}),
      parameters: brut.parameters && typeof brut.parameters === 'object' ? brut.parameters : {}
    } : null
  };
}

function canonicalSort(v) {
  if (Array.isArray(v)) return v.map(canonicalSort);
  if (v && typeof v === 'object') {
    return Object.keys(v).sort().reduce((acc, k) => {
      acc[k] = canonicalSort(v[k]);
      return acc;
    }, {});
  }
  return v;
}

function contractHash(fiche) {
  const crypto = require('node:crypto');
  return crypto.createHash('sha256').update(JSON.stringify(canonicalSort(fiche ?? null))).digest('hex');
}

function bumpPatchVersion(version = '1.0.0') {
  const parts = String(version).split('.').map(Number);
  if (parts.length !== 3 || parts.some(n => !Number.isInteger(n) || n < 0)) return '1.0.1';
  return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
}

const SIGNIFICANT_FIELDS = [
  'supportedMarkets', 'supportedProviders', 'supportedRegimes', 'timeframes',
  'roleStages', 'requiredConditions', 'optionalConditions', 'chronologicalSequence',
  'entryConditions', 'invalidationConditions', 'riskModel', 'exitRules',
  'executionAssumptions', 'qualificationCriteria', 'parameters'
];

function detectSignificantChange(prevFiche, nextFiche) {
  if (!prevFiche || !nextFiche) {
    return { changed: true, requiresRequalification: true, changedFields: ['contract'], newVersionSuggested: bumpPatchVersion(prevFiche?.version) };
  }
  const changedFields = [];
  for (const key of SIGNIFICANT_FIELDS) {
    const a = JSON.stringify(canonicalSort(prevFiche[key] ?? null));
    const b = JSON.stringify(canonicalSort(nextFiche[key] ?? null));
    if (a !== b) changedFields.push(key);
  }
  const changed = changedFields.length > 0;
  return {
    changed,
    requiresRequalification: changed,
    changedFields,
    newVersionSuggested: changed ? bumpPatchVersion(prevFiche.version) : String(prevFiche.version || '1.0.0'),
    previousHash: contractHash(prevFiche),
    nextHash: contractHash(nextFiche)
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

module.exports = { valider, compatibilite, filtrerParClasse, contractHash, detectSignificantChange, CLASSES_CONNUES, REGIMES_CONNUS, TF_VALIDES, marchesDeclares, marcheConnu, marcheCompatible, normaliserUnites, normaliserEtapes, checkProviderTfSupport, fromStrategyTimeframeProfile };
