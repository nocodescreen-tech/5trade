/**
 * 5trade — Apprentissage : ajusteur de seuils.
 *
 * Prend les candidats d'ajustement produits par les post-mortems et les
 * rejeux, applique les garde-fous anti-overfitting, propose une décision :
 *   - 'applique'        : promotion immédiate (rare)
 *   - 'shadow_3j'       : test en shadow run pendant 3 jours
 *   - 'reporte'         : pas assez de données
 *   - 'gele'            : dérive cumulée > 30% — revue humaine requise
 *   - 'rejete'          : delta trop grand ou incohérent
 *
 * Garde-fous :
 *   - delta max 5% par paramètre par jour
 *   - dérive cumulée max 30% par rapport à la valeur initiale (sinon gel)
 *   - au moins 20 trades sur 14j pour ajuster
 *   - expectancy 14j > 0 sinon retour aux seuils d'il y a 14j
 */

const fs = require('fs').promises;
const path = require('path');
const crypto = require('node:crypto');
async function writeAtomic(file,value){await fs.mkdir(path.dirname(file),{recursive:true});const tmp=file+'.'+crypto.randomUUID()+'.tmp';try{await fs.writeFile(tmp,JSON.stringify(value,null,2),{flag:'wx',mode:0o600});await fs.rename(tmp,file);}finally{await fs.unlink(tmp).catch(()=>{});}}
const mutable = key=>Object.hasOwn(seuilsParDefaut(),key)&&!['version','derniere_maj'].includes(key);

const LIMITES = {
  deltaMaxParParamParJour: 0.05,
  joursShadowRunAvantPromotion: 3,
  deviationMaxGel: 0.30,
  expectancyMin14j: 0,
  tradesMinPourAjustement: 20,
};

const SEUILS_FILE = () => path.join(process.env.DATA_DIR || './data', 'apprentissage', 'seuils.json');
const INITIAUX_FILE = () => path.join(process.env.DATA_DIR || './data', 'apprentissage', 'seuils-initiaux.json');

/**
 * Charge les seuils courants. Initialise avec les valeurs par défaut si absent.
 */
async function charger() {
  try {
    return JSON.parse(await fs.readFile(SEUILS_FILE(), 'utf8'));
  } catch (e) {
    if(e.code!=='ENOENT')throw new Error('Seuils illisibles : aucune réinitialisation automatique');
    const defaut = seuilsParDefaut();
    await fs.mkdir(path.dirname(SEUILS_FILE()), { recursive: true });
    await writeAtomic(INITIAUX_FILE(),defaut);
    await writeAtomic(SEUILS_FILE(),defaut);
    return defaut;
  }
}

function seuilsParDefaut() {
  return {
    rsi_m5_entree: 35,
    rsi_m5_sortie: 65,
    stop_atr: 1.0,
    tp1_atr: 1.27,
    tp2_atr: 2.0,
    // Objectifs en R — les VRAIS multiples utilisés par le générateur. Les deux
    // lignes `_atr` ci-dessus étaient des multiples d'ATR utilisés par l'ancien
    // rejeu factice ; elles restent pour ne pas casser les anciens journaux.
    tp1_r: 1.27,
    tp2_r: 2.0,
    trailing_atr: 1.5,
    invalidation_temporelle_minutes: 180,
    invalidation_seuil_r: 0.3,          // progrès en R exigé pour ne pas couper au délai
    force_minimale: 0.35,
    'biais.htf_required_count': 2,
    'killzones.asia.actif_en_range': true,
    'killzones.london.actif': true,
    'killzones.ny.actif': true,
    'spread.max_ratio_stop': 0.3,
    'execution.delai_max_secondes': 5,
    version: 1,
    derniere_maj: new Date().toISOString(),
  };
}

/**
 * Évalue un candidat d'ajustement.
 * @returns {Promise<{statut:string, raison?:string, valeur?:number, applicable_en?:number}>}
 */
