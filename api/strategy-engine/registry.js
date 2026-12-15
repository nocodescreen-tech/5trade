/**
 * Strategy Engine — registre persistant des fiches de stratégie (schéma phase 2).
 *
 * Jusqu'ici le validateur existait mais personne ne conservait les fiches : une
 * trace d'évaluation ne pouvait donc pas prouver QUELLES règles avaient tourné.
 * Ce module enregistre les fiches dans `strategy_versions`, avec leur hash, et
 * refuse d'écraser une version existante par un contenu différent.
 *
 * Règle : on n'invente rien. Une stratégie qui ne déclare pas ses marchés ou ses
 * conditions est enregistrée en brouillon et signalée comme incomplète, jamais
 * complétée d'office.
 */

const crypto = require('crypto');
const DB = require('../core/db');
const { valider, marchesDeclares, normaliserUnites } = require('./strategy-contract');

const ETATS = ['brouillon', 'testee', 'validee', 'retiree'];

/** Empreinte stable d'une fiche (clés triées) : deux contenus identiques, un hash. */
function empreinte(fiche) {
  const trier = v => {
    if (Array.isArray(v)) return v.map(trier);
    if (v && typeof v === 'object') {
      return Object.keys(v).sort().reduce((a, k) => { a[k] = trier(v[k]); return a; }, {});
    }
    return v;
  };
  return crypto.createHash('sha256').update(JSON.stringify(trier(fiche ?? null))).digest('hex');
}

const disponible = async () => {
  const sql = DB.client();
  if (!sql) return false;
  try {
    const r = await sql`
      select count(*)::int as n from information_schema.tables
      where table_schema = 'public' and table_name = 'strategy_versions'`;
    return r[0] && r[0].n === 1;
  } catch { return false; }
};

/**
 * Enregistre une fiche validée.
 * @returns {Promise<{ok:boolean, etat?:'creee'|'identique'|'conflit', raison?:string, erreurs?:string[], avertissements?:string[]}>}
 */
async function enregistrer(ficheBrute, { etat = 'brouillon' } = {}) {
  const v = valider(ficheBrute);
  if (!v.ok) return { ok: false, raison: 'fiche invalide', erreurs: v.erreurs, avertissements: v.avertissements };
  if (!ETATS.includes(etat)) return { ok: false, raison: `état inconnu « ${etat} » (attendu : ${ETATS.join(', ')})` };
  if (etat !== 'brouillon' && etat !== 'retiree' && !v.fiche.supportedMarkets.length)
    return {ok:false, raison:'marché non déclaré : conserver la fiche en brouillon'};
  if (!(await disponible())) return { ok: false, raison: 'schéma phase 2 absent' };

  const fiche = v.fiche;
  const hash = empreinte(fiche);
  const sql = DB.client();
  try {
    const [existante] = await sql`
      select hash from strategy_versions
      where strategie_id = ${fiche.id} and version = ${fiche.version}`;
    if (existante) {
      if (existante.hash === hash) {
        return { ok: true, etat: 'identique', avertissements: v.avertissements };
      }
      // Une version publiée est immuable : on publie une nouvelle version.
      return { ok: false, etat: 'conflit',
        raison: `version ${fiche.version} déjà enregistrée avec un contenu différent : publiez une nouvelle version` };
    }
    const [inserted] = await sql`
      insert into strategy_versions (strategie_id, version, fiche, hash, etat)
      values (${fiche.id}, ${fiche.version}, ${sql.json(fiche)}, ${hash}, ${etat})
      on conflict (strategie_id, version) do nothing returning hash`;
    if (inserted) return { ok: true, etat: 'creee', avertissements: v.avertissements };
    const [winner] = await sql`
      select hash from strategy_versions where strategie_id = ${fiche.id} and version = ${fiche.version}`;
    if (winner?.hash === hash) return { ok: true, etat: 'identique', avertissements: v.avertissements };
    return { ok: false, etat: 'conflit', raison: `version ${fiche.version} déjà enregistrée avec un contenu différent : publiez une nouvelle version` };
  } catch (e) {
    return { ok: false, raison: e.message.slice(0, 160) };
  }
}

