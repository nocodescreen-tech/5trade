/**
 * 5trade — JOURNAL DES SIGNAUX.
 *
 * Le problème résolu : un signal s'affichait, puis disparaissait. Personne ne
 * savait s'il avait atteint son objectif, touché son invalidation, ou fini au
 * point d'entrée. Sans trace du RÉSULTAT, une liste de signaux n'est qu'une
 * opinion : impossible de dire si le moteur a raison, ni quelle stratégie marche.
 *
 * Ici chaque signal émis est PERSISTÉ avec ses niveaux, puis RÉÉVALUÉ sur les
 * bougies suivantes. L'issue est enregistrée : objectif 1, objectif 2, stop,
 * retour au point d'entrée (BE), ou expiration.
 *
 * Règle de lecture (assumée, écrite noir sur blanc) : si le stop et un objectif
 * sont touchés sur la MÊME bougie, on retient le STOP. C'est le cas défavorable.
 * Compter l'objectif reviendrait à s'attribuer un gain que le prix n'a peut-être
 * jamais laissé prendre.
 */

const fs = require('fs');
const path = require('path');
const Frais = require('../core/frais');
const Risque = require('../risk/risque');
// Les durées d'unité de temps servent à périmer une position dont la fenêtre de
// suivi est écoulée (voir `perimer`).
const { TF_MS } = require('../sources/market');
const { rValide } = require('./performance');

// Le cache doit être inscriptible même lorsque le code Hostless est en
// lecture seule. L'ancien emplacement reste une source, jamais une cible
// implicite. Un chemin historique configuré est conservé sauf override cache.
const { DATA_DIR } = require('../core/dossiers');
const SOURCE = process.env.JOURNAL_SIGNAUX_SOURCE
  || process.env.JOURNAL_SIGNAUX_FICHIER
  || path.join(__dirname, '..', '..', 'data', 'signaux-journal.json');
const FICHIER = process.env.JOURNAL_SIGNAUX_CACHE
  || process.env.JOURNAL_SIGNAUX_FICHIER
  || path.join(DATA_DIR, 'signaux-journal.json');
const MAX_ENTREES = 800;        // au-delà, on jette les plus anciennes
const MAX_BOUGIES_SUIVI = 60;   // au-delà, le signal est « expiré »

// ─── Stockage ────────────────────────────────────────────────────────────
// Écriture atomique (même raison que db.js) : un process tué en pleine écriture
// ne doit pas laisser un JSON tronqué, sinon tout le journal est perdu.
function lireFichier(fichier, obligatoire=false) {
  let brut;
  try { brut=fs.readFileSync(fichier,'utf8'); }
  catch (e) { if (e.code==='ENOENT' && !obligatoire) return null; throw e; }
  const data = JSON.parse(brut);
  if (!data || !Array.isArray(data.signaux)) throw Error('Journal des signaux illisible ; fichier conservé');
  return data;
}
function charger() {
  const cache=lireFichier(FICHIER);
  return cache || (path.resolve(FICHIER)!==path.resolve(SOURCE)
    ? lireFichier(SOURCE,!!process.env.JOURNAL_SIGNAUX_SOURCE) : null)
    || {version:1,signaux:[]};
}
function archiver(source, destination) {
  const brut=fs.readFileSync(source);
  fs.mkdirSync(path.dirname(destination),{recursive:true});
  try { fs.writeFileSync(destination,brut,{flag:'wx',mode:0o600}); }
  catch(e) { if(e.code!=='EEXIST') throw e; }
}