async function proposer(parametre, valeurCandidate, preuve = {}) {
  const seuils = await charger();
  const valeurActuelle = seuils[parametre];
  if (!mutable(parametre) || valeurActuelle === undefined) {
    return { statut: 'rejete', raison: `paramètre inconnu : ${parametre}` };
  }
  if (!Number.isFinite(valeurActuelle) || !Number.isFinite(valeurCandidate) || valeurActuelle<=0 || valeurCandidate<=0 || valeurCandidate===valeurActuelle) {
    return { statut: 'rejete', raison: 'les deux valeurs doivent être numériques' };
  }

  // 1. Delta max par jour
  const delta = (valeurCandidate - valeurActuelle) / valeurActuelle;
  if (Math.abs(delta) > LIMITES.deltaMaxParParamParJour) {
    return {
      statut: 'rejete',
      raison: `delta ${(delta * 100).toFixed(1)}% > ${LIMITES.deltaMaxParParamParJour * 100}% max/jour`
    };
  }

  // 2. Dérive cumulée (vs valeur initiale)
  let initiaux;
  try { initiaux = JSON.parse(await fs.readFile(INITIAUX_FILE(), 'utf8')); }
  catch { return {statut:'reporte',raison:'référence initiale indisponible'}; }
  const valeurInitiale = initiaux[parametre];
  if (valeurInitiale !== undefined && typeof valeurInitiale === 'number') {
    const deviation = Math.abs((valeurCandidate - valeurInitiale) / valeurInitiale);
    if (deviation > LIMITES.deviationMaxGel) {
      return {
        statut: 'gele',
        raison: `dérive cumulée ${(deviation * 100).toFixed(1)}% > ${LIMITES.deviationMaxGel * 100}% — revue humaine requise`
      };
    }
  }

  const trades=preuve.trades??preuve.n;
  if(!Number.isInteger(trades)||trades<LIMITES.tradesMinPourAjustement)return {statut:'reporte',raison:'échantillon insuffisant'};
  const shadow=await enregistrerShadow(parametre,valeurCandidate,{...preuve,trades});
  return {
    shadow,
    statut: 'shadow_3j',
    valeur: valeurCandidate,
    applicable_en: LIMITES.joursShadowRunAvantPromotion * 24 * 3600 * 1000,
    raison: `delta ${(delta * 100).toFixed(1)}% valide, shadow run ${LIMITES.joursShadowRunAvantPromotion}j`
  };
}

/**
 * Ajustement d'un paramètre BASCULE (booléen) : couper une killzone, activer un
 * filtre. Le garde-fou en pourcentage ne s'applique pas à un booléen — le vrai
 * risque est de couper une séance sur trois trades. On exige donc le même
 * échantillon minimum que pour un seuil numérique, et on passe par un shadow
 * run de 3 jours avant promotion.
 *
 * @param {string} parametre
 * @param {boolean} valeurCandidate
 * @param {{trades:number}} [preuve]
 */
async function proposerBascule(parametre, valeurCandidate, preuve = {}) {
  const seuils = await charger();
  if (!mutable(parametre) || !Object.hasOwn(seuils,parametre)) {
    return { statut: 'rejete', raison: `paramètre inconnu : ${parametre}` };
  }
  if (typeof seuils[parametre] !== 'boolean') {
    return { statut: 'rejete', raison: `${parametre} n’est pas une bascule (valeur actuelle : ${JSON.stringify(seuils[parametre])})` };
  }
  if (typeof valeurCandidate !== 'boolean') {
    return { statut: 'rejete', raison: 'la valeur candidate doit être true ou false' };
  }
  if (seuils[parametre] === valeurCandidate) {
    return { statut: 'rejete', raison: `${parametre} vaut déjà ${valeurCandidate}` };
  }
  const trades = Number.isInteger(preuve.trades) ? preuve.trades : 0;
  if (trades < LIMITES.tradesMinPourAjustement) {
    return {
      statut: 'reporte',
      raison: `${trades} trade(s) < ${LIMITES.tradesMinPourAjustement} requis : pas d’ajustement sur un échantillon court`
    };
  }
  const entree = await enregistrerShadow(parametre, valeurCandidate, preuve);
  return {
    statut: 'shadow_3j',
    valeur: valeurCandidate,
    applicable_en: LIMITES.joursShadowRunAvantPromotion * 24 * 3600 * 1000,
    shadow: entree,
    raison: `${trades} trades, shadow run ${LIMITES.joursShadowRunAvantPromotion}j avant promotion`
  };
}

// ── Shadow runs : c'est ce qui manquait ──────────────────────────────────────
// `proposer()` renvoyait « shadow_3j » et rien n'enregistrait la candidature :
// le statut était un mot, pas un état. Rien n'était jamais promu, donc les
// seuils ne bougeaient jamais — l'apprentissage affichait un mécanisme éteint.
const SHADOW_FILE = () => path.join(process.env.DATA_DIR || './data', 'apprentissage', 'shadow.json');