/** Dernière version enregistrée d'une stratégie (la plus haute sémantiquement). */
async function derniere(strategieId) {
  const sql = DB.client();
  if (!sql) return null;
  try {
    // Le tri était fait en SQL : `string_to_array(version, '.')::int[]` échoue
    // dès qu'une version porte un suffixe ('1.0.0-beta' → cast de '0-beta' en
    // int → erreur), et la fonction renvoyait alors `null` en silence, comme
    // s'il n'y avait aucune version. On lit les versions (quelques lignes par
    // stratégie) et on les compare avec la même règle que le reste du module.
    const lignes = await sql`
      select strategie_id, version, etat, hash, fiche, cree_le
      from strategy_versions where strategie_id = ${strategieId}`;
    if (!lignes.length) return null;
    return lignes.reduce((best, l) => (!best || comparerVersions(l.version, best.version) > 0 ? l : best), null);
  } catch { return null; }
}

async function dernieres(ids) {
  if(!ids.length)return new Map();
  const sql=DB.client();
  if(!sql)throw Error('Registre PostgreSQL indisponible');
  const rows=await sql`select strategie_id,version,etat,hash,fiche,cree_le from strategy_versions
    where strategie_id=any(${ids}::text[])`;
  const latest=new Map();
  for(const row of rows)if(!latest.has(row.strategie_id)||
    comparerVersions(row.version,latest.get(row.strategie_id).version)>0)latest.set(row.strategie_id,row);
  return latest;
}

/** Carte { strategieId: { version, etat } } de toutes les fiches enregistrées. */
async function carteVersions() {
  const sql = DB.client();
  if (!sql) return {};
  try {
    const lignes = await sql`select strategie_id, version, etat from strategy_versions`;
    const carte = {};
    for (const l of lignes) {
      const actuel = carte[l.strategie_id];
      // On garde la version la plus haute (comparaison numérique, pas alphabétique).
      if (!actuel || comparerVersions(l.version, actuel.version) > 0) {
        carte[l.strategie_id] = { version: l.version, etat: l.etat };
      }
    }
    return carte;
  } catch { return {}; }
}

/** Compare deux semver : > 0 si a est plus récente que b. */
function comparerVersions(a, b) {
  // Un suffixe de pré-version ('1.0.0-beta') donnait Number('0-beta') = NaN :
  // la comparaison renvoyait NaN, donc « ni plus récente ni plus ancienne », et
  // le tri gardait la première version lue au hasard. On sépare le cœur
  // numérique du suffixe : le cœur décide, et à cœur égal une version stable
  // ('1.0.0') passe devant une pré-version ('1.0.0-beta').
  const decouper = v => {
    const [coeur, ...reste] = String(v == null ? '' : v).trim().split('-');
    const chiffres = coeur.split('.').map(x => {
      const n = parseInt(x, 10);
      return Number.isFinite(n) ? n : 0;
    });
    return { chiffres, prerelease: reste.join('-') };
  };
  const x = decouper(a), y = decouper(b);
  const n = Math.max(x.chiffres.length, y.chiffres.length, 3);
  for (let i = 0; i < n; i++) {
    const dx = x.chiffres[i] || 0, dy = y.chiffres[i] || 0;
    if (dx !== dy) return dx - dy;
  }
  if (x.prerelease === y.prerelease) return 0;
  if (!x.prerelease) return 1;    // a stable > b pré-version
  if (!y.prerelease) return -1;
  return x.prerelease < y.prerelease ? -1 : 1;
}

/** Carte { strategieId: version } des versions validées — pour les traces. */
async function versionsValidees() {
  const sql = DB.client();
  if (!sql) return {};
  try {
    const lignes = await sql`
      select strategie_id, version from strategy_versions where etat in ('testee','validee')`;
    const versions=Object.create(null);
    for (const l of lignes) {
      if (!versions[l.strategie_id] || comparerVersions(l.version, versions[l.strategie_id])>0)
        versions[l.strategie_id]=l.version;
    }
    return Object.fromEntries(Object.entries(versions));
  } catch { return {}; }
}