let miroir = null, stockageInitial = null;
function sauverFichier(data) {
  fs.mkdirSync(path.dirname(FICHIER), { recursive: true });
  const tmp = `${FICHIER}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), {mode:0o600});
  fs.renameSync(tmp, FICHIER);
}
function sauver(data) {
  sauverFichier(data);
  if (miroir) void miroir.planifier(data);
}
async function initialiserStockage(sql) {
  if (!sql || miroir) return stockage();
  const {postgres,creerMiroir,fusionDonnees}=require('./journal-signal-storage');
  const instance=creerMiroir({repo:postgres(sql)});
  try {
    const distinct=path.resolve(SOURCE)!==path.resolve(FICHIER);
    const cache=lireFichier(FICHIER)||{version:1,signaux:[]};
    const original=distinct ? lireFichier(SOURCE,!!process.env.JOURNAL_SIGNAUX_SOURCE) : null;
    const local=original ? fusionDonnees(original,cache) : cache;
    // Préserver séparément les octets de la source ET du cache préexistant.
    if(original) archiver(SOURCE,FICHIER+'.source-avant-postgresql');
    if(fs.existsSync(FICHIER)) archiver(FICHIER,FICHIER+'.avant-postgresql');
    const data=await instance.hydrater(local,MAX_ENTREES);
    sauverFichier({...data,signaux:data.signaux.slice(-MAX_ENTREES)});
    miroir=instance;
  } catch {
    // Pas de réinitialisation du cache et pas d'écriture d'un lot incomplet
    // en base si la restauration n'a pas pu être confirmée.
    instance.degrader();
    stockageInitial = instance.etat();
    return stockageInitial;
  }
  return stockage();
}
function stockage() {
  return miroir?.etat() || stockageInitial || {mode:'fichier',synchronise:false,dernierSucces:null,erreur:null,attente:false};
}
async function viderStockage() { return miroir ? miroir.vider() : false; }

// ─── Enregistrement ──────────────────────────────────────────────────────
/**
 * Persiste les signaux qui ont des niveaux exploitables.
 * On n'enregistre PAS les signaux sans entrée/stop : sans niveaux, il n'y a
 * rien à évaluer plus tard, et le journal se remplirait de lignes invérifiables.
 *
 * @returns {{ajoutes:number, ignores:number}}
 */
const cleInstrument = (provider, symbol, timeframe) => JSON.stringify([provider || null, symbol || null, timeframe || null]);
const versionDe = s => s.strategyVersion || s.strategieVersion || s.versionStrategie || s.version || null;
const planValide = (sens, entree, stop, objectifs) => (sens === 'long' || sens === 'short')
  && [entree, stop, ...objectifs].every(n => Number.isFinite(n) && n > 0)
  && objectifs.length > 0 && objectifs.length <= 2
  && (sens === 'long' ? stop < entree : stop > entree)
  && objectifs.every((n, i) => sens === 'long' ? n > (objectifs[i - 1] ?? entree) : n < (objectifs[i - 1] ?? entree));
const horodatage = valeur => typeof valeur === 'number' ? (Number.isFinite(valeur) && valeur >= 0 ? valeur : null)
  : typeof valeur === 'string' && valeur.trim() ? (rValide(valeur) ? horodatage(Number(valeur))
    : (Number.isFinite(Date.parse(valeur)) ? Date.parse(valeur) : null)) : null;

function enregistrer(signaux, meta = {}, options = {}) {
  const data = charger();
  const existants = new Set(data.signaux.map(s => s.cle));
  let ajoutes = 0, ignores = 0, fusionnes = 0, publicationsLiees=0;
  const publicationsConfirmees = [];
  const refusesRisque = [];

  // État du compte AVANT la fournée. Les plafonds sont vérifiés ICI, à la prise,
  // pas seulement à l'affichage : mesuré, sans ce contrôle le journal a accumulé
  // 31 positions ouvertes pour un plafond de 5, 30 % de risque engagé pour un
  // plafond de 5 %, et un levier de 150×. Un journal qui accepte tout n'est pas
  // un registre de trades, c'est un fichier de logs.
  //
  // Calcul PARESSEUX (mesuré : 87,3 ms sur les 100,5 ms d'un `enregistrer()`,
  // et cette fonction tourne à chaque bougie clôturée sur le flux SSE). La
  // plupart des appels n'ajoutent aucun signal — doublons, niveaux absents,
  // refus évidents. On ne paie donc l'état que lorsqu'un signal est réellement
  // sur le point d'être retenu.
  let etatCourant = null;
  const etatDuCompte = () => {
    if (etatCourant === null && !options.ignorerRisque) {
      etatCourant = Risque.etat(data.signaux, { depuis: data.reinitialiseLe });
    }
    return etatCourant;
  };

  for (const s of signaux || []) {
    // ATTENTION : `Number(null)` vaut 0, pas NaN. Un signal sans niveaux (un
    // amas de stops, un extrême de range) passait donc le contrôle avec
    // entrée = 0 et stop = 0, et polluait le journal avec une ligne invérifiable.
    const e = rValide(s.entree) ? Number(s.entree) : NaN;
    const st = rValide(s.stop) ? Number(s.stop) : NaN;
    const objs = Array.isArray(s.objectifs) ? s.objectifs.map(o=>rValide(o) ? Number(o) : NaN) : [];
    const atSignal = horodatage(s.at ?? meta.at);
    if (!planValide(s.sens,e,st,objs) || atSignal === null || !s.id || !meta.symbol || !meta.timeframe) { ignores++; continue; }
    const provider = meta.provider || s.provider || null;
    // Ne jamais associer une observation à la cotation d’un autre fournisseur.
    if (s.provider && meta.provider && s.provider !== meta.provider) { ignores++; continue; }
    const version = versionDe(s) || versionDe(meta);
    const instrument = cleInstrument(provider,meta.symbol,meta.timeframe);
    const identite = JSON.stringify([instrument,s.id,version,s.sens]);
    const ancienId = x => x.id || (typeof x.identite === 'string' && !x.identite.startsWith('[') ? x.identite.split('|')[2] : null);
    const memeFlux = x => cleInstrument(x.provider,x.symbol,x.timeframe) === instrument;
    const memeDetecteur = x => memeFlux(x) && ancienId(x) === s.id
      && (versionDe(x) === version || versionDe(x) === null) && x.sens === s.sens;

    // Corrélation seulement si c’est le même plan COMPLET sur le même flux.
    // Garder les détecteurs contributeurs sans compter plusieurs issues.
    const memeTrade = data.signaux.find(x => memeFlux(x)
      && horodatage(x.at) === atSignal && x.sens === s.sens
      && Number(x.entree) === e && Number(x.stop) === st
      && Array.isArray(x.objectifs) && x.objectifs.length === objs.length
      && objs.every((value,i)=>value === Number(x.objectifs[i]))
      && !(ancienId(x) === s.id && versionDe(x) && version && versionDe(x) !== version));
    const publication=(typeof s.publicationKey==='string'&&s.publicationKey.length<=400&&/^\d+$/.test(String(s.evaluationId)))?{key:s.publicationKey,evaluationId:String(s.evaluationId)}:null;
    if (memeTrade) {
      if(publication&&!memeTrade.publications?.some(p=>p.key===publication.key)){
        memeTrade.publications=[...(memeTrade.publications||[]),publication];publicationsLiees++;
      }
      if(publication&&memeTrade.publications?.some(p=>p.key===publication.key&&p.evaluationId===publication.evaluationId))publicationsConfirmees.push(publication);
      const detections = Array.isArray(memeTrade.detections) ? memeTrade.detections
        : [{id:ancienId(memeTrade),version:versionDe(memeTrade),nom:memeTrade.nom || null}];
      if (!detections.some(d=>d.id===s.id && d.version===version)) {
        memeTrade.detections = [...detections,{id:s.id,version,nom:s.nom || null}];
        memeTrade.concepts = [...new Set([...(memeTrade.concepts || [memeTrade.nom]),s.nom].filter(Boolean))];
        fusionnes++;
      }
      ignores++;
      continue;
    }

    // Une autre bougie ne recrée pas un setup déjà ouvert. Les clés v1 ne
    // sont ni modifiées ni supprimées ; on les compare sur leurs champs.
    if (data.signaux.some(x => memeDetecteur(x) && (x.resultat === 'ouvert' || horodatage(x.at) === atSignal))) {
      ignores++; continue;
    }
    const cle = JSON.stringify([identite,atSignal]);
    if (existants.has(cle)) { ignores++; continue; }

    // ── Les plafonds de risque s'appliquent AVANT d'ouvrir la ligne ────────
    // Un trade refusé n'entre pas dans le registre : il ne consomme pas de
    // place, ne sera pas évalué, et son refus est remonté à l'appelant avec le
    // chiffre qui l'explique.
    // État calculé ici seulement, au premier signal réellement candidat.
    const etatIci = options.ignorerRisque ? null : etatDuCompte();
    let risqueValide = null;
    if (etatIci) {
      let verdict;
      try {
        const contraintes = require('../memoire/preferences').obtenirContraintesActivesSync();
        verdict = Risque.verifierPrise({ entree: e, stop: st, symbol: meta.symbol }, etatCourant, { contraintes });
      } catch {
        verdict = {ok:false,raison:'Préférences de risque non vérifiées'};
      }
      if (!verdict.ok) {
        refusesRisque.push({
          cle, nom: s.nom, sens: s.sens, symbol: meta.symbol || null,
          raison: verdict.raison
        });
        ignores++;
        continue;
      }
      risqueValide = {taille:verdict.taille,risqueMontant:verdict.risqueMontant,exposition:verdict.exposition,capital:etatIci.capital,risquePct:verdict.risquePct};
      // On met à jour l'état LOCAL : sinon dix signaux de la même fournée
      // passeraient tous les plafonds en étant chacun le premier.
      const sym = meta.symbol || '?';
      etatCourant = {
        ...etatCourant,
        positionsOuvertes: etatCourant.positionsOuvertes + 1,
        risqueEngage: +(etatCourant.risqueEngage + (verdict.risqueMontant || 0)).toFixed(2),
        expositionTotale: +(etatCourant.expositionTotale + (verdict.exposition || 0)).toFixed(2),
        risqueParMarche: {
          ...etatCourant.risqueParMarche,
          [sym]: +(((etatCourant.risqueParMarche[sym] || 0) + (verdict.risqueMontant || 0))).toFixed(2)
        }
      };
    }

    data.signaux.push({
      cle,
      identite,
      at: atSignal,
      enregistreAt: Date.now(),
      symbol: meta.symbol || null,
      timeframe: meta.timeframe || null,
      provider,
      strategyVersion: version,
      ...(publication?{publications:[publication]}:{}),
      modeObservation: 'simulation_ohlc',
      ordresExecutes: false,
      source: s.source,
      id: s.id,
      nom: s.nom,
      // Concepts qui ont rejoint ce trade (voir la fusion des signaux corrélés).
      concepts: [s.nom],
      detections: [{id:s.id,version,nom:s.nom || null}],
      strategie: s.strategie || null,
      concept: s.concept || null,
      sens: s.sens,
      force: s.force,
      conditions: Array.isArray(s.conditions) ? s.conditions.length : 0,
      conditionsOk: Array.isArray(s.conditions) ? s.conditions.filter(c => c?.ok).length : 0,
      conditionsEvaluees: Array.isArray(s.conditions) ? s.conditions.slice(0,40).filter(c=>c&&typeof c==='object').map(c=>({
        nom:c.nom||null,valeur:c.valeur??null,seuil:c.seuil??null,ok:c.ok===true,obligatoire:c.obligatoire===true
      })) : [],
      preuves: Array.isArray(s.preuves) ? s.preuves.slice(0,40) : [],
      // Ce que le MODÈLE avait prédit au moment de l'émission. Sans cette trace,
      // impossible de savoir en direct si le modèle tient ses promesses : on
      // saurait seulement qu'il « avait l'air » bon à l'entraînement.
      modele: s.modele ? {
        rAttendu: s.modele.rAttendu,
        seuil: s.modele.seuil !== undefined ? s.modele.seuil : null,
        version: s.modele.version || null,
        marche: s.modele.marche || null
      } : null,
      // Dimensionnement AU MOMENT de l'émission : la taille qu'on aurait prise
      // avec le capital courant. C'est ce qui transforme le journal en registre
      // de paper-trading plutôt qu'en liste de prédictions.
      risque: risqueValide, // snapshot validé à l'inscription ; null pour les imports sans contrôle
      structure: s.structureContexte ? {
        alignement: s.structureContexte.alignement,
        position: s.structureContexte.position,
        ajustement: s.structureContexte.ajustement
      } : null,
      entree: e,
      stop: st,
      objectifs: objs,
      rr: s.rr,
      // Suivi
      resultat: 'ouvert',
      leveLe: null,
      bougiesSuivies: 0,
      suiviJusqua: null,
      tp1At: null,
      atteintTP1: false,
      atteintTP2: false,
      toucheSL: false,
      retourEntree: false,
      extremumFavorable: null,
      extremumDefavorable: null,
      r: null
    });
    existants.add(cle);
    if(publication)publicationsConfirmees.push(publication);
    ajoutes++;
  }

  if (ajoutes || fusionnes || publicationsLiees) {
    if (data.signaux.length > MAX_ENTREES) {
      data.signaux = data.signaux.slice(-MAX_ENTREES);
    }
    sauver(data);
  }
  return { ajoutes, ignores, fusionnes, refusesRisque, publicationsConfirmees };
}

// ─── Évaluation ──────────────────────────────────────────────────────────
/**
 * Évalue UN signal sur les bougies postérieures à son émission.
 * Parcourt les bougies dans l'ordre chronologique : le premier événement gagne.
 */
function evaluer(sig, bougies, options = {}) {
  const at = horodatage(sig.at), curseur = horodatage(sig.suiviJusqua);
  const pas = TF_MS[sig.timeframe];
  if (sig.resultat && sig.resultat !== 'ouvert') return sig;
  if (at === null || !Array.isArray(sig.objectifs) || !planValide(sig.sens,sig.entree,sig.stop,sig.objectifs)) return sig;
  const now = options.maintenant ?? Date.now();
  const candidats = (bougies || [])
    .filter(c=>c && Number.isFinite(c.t) && c.t > (curseur ?? at)
      && (options.strict ? c.closed === true : c.closed !== false)
      && (!options.strict || !pas || c.t + pas <= now))
    .sort((a,b)=>a.t-b.t);
  if (!candidats.length) return sig;
  // Les anciennes lignes pouvaient avoir un compteur partiellement écrit
  // lorsqu'un autre signal se fermait. Ne pas recompter ces bougies.
  const repriseHeritee = curseur === null && (Number(sig.bougiesSuivies) > 0 || sig.atteintTP1 === true);
  if (repriseHeritee && options.strict && (!pas || candidats[0].t !== at + pas)) return sig;
  if (repriseHeritee && options.strict) {
    sig.bougiesSuivies = 0; sig.atteintTP1 = false; sig.tp1At = null;
    sig.extremumFavorable = null; sig.extremumDefavorable = null;
  }
  sig.resultat = 'ouvert';
  sig.bougiesSuivies = Number(sig.bougiesSuivies) || 0;
  sig.atteintTP1 = !!sig.atteintTP1;
  sig.atteintTP2 = !!sig.atteintTP2;
  sig.toucheSL = !!sig.toucheSL;
  sig.retourEntree = !!sig.retourEntree;

  const long = sig.sens === 'long', stop = sig.stop;
  const [tp1,tp2] = sig.objectifs;
  let maxFav = sig.extremumFavorable ?? null, maxDef = sig.extremumDefavorable ?? null;
  const memeOHLC = (a,b)=>['o','h','l','c'].every(k=>a[k]===b[k]);
  let precedent = curseur ?? at;
  for (let i=0; i<candidats.length; i++) {
    const c = candidats[i];
    if (!Number.isFinite(c.h) || !Number.isFinite(c.l) || c.l > c.h) break;
    if (options.strict && (!pas || c.t - precedent !== pas || !Number.isFinite(c.o) || !Number.isFinite(c.c)
      || c.l <= 0 || c.l > Math.min(c.o,c.c) || c.h < Math.max(c.o,c.c))) break;
    // Des bougies contradictoires portent un ordre impossible à connaître.
    let j = i + 1;
    while (j < candidats.length && candidats[j].t === c.t && memeOHLC(c,candidats[j])) j++;
    if (candidats[j]?.t === c.t) break;
    i = j - 1;
    sig.bougiesSuivies++;
    sig.suiviJusqua = precedent = c.t;
    const fav = long ? c.h : c.l, def = long ? c.l : c.h;
    maxFav = maxFav === null ? fav : (long ? Math.max(maxFav, fav) : Math.min(maxFav, fav));
    maxDef = maxDef === null ? def : (long ? Math.min(maxDef, def) : Math.max(maxDef, def));

    // Priorité conservatrice au stop. Après un TP1 sur une bougie
    // précédente, la simulation suppose un stop à l'entrée (pas un ordre).
    const protectionActive = sig.atteintTP1 && horodatage(sig.tp1At) !== null && c.t > sig.tp1At;
    const retour = protectionActive && (long ? c.l <= sig.entree : c.h >= sig.entree);
    const toucheStop=retour||(long?c.l<=stop:c.h>=stop);
    const toucheProchainObjectif=sig.atteintTP1
      ? Number.isFinite(tp2)&&(long?c.h>=tp2:c.l<=tp2)
      : (long?c.h>=tp1:c.l<=tp1);
    if(options.strict&&toucheStop&&toucheProchainObjectif){
      sig.resultat='ambigu';sig.leveLe=c.t;sig.raisonIssue='Objectif et protection touchés dans la même bougie : ordre inconnu';
      break;
    }
    if(toucheStop){
      sig.toucheSL = !retour || (long ? c.l <= stop : c.h >= stop);
      sig.retourEntree = retour;
      sig.resultat = sig.atteintTP1 ? 'be' : 'sl';
      sig.leveLe = c.t;
      break;
    }

    const touche1 = long ? c.h >= tp1 : c.l <= tp1;
    if (!sig.atteintTP1 && touche1) {
      sig.atteintTP1 = true;
      sig.tp1At = c.t;
      if (!Number.isFinite(tp2)) { sig.resultat = 'tp1'; sig.leveLe = c.t; break; }
    }
    if (sig.atteintTP1 && Number.isFinite(tp2) && (long ? c.h >= tp2 : c.l <= tp2)) {
      sig.atteintTP2 = true;
      sig.resultat = 'tp2';
      sig.leveLe = c.t;
      break;
    }
    if (sig.bougiesSuivies >= MAX_BOUGIES_SUIVI) {
      sig.resultat = sig.atteintTP1 ? 'tp1' : 'expire';
      sig.leveLe = c.t;
      break;
    }
  }
  sig.extremumFavorable = maxFav;
  sig.extremumDefavorable = maxDef;
  if (sig.resultat === 'ouvert') return sig;

  // ── Coûts de transaction ────────────────────────────────────────────────
  // Le R brut est celui des prix du graphique. Le R NET retire le spread et la
  // commission : c'est le seul chiffre qui dit ce qu'un compte gagne vraiment.
  // Tant qu'aucun frais n'est configuré (data/frais.json), net === brut et
  // aucun verdict existant ne change — mais le brut reste écrit, pour qu'on
  // puisse toujours mesurer l'écart au lieu de le deviner.
  sig.rBrut = multipleR(sig);
  const risque = Math.abs(Number(sig.entree) - Number(sig.stop));
  const cout = Frais.coutEnR(sig.symbol, sig.entree, risque, options.frais);
  sig.cout = cout.total > 0 ? cout : null;
  sig.r = (sig.rBrut !== null && cout.enR !== null)
    ? +(sig.rBrut - cout.enR).toFixed(2)
    : sig.rBrut;
  return sig;
}

/**
 * La gestion partielle est-elle créditée ?
 *
 * Mesuré sur 2 ans de données réelles : cette convention fabrique 71 % du
 * résultat BTC et 139 % de celui de l'or (sans elle, l'or passe de +0,088 R à
 * −0,034 R par trade). La littérature est du même avis — un stop à l'entrée
 * abaisse l'espérance dans le cas général.
 *
 * Elle reste disponible, mais **désactivée par défaut** : un système ne peut pas
 * présenter comme acquis ce qu'une hypothèse de gestion fabrique.
 */
let gestionPartielle = false;

function activerGestionPartielle(valeur = true) {
  gestionPartielle = !!valeur;
  return gestionPartielle;
}

/** Gain/perte en « R » (risque initial = 1). */
function multipleR(sig) {
  const risque = Math.abs(sig.entree - sig.stop);
  if (!risque) return null;
  switch (sig.resultat) {
    case 'tp2': {
      const o = sig.objectifs[1];
      return Number.isFinite(o) ? +(((sig.sens === 'long' ? o - sig.entree : sig.entree - o) / risque).toFixed(2)) : null;
    }
    case 'tp1': {
      const o = sig.objectifs[0];
      return Number.isFinite(o) ? +(((sig.sens === 'long' ? o - sig.entree : sig.entree - o) / risque).toFixed(2)) : null;
    }
    // BE : objectif 1 touché, puis retour à l'entrée. Par défaut : 0 R — le
    // trade n'a rien rapporté, la sortie partielle n'est pas simulée dans les
    // coûts. Créditer la moitié du premier objectif est une hypothèse, pas une
    // mesure : elle s'active explicitement (`activerGestionPartielle`).
    case 'be': {
      if (!gestionPartielle) return 0;
      const o = sig.objectifs[0];
      return Number.isFinite(o) ? +((((sig.sens === 'long' ? o - sig.entree : sig.entree - o) / risque) / 2).toFixed(2)) : 0;
    }
    case 'sl': return -1;
    case 'expire': return 0;
    default: return null;
  }
}

/**
 * Périmption des positions dont la fenêtre de suivi est écoulée.
 *
 * Un signal suivi sur 60 bougies ne peut pas rester « ouvert » indéfiniment :
 * si son marché n'est plus interrogé (symbole retiré de la surveillance), aucune
 * mise à jour ne le clôt, et il consomme une place pour toujours. Mesuré :
 * 31 positions ouvertes pour un plafond de 5, dont aucune n'était plus suivie.
 * On les clôt en « expire » — l'issue qu'elles auraient eue, pas un gain.
 *
 * @returns {number} nombre de lignes périmées
 */
function expirerSansPreuve(data, maintenant) {
  let n = 0;
  for (const s of data.signaux) {
    if (s.resultat !== 'ouvert') continue;
    const ms = TF_MS[s.timeframe] || TF_MS['5m'];
    const at = horodatage(s.at);
    const horizon = MAX_BOUGIES_SUIVI * ms;
    if (at !== null && maintenant - at > horizon + ms) {
      // L'horloge ne prouve ni TP ni absence de SL. Sortir du suivi sans
      // transformer une panne de cotations en gain, break-even ou perte.
      s.resultat = 'expire_sans_donnees';
      s.leveLe = maintenant;
      s.raisonSuivi = 'Fenêtre échue sans cotations complètes du fournisseur d’origine';
      s.r = null;
      s.rBrut = null;
      n++;
    }
  }
  return n;
}
function perimer(maintenant = Date.now()) {
  const data = charger();
  const n = expirerSansPreuve(data, maintenant);
  if (n) sauver(data);
  return n;
}

const SUIVI = ['resultat','leveLe','bougiesSuivies','suiviJusqua','tp1At','atteintTP1',
  'atteintTP2','toucheSL','retourEntree','extremumFavorable','extremumDefavorable','r','rBrut','cout','raisonSuivi'];
let miseAJourActive = null;
function mettreAJour(getBougies, options = {}) {
  // Endpoints manuels et minuteur peuvent se recouvrir dans le même process.
  if (miseAJourActive) return miseAJourActive;
  miseAJourActive = rafraichir(getBougies, options).finally(()=>{ miseAJourActive = null; });
  return miseAJourActive;
}
async function rafraichir(getBougies, options = {}) {
  const maintenant = options.maintenant ?? Date.now();
  const ouverts = charger().signaux.filter(s=>s.resultat === 'ouvert');
  if (!ouverts.length) {
    await viderStockage();
    return { maj: 0, restants: 0, perimes: 0, observations: 0, indisponibles: 0 };
  }

  const groupes = new Map();
  let indisponibles = 0;
  for (const s of ouverts) {
    if (!s.provider || !s.symbol || !TF_MS[s.timeframe]) { indisponibles++; continue; }
    const k = cleInstrument(s.provider,s.symbol,s.timeframe);
    if (!groupes.has(k)) groupes.set(k,[]);
    groupes.get(k).push(s);
  }
  const changements = new Map();
  for (const liste of groupes.values()) {
    const [{symbol,timeframe,provider}] = liste;
    try {
      const r = await getBougies(symbol,timeframe,provider);
      if (!r || r.provider !== provider || r.offline || r.source === 'cache' || !Array.isArray(r.candles) || !r.candles.length) {
        indisponibles += liste.length;
        continue;
      }
      for (const s of liste) {
        const next = evaluer({...s},r.candles,{...options,maintenant,strict:true});
        if (SUIVI.some(k=>next[k]!==s[k])) changements.set(s.cle,{avant:s,next});
      }
    } catch { indisponibles += liste.length; }
  }

  // Un signal ou une preuve peut avoir été écrit pendant l'attente du réseau.
  // Repartir du dernier état et reporter uniquement les champs de suivi.
  const data = charger(), transitions = [];
  let observations = 0;
  for (const s of data.signaux) {
    const c = changements.get(s.cle);
    if (!c || s.resultat !== 'ouvert' || s.suiviJusqua !== c.avant.suiviJusqua) continue;
    const avant = s.resultat;
    for (const k of SUIVI) if (Object.hasOwn(c.next,k)) s[k] = c.next[k];
    observations++;
    if (s.resultat !== avant) transitions.push({sig:s,avant});
  }
  const perimes = expirerSansPreuve(data,maintenant);
  if (observations || perimes) {
    data.majLe = maintenant;
    sauver(data);
  }
  await viderStockage();
  if (transitions.length) {
    // Une notification n'est jamais émise avant l'écriture ni une exécution.
    try {
      const publier = options.notifier || require('../chat-crud/flux').issuePosition;
      for (const t of transitions) await publier(t.sig, t.avant);
    } catch (e) { console.error('journal : publication de l’issue impossible —',e.message); }
  }
  return {maj:transitions.length,restants:data.signaux.filter(s=>s.resultat==='ouvert').length,
    perimes,observations,indisponibles};
}

// ─── Lecture et statistiques ─────────────────────────────────────────────
function lister({ symbol, resultat, source, provider, limite = 100 } = {}) {
  const data = charger();
  let l = data.signaux;
  if (symbol) l = l.filter(s => s.symbol === symbol);
  if (resultat) l = l.filter(s => s.resultat === resultat);
  if (source) l = l.filter(s => s.source === source);
  if (provider) l = l.filter(s => s.provider === provider);
  const n = Number.isFinite(Number(limite)) ? Math.max(0, Math.trunc(Number(limite))) : 100;
  return n ? l.slice(-n).reverse() : [];
}

const CLOS = new Set(['tp1', 'tp2', 'be', 'sl', 'expire']);
const estMesurable = s => !!s && !s.excluHeritage && !s.conflitHistorique && CLOS.has(s.resultat) && rValide(s.r);

function stats() {
  const data = charger();
  // Les lignes closes par `entretien.js heritage` n'ont pas d'issue connue :
  // elles restent tracées mais sortent des statistiques. Compter un R inventé
  // serait la seule vraie triche possible dans ce fichier.
  const tous = data.signaux.filter(s => !s.excluHeritage);
  const resolus = tous.filter(s => CLOS.has(s.resultat));
  const clos = resolus.filter(estMesurable);

  const compte = (arr, cle) => {
    const m = Object.create(null);
    for (const s of arr) {
      const k = typeof cle === 'function' ? cle(s) : s[cle];
      if (k === null || k === undefined || k === '') continue;
      m[k] = (m[k] || 0) + 1;
    }
    return m;
  };

  // Un « gagné » = objectif ATTEINT (tp1 ou tp2). Un « perdu » = stop. Le BE
  // (objectif 1 pris puis retour à l'entrée) n'est ni l'un ni l'autre, et une
  // expiration non plus : les compter comme des gains gonflait le taux — un
  // moteur qui ne se déclenche jamais aurait affiché de bons chiffres.
  // Définition identique dans backtest.js : les deux écrans ne doivent jamais
  // raconter deux vérités différentes.
  const gagnes = clos.filter(s => s.resultat === 'tp1' || s.resultat === 'tp2');
  const perdus = clos.filter(s => s.resultat === 'sl');
  const be = clos.filter(s => s.resultat === 'be');
  const decides = gagnes.length + perdus.length;
  const rTotal = clos.reduce((a, s) => a + Number(s.r), 0);

  // ── Brut contre net : on ne cache pas l'effet des frais ──────────────────
  // Les lignes écrites avant l'arrivée des coûts n'ont pas de `rBrut` : leur
  // R était déjà net de rien, donc brut === net pour elles. Les inventer
  // autrement reviendrait à réécrire l'histoire.
  const brutDe = s => (rValide(s.rBrut) ? Number(s.rBrut) : Number(s.r));
  const rTotalBrut = clos.reduce((a, s) => a + (Number.isFinite(brutDe(s)) ? brutDe(s) : 0), 0);
  const avecCout = clos.filter(s => s.cout && Number.isFinite(s.cout.enR));
  const fraisMoyenR = avecCout.length
    ? +(avecCout.reduce((a, s) => a + s.cout.enR, 0) / avecCout.length).toFixed(4)
    : 0;
  // Coût total par trade qui annulerait l'espérance.
  // Il est exprimé en R, pas en unités de prix : un spread de 0,30 sur l'or et
  // un de 0,01 sur Bitcoin ne sont pas comparables, alors qu'un coût de 0,3 R
  // l'est. La version par marché (en unités de prix, celle qu'on peut comparer
  // au spread du courtier) est calculée plus bas.
  const critique = clos.length ? +(rTotalBrut / clos.length).toFixed(4) : null;

  const parStrategie = Object.create(null);
  for (const s of clos) {
    const k = s.strategie || (s.source === 'motif' ? `motif : ${s.nom}` : s.source === 'structure' ? 'structure du marché' : s.nom);
    if (!parStrategie[k]) parStrategie[k] = { total: 0, gagnes: 0, perdus: 0, be: 0, expires: 0, r: 0 };
    const p = parStrategie[k];
    p.total++;
    p.r += Number(s.r);
    if (s.resultat === 'sl') p.perdus++;
    else if (s.resultat === 'be') p.be++;
    else if (s.resultat === 'expire') p.expires++;
    else p.gagnes++;
  }
  // Le taux est calculé sur les décidés (objectif ou stop), jamais sur les BE
  // ni les expirations — sinon la même règle ne s'applique pas partout.
  for (const k of Object.keys(parStrategie)) {
    const p = parStrategie[k];
    const d = p.gagnes + p.perdus;
    p.tauxReussite = d ? +((p.gagnes / d) * 100).toFixed(1) : null;
    p.rMoyen = p.total ? +(p.r / p.total).toFixed(2) : null;
  }

  // ── Calibration du modèle en direct ─────────────────────────────────────
  // Le modèle annonce un R attendu. La seule preuve qu'il ne dérive pas est de
  // comparer, sur les trades réellement tranchés, ce qu'il annonçait à ce qui
  // s'est passé. Sans ce bloc, un modèle peut se dégrader pendant des semaines
  // sans que personne le voie.
  const notables = clos.filter(s => s.modele && Number.isFinite(s.modele.rAttendu)
    && rValide(s.r));
  let calibration = null;
  if (notables.length >= 20) {
    const tries = notables.slice().sort((a, b) => a.modele.rAttendu - b.modele.rAttendu);
    const parts = 5;                          // quintiles : 20 % par tranche
    const tranches = [];
    for (let i = 0; i < parts; i++) {
      const debut = Math.floor((i * tries.length) / parts);
      const fin = Math.floor(((i + 1) * tries.length) / parts);
      const lot = tries.slice(debut, fin);
      if (!lot.length) continue;
      tranches.push({
        rang: i + 1,
        n: lot.length,
        rAttenduMoyen: +(lot.reduce((a, s) => a + s.modele.rAttendu, 0) / lot.length).toFixed(3),
        rReelMoyen: +(lot.reduce((a, s) => a + Number(s.r), 0) / lot.length).toFixed(3),
        biais: +(lot.reduce((a, s) => a + (s.r - s.modele.rAttendu), 0) / lot.length).toFixed(3),
        tauxReussite: (() => {
          const g = lot.filter(s => s.resultat === 'tp1' || s.resultat === 'tp2').length;
          const d = g + lot.filter(s => s.resultat === 'sl').length;
          return d ? +((g / d) * 100).toFixed(1) : null;
        })()
      });
    }
    // Le modèle est-il monotone ? Le R réel doit croître avec le R annoncé.
    // S'il ne l'est pas, le classement du modèle ne vaut rien même si sa moyenne
    // est bonne — c'est la différence entre « savoir » et « trier ».
    let monotone = true;
    for (let i = 1; i < tranches.length; i++) {
      if (tranches[i].rReelMoyen < tranches[i - 1].rReelMoyen) monotone = false;
    }
    calibration = {
      trades: notables.length,
      tranches,
      monotone,
      biaisMoyen: +(notables.reduce((a, s) => a + (s.r - s.modele.rAttendu), 0) / notables.length).toFixed(3),
      version: notables[notables.length - 1].modele.version || null,
      lecture: monotone
        ? 'le R réel croît avec le R annoncé : le modèle trie correctement'
        : 'le R réel ne suit PAS le R annoncé : le modèle ne trie pas (à réentraîner)'
    };
  }

  // ── Où ça gagne vraiment : stratégie × marché × unité de temps ──────────
  // « support-résistance » n'a pas la même valeur sur R_75 en 15m et sur l'or en
  // 1h. Le total par stratégie mélange les deux et donne une moyenne qui ne
  // décrit aucun des deux cas. On expose donc la croisée, avec le nombre de
  // trades devant chaque ligne : en dessous de 10, ce n'est pas un résultat,
  // c'est une anecdote — et le drapeau le dit.
  const etiquette = s => s.strategie
    || (s.source === 'motif' ? `motif : ${s.nom}`
      : s.source === 'structure' ? 'structure du marché'
        : (s.nom || 'inconnu'));
  const parCombinaison = {};
  for (const s of clos) {
    const strat = etiquette(s);
    const k = JSON.stringify([strat,versionDe(s),s.provider || null,s.symbol || null,s.timeframe || null]);
    if (!parCombinaison[k]) {
      parCombinaison[k] = {
        strategie: strat, versionStrategie: versionDe(s), provider: s.provider || null, symbole: s.symbol || null, timeframe: s.timeframe || null,
        total: 0, gagnes: 0, perdus: 0, be: 0, expires: 0, rTotal: 0
      };
    }
    const c = parCombinaison[k];
    c.total++;
    c.rTotal += Number(s.r);
    if (s.resultat === 'sl') c.perdus++;
    else if (s.resultat === 'be') c.be++;
    else if (s.resultat === 'expire') c.expires++;
    else c.gagnes++;
  }
  const combinaisons = Object.values(parCombinaison).map(c => {
    const decides = c.gagnes + c.perdus;
    return {
      ...c,
      rTotal: +c.rTotal.toFixed(2),
      rMoyen: c.total ? +(c.rTotal / c.total).toFixed(2) : null,
      tauxReussite: decides ? +((c.gagnes / decides) * 100).toFixed(1) : null,
      // 10 trades : seuil sous lequel une réussite à 70 % ne veut rien dire.
      fiable: decides >= 10,
      lecture: decides >= 10 ? 'exploitable' : 'échantillon trop faible'
    };
  }).sort((a, b) => b.rTotal - a.rTotal);

  // Par marché : le coût (en unités de prix) qui annulerait l'espérance — donc
  // le spread maximal acceptable, comparable à celui du courtier.
  const critiqueParMarche = Object.create(null);
  {
    const groupes = Object.create(null);
    for (const s of clos) {
      if (!s.symbol) continue;
      const risque = Math.abs(Number(s.entree) - Number(s.stop));
      if (!(risque > 0) || !Number.isFinite(brutDe(s))) continue;
      (groupes[s.symbol] = groupes[s.symbol] || []).push({ rBrut: brutDe(s), risque });
    }
    for (const [k, arr] of Object.entries(groupes)) {
      critiqueParMarche[k] = Frais.coutCritique(arr);
    }
  }

  return {
    mode: 'simulation_ohlc',
    ordresExecutes: false,
    total: tous.length,
    observationsMesurables: clos.length,
    resolusSansR: resolus.length - clos.length,
    expiresSansDonnees: tous.filter(s=>s.resultat === 'expire_sans_donnees').length,
    ouverts: tous.filter(s => s.resultat === 'ouvert').length,
    clos: clos.length,
    parResultat: compte(tous, 'resultat'),
    gagnes: gagnes.length,
    perdus: perdus.length,
    be: be.length,
    expires: clos.filter(s => s.resultat === 'expire').length,
    // Taux de réussite calculé sur les trades DÉCIDÉS (objectif ou stop), pas sur
    // les BE ni les expirations : mélanger les trois rendrait le chiffre
    // flatteur à tort.
    tauxReussite: decides ? +((gagnes.length / decides) * 100).toFixed(1) : null,
    rTotal: +rTotal.toFixed(2),
    rMoyen: clos.length ? +(rTotal / clos.length).toFixed(2) : null,
    esperance: clos.length ? +(rTotal / clos.length).toFixed(2) : null,
    // Ce que les mêmes trades auraient donné SANS frais, et ce que les frais
    // coûtent réellement : sans ces deux chiffres à côté du net, on ne sait pas
    // si un gain vient du moteur ou d'un spread oublié.
    rTotalBrut: +rTotalBrut.toFixed(2),
    esperanceBrute: clos.length ? +(rTotalBrut / clos.length).toFixed(2) : null,
    fraisMoyenR,
    fraisActifs: Frais.actifs(),
    coutCritique: critique,
    // En unités de prix, par marché : au-delà de ce coût par trade, ce marché
    // n'est plus rentable avec le moteur actuel.
    coutCritiqueParMarche: critiqueParMarche,
    // Le modèle tient-il ses promesses en direct ? (null si trop peu de trades
    // portent une prédiction — un biais calculé sur 5 trades ne dit rien.)
    calibration,
    parSens: compte(clos, 'sens'),
    parSource: compte(clos, s => s.source),
    parMarche: compte(clos, s => `${s.symbol} ${s.timeframe}`),
    parStrategie,
    combinaisons,
    derniereMaj: data.majLe || null
  };
}

module.exports = {
  FICHIER, enregistrer, evaluer, mettreAJour, perimer, lister, stats, charger, sauver, estMesurable,
  MAX_BOUGIES_SUIVI, initialiserStockage, stockage, viderStockage,
  // La convention BE est une option, plus une valeur par défaut.
  activerGestionPartielle, gestionPartielleActive: () => gestionPartielle,
  multipleR
};