async function lireShadow() {
  try {
    const j = JSON.parse(await fs.readFile(SHADOW_FILE(), 'utf8'));
    if(!Array.isArray(j.candidats))throw new Error('Registre des candidats invalide');
    return j;
  } catch(e) {
    if(e.code==='ENOENT')return { candidats: [] };
    throw new Error('Registre des candidats illisible');
  }
}

async function ecrireShadow(doc) {
  await fs.mkdir(path.dirname(SHADOW_FILE()), { recursive: true });
  await writeAtomic(SHADOW_FILE(),doc);
  return doc;
}

async function enregistrerShadow(parametre, valeur, preuve = {}) {
  const doc = await lireShadow();
  const maintenant = Date.now();
  const seuils=await charger();
  const existing=doc.candidats.find(c=>['shadow','attente_validation','reporte_shadow'].includes(c.statut)&&c.parametre===parametre&&c.valeur===valeur&&c.baselineVersion===seuils.version);
  if(existing)return existing;
  const entree = {
    id: `sh_${crypto.randomUUID()}`,
    baselineVersion:seuils.version,
    baselineValue:seuils[parametre],
    parametre,
    valeur,
    decide_at: new Date(maintenant).toISOString(),
    applicable_at: new Date(maintenant + LIMITES.joursShadowRunAvantPromotion * 24 * 3600 * 1000).toISOString(),
    preuve,
    statut: 'shadow'
  };
  doc.candidats.push(entree);
  await ecrireShadow(doc);
  return entree;
}

/** Liste des shadow runs (pour l'écran et le journal). */
async function shadowEnCours() {
  const doc = await lireShadow();
  const maintenant = Date.now();
  return doc.candidats.filter(c => ['shadow','attente_validation','reporte_shadow'].includes(c.statut));
}

/**
 * Promeut les candidatures arrivées à échéance SI la période a été positive.
 * Sinon, elle est abandonnée avec son motif — un shadow run qui échoue doit
 * laisser une trace, pas disparaître.
 *
 * @param {{expectancyR:number, trades:number}} bilan bilan de la période écoulée
 */
async function promouvoirEchues(bilan = {}) {
  const doc=await lireShadow(), decisions=[], now=Date.now();
  for(const c of doc.candidats){
    if(!['shadow','reporte_shadow'].includes(c.statut)||Date.parse(c.applicable_at)>now)continue;
    // Aggregate replay is not evidence of a candidate-versus-baseline improvement.
    c.statut='attente_validation';
    c.raison='Comparaison candidate/référence hors échantillon, frais connus et approbation indépendante requis';
    c.bilanContexte={expectancyR:Number.isFinite(bilan.expectancyR)?bilan.expectancyR:null,trades:Number.isInteger(bilan.trades)?bilan.trades:0};
    decisions.push({id:c.id,parametre:c.parametre,decision:c.statut,raison:c.raison});
  }
  if(decisions.length)await ecrireShadow(doc);
  return decisions;
}
async function listerCandidats(){return (await lireShadow()).candidats.slice().reverse();}


async function appliquer(parametre, nouvelleValeur) {
  const seuils = await charger();
  const ancien = seuils[parametre];
  if(!mutable(parametre)||typeof ancien!==typeof nouvelleValeur||(typeof ancien==='number'&&(!Number.isFinite(nouvelleValeur)||nouvelleValeur<=0)))return {ok:false,raison:'paramètre ou valeur non autorisé'};
  seuils[parametre] = nouvelleValeur;
  seuils.version = (seuils.version || 1) + 1;
  seuils.derniere_maj = new Date().toISOString();
  await writeAtomic(SEUILS_FILE(),seuils);
  return { ok: true, parametre, ancien, nouveau: nouvelleValeur, version: seuils.version };
}

/**
 * Retour en arrière de 14j si expectancy 14j < 0.
 */
async function retourArriere14j(snapshot14j) {
  if (!snapshot14j) return { ok: false, raison: 'snapshot requis' };
  const defaults=seuilsParDefaut();
  if(!snapshot14j||Object.keys(defaults).some(k=>!Object.hasOwn(snapshot14j,k)||typeof snapshot14j[k]!==typeof defaults[k]||(typeof defaults[k]==='number'&&!Number.isFinite(snapshot14j[k]))))return {ok:false,raison:'snapshot invalide'};
  await writeAtomic(SEUILS_FILE(),snapshot14j);
  return { ok: true, raison: 'retour aux seuils d\'il y a 14j' };
}

module.exports = {
  charger, proposer, proposerBascule, appliquer, retourArriere14j,
  promouvoirEchues, shadowEnCours, enregistrerShadow, listerCandidats,
  LIMITES, seuilsParDefaut
};