/**
 * Construit une fiche à partir d'un document de la base (champ `moteur`).
 * Aucune valeur n'est inventée : ce qui n'est pas déclaré reste vide et sera
 * signalé par le validateur.
 */
function ficheDepuisDocument(doc, { version = '1.0.0', empreinteRuntime = false } = {}) {
  const m = (doc && doc.moteur) || {};
  // Complément écrit à la main (api/strategy-engine/fiches.js) : il prime sur le
  // moteur, et chaque valeur y est justifiée. Sans lui, on n'invente rien.
  const c = require('./fiches').complement(doc && doc.id) || {};
  const timeframes = m.timeframes ?? doc?.timeframes ?? doc?.structured?.rules?.timeframes;
  const {timeframes: normalized,erreurs} = normaliserUnites(timeframes);
  const regles = Array.isArray(c.regles) && c.regles.length ? c.regles
    : (Array.isArray(m.regles) ? m.regles : []);
  const requires = Array.isArray(c.requiredConditions) && c.requiredConditions.length
    ? c.requiredConditions
    : (Array.isArray(m.obligatoires) && m.obligatoires.length ? m.obligatoires
      : (regles.length===1 || m.seuilRegles===regles.length ? regles : []));
  const optional = Array.isArray(c.optionalConditions)
    ? c.optionalConditions
    : regles.filter(rule=>!requires.includes(rule));
  const roleStages=m.roleStages??doc?.roleStages;
  // A new contract exposes explicit runtime parameters. Older contracts keep
  // their immutable hash until an operator publishes a replacement version.
  const auditConfig=empreinteRuntime||normalized.setup?.length||normalized.refinement?.length||roleStages||doc?.version;
  const effective=auditConfig
    ? require('../engine/signals').normaliserMoteur({...m, regles, timeframes:erreurs.length?timeframes:normalized})
    : null;
  // Hash effective numeric defaults too: changing a default changes semantics
  // even if the strategy document did not repeat that value.
  const requiredCount=['context','setup','confirmation','execution'].reduce((n,k)=>n+(normalized[k]?.length||0),0);
  return {
    id: String(doc?.id || ''),
    name: String(doc?.title || doc?.id || ''),
    version: String(doc?.version || c.version || version),
    supportedMarkets: marchesDeclares(doc),
    supportedRegimes: doc?.supportedRegimes ?? doc?.regimes ?? m.regimes ?? doc?.structured?.supportedRegimes ?? c.supportedRegimes ?? null,
    timeframes: erreurs.length ? timeframes : normalized,
    ...(roleStages?{roleStages}:{}),
    requiredConditions: requires,
    optionalConditions: optional,
    riskModel: {
      stopLoss: Number.isFinite(m.atrStop) && m.atrStop>0 ? `atr x${m.atrStop}` : null,
      takeProfit: Number.isFinite(m.objectifR) && m.objectifR>0 ? `R ${m.objectifR}` : null
    },
    parameters: { seuilForce: c.seuilForce ?? effective?.seuilForce ?? m.seuilForce, seuilRegles: c.seuilRegles ?? effective?.seuilRegles ?? m.seuilRegles,
      style: m.style, justifications: c.justifications,
      ...(effective?{runtime:{filtres:effective.filtres,seuilAlignes:m.seuilAlignes??requiredCount,swingsWindow:effective.swingsWindow,
        toleranceLiquidite:effective.toleranceLiquidite,impulsion:effective.impulsion,atrStop:effective.atrStop,objectifR:m.objectifR??null}}:{}) }
  };
}

function verifierProfil(record, doc, profile) {
  if (!record) return {ok:false,raison:'aucune version enregistrée'};
  if (record.etat==='retiree') return {ok:false,raison:'version retirée'};
  const declared=valider(ficheDepuisDocument(doc,{version:record.version,empreinteRuntime:Boolean(record.fiche?.parameters?.runtime)}));
  if (!declared.ok || declared.fiche.version!==record.version || empreinte(declared.fiche)!==record.hash)
    return {ok:false,raison:'le contrat actuel ne correspond pas à la version immuable'};
  const f=declared.fiche;
  const eq=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every(x=>b.includes(x));
  if (!profile?.executable || !eq(profile.regles,[...f.requiredConditions,...f.optionalConditions]) ||
      !eq(profile.obligatoires || [],f.requiredConditions) ||
      !eq(profile.marches,f.supportedMarkets) ||
      !eq(profile.regimes??[],f.supportedRegimes??[]) ||
      empreinte(profile.timeframesDeclares)!==empreinte(f.timeframes) ||
      (f.roleStages && empreinte(profile.roleStages)!==empreinte(f.roleStages)) ||
      (Number.isFinite(f.parameters.seuilForce)&&profile.seuilForce!==f.parameters.seuilForce) ||
      (Number.isFinite(f.parameters.seuilRegles)&&profile.seuilRegles!==f.parameters.seuilRegles))
    return {ok:false,raison:'profil réellement évalué différent des unités, règles, marchés ou seuils enregistrés'};
  if (!f.parameters.runtime)
    return {ok:false,raison:'contrat ancien sans empreinte des paramètres de calcul : publier une nouvelle version'};
  const runtime=f.parameters.runtime;
  if (!eq(profile.filtres || [],runtime.filtres) ||
      (Number.isFinite(runtime.seuilAlignes)&&profile.seuilAlignes!==runtime.seuilAlignes) ||
      ['swingsWindow','toleranceLiquidite','impulsion','atrStop'].some(k=>Number.isFinite(runtime[k])&&profile.parametres?.[k]!==runtime[k]))
    return {ok:false,raison:'paramètres de calcul réellement utilisés différents du contrat enregistré'};
  return {ok:true,version:record.version,etat:record.etat,publication:record.etat==='validee',hash:record.hash};
}

/**
 * Enregistre toutes les stratégies exécutables d'une liste de documents.
 * @returns {Promise<{disponible:boolean, enregistrees:number, identiques:number,
 *                    refusees:Array<{id, raison, erreurs?}>, avertissements:object}>}
 */
async function synchroniser(documents, options = {}) {
  const rapport = { disponible: false, enregistrees: 0, identiques: 0, refusees: [], aCompleter: [], avertissements: {} };
  if (!(await disponible())) { rapport.raison = 'schéma phase 2 absent'; return rapport; }
  rapport.disponible = true;
  for (const doc of (documents || [])) {
    if (!doc || !doc.id || !doc.moteur) continue;   // documentaires : rien à exécuter
    if (doc.actif===false) {
      const p=require('./monitoring-profile').profilDeclare(doc,require('../engine/signals').profilDepuisStrategie);
      rapport.aCompleter.push({id:doc.id,marches:p.marches,blocages:p.manquants,nonImplementees:p.nonImplementees});
      continue; // preserve the user's draft, do not treat it as a registry error or promote it
    }
    const fiche = ficheDepuisDocument(doc, options);
    const r = await enregistrer(fiche, { etat: options.etat || 'brouillon' });
    if (r.ok && r.etat === 'creee') rapport.enregistrees++;
    else if (r.ok && r.etat === 'identique') rapport.identiques++;
    else rapport.refusees.push({ id: doc.id, raison: r.raison, erreurs: r.erreurs });
    if (r.avertissements && r.avertissements.length) rapport.avertissements[doc.id] = r.avertissements;
  }
  return rapport;
}

module.exports = {
  enregistrer, derniere, dernieres, versionsValidees, carteVersions, comparerVersions, synchroniser,
  ficheDepuisDocument, verifierProfil, empreinte, disponible, ETATS
};
