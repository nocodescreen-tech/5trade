/**
 * 5trade — GESTION DU RISQUE.
 *
 * Le problème résolu : le moteur savait dire « ce trade vaut 0,28 R en espérance »
 * et rien d'autre. Aucune taille de position, aucun plafond de perte, aucune
 * limite d'exposition. Un avantage statistique sans ces garde-fous ne meurt pas
 * de mauvais signaux : il meurt d'une seule série perdante, ou d'avoir mis trois
 * fois le même pari (or + argent + un indice qui suit l'or).
 *
 * Trois idées, dans l'ordre d'importance :
 *
 *  1. ON RISQUE UNE FRACTION FIXE DU CAPITAL, jamais un montant. La taille se
 *     déduit de la distance au stop : `taille = (capital × risque%) / |entrée − stop|`.
 *     Un stop large donne une petite position, un stop serré une plus grosse —
 *     c'est le risque en euros qui reste constant, pas la taille.
 *
 *  2. LES PLAFONDS SONT VÉRIFIÉS AVANT LA PRISE, pas après : perte journalière,
 *     nombre de positions simultanées, exposition par marché, exposition totale.
 *     Un garde-fou qui ne bloque rien n'est pas un garde-fou.
 *
 *  3. TOUT REFUS EST CHIFFRÉ ET REMONTÉ : « refusé — perte du jour −3,4 % pour un
 *     plafond à 3 % ». Une limite muette pousse à la contourner.
 *
 * Ce module ne passe AUCUN ordre : il dit ce qui est permis et de quelle taille.
 * C'est ce qui manque entre « un signal » et « un système ».
 *
 * Config : data/risque.json (surchargeable par RISQUE_FICHIER — même doctrine
 * que ALERTS_FICHIER / JOURNAL_SIGNAUX_FICHIER / FRAIS_FICHIER).
 */

const fs = require('fs');
const path = require('path');

const FICHIER = process.env.RISQUE_FICHIER
  || path.join(__dirname, '..', '..', 'data', 'risque.json');

/**
 * Valeurs par défaut VOLONTAIREMENT prudentes. Elles ne sont pas des
 * recommandations de trading : ce sont des limites de sécurité, réglables.
 */
const DEFAUT = {
  capital: 1000,          // capital de référence (unité de compte de l'utilisateur)
  risquePct: 1,           // % du capital risqué par trade
  maxPerteJourPct: 3,     // arrêt des prises si la perte du jour atteint ce %
  maxSimultanes: 5,       // positions ouvertes en même temps
  // Les plafonds portent sur le RISQUE ENGAGÉ, pas sur le notionnel.
  // Plafonner le notionnel interdisait tout trade à stop serré : sur un prix de
  // 100 avec un stop à 98, risquer 1 % d'un capital de 1000 donne 500 de
  // notionnel — soit 50 % du capital pour 1 % de risque. C'est la distance au
  // stop qui mesure le danger, pas la taille de la position.
  maxRisqueMarchePct: 2,  // risque cumulé par marché, en % du capital
  maxRisqueTotalPct: 5,   // risque cumulé tous marchés, en % du capital
  // Le levier n'est qu'un garde-fou de MARGE : il ne dit pas le danger (c'est le
  // risque engagé qui le dit). Calibré sur les données : un stop à 1 ATR implique
  // mécaniquement `prix / stop × risque%` de levier — 0,8× sur R_75, 8× sur BTC,
  // et **13,7× sur l'or**. Un plafond à 10× refusait donc 270 trades sur 536,
  // presque tous de l'or. 30× laisse passer les stops serrés légitimes sans
  // autoriser l'absurde.
  maxLevier: 30,
  maxRisqueTradePct: 2    // un trade ne peut pas risquer plus que ça
};

let cache = null;
let mtime = -1;

function nombre(v, defaut) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : defaut;
}

function normaliser(brut) {
  const j = brut && typeof brut === 'object' ? brut : {};
  return {
    capital: nombre(j.capital, DEFAUT.capital),
    risquePct: nombre(j.risquePct, DEFAUT.risquePct),
    maxPerteJourPct: nombre(j.maxPerteJourPct, DEFAUT.maxPerteJourPct),
    maxSimultanes: Math.round(nombre(j.maxSimultanes, DEFAUT.maxSimultanes)),
    maxRisqueMarchePct: nombre(j.maxRisqueMarchePct, DEFAUT.maxRisqueMarchePct),
    maxRisqueTotalPct: nombre(j.maxRisqueTotalPct, DEFAUT.maxRisqueTotalPct),
    maxLevier: nombre(j.maxLevier, DEFAUT.maxLevier),
    maxRisqueTradePct: nombre(j.maxRisqueTradePct, DEFAUT.maxRisqueTradePct)
  };
}

function configuration() {
  try {
    const st = fs.statSync(FICHIER);
    if (cache && st.mtimeMs === mtime) return cache;
    cache = normaliser(JSON.parse(fs.readFileSync(FICHIER, 'utf8')));
    mtime = st.mtimeMs;
    return cache;
  } catch {
    cache = cache || normaliser(DEFAUT);
    return cache;
  }
}

function configurer(patch = {}) {
  const actuel = configuration();
  const suivant = normaliser({ ...actuel, ...patch });
  const dbPg = Boolean(process.env.DATABASE_URL) && !process.env.RISQUE_FICHIER;
  if (!dbPg) {
    fs.mkdirSync(path.dirname(FICHIER), { recursive: true });
    const tmp = `${FICHIER}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(suivant, null, 2));
    fs.renameSync(tmp, FICHIER);
    try { mtime = fs.statSync(FICHIER).mtimeMs; } catch { mtime = -1; }
  }
  cache = suivant;
  // Persistance PostgreSQL (survit aux redéploiements PaaS sans disque persistant)
  try {
    const DB = require('../core/db');
    if (DB && typeof DB.isPg === 'function' && DB.isPg() && typeof DB.kvEcrire === 'function') {
      DB.kvEcrire('risque_config', suivant).catch(() => {});
    }
  } catch {}
  return suivant;
}

async function hydraterDepuisBase() {
  try {
    const DB = require('../core/db');
    if (DB && typeof DB.isPg === 'function' && DB.isPg() && typeof DB.kvLire === 'function') {
      const depuisBase = await DB.kvLire('risque_config', null);
      if (depuisBase && typeof depuisBase === 'object') {
        cache = normaliser(depuisBase);
        return cache;
      }
    }
  } catch {}
  return configuration();
}

/**
 * Taille de position pour un risque donné.
 * @returns {null|{taille, risqueMontant, risquePct, exposition, raison}}
 */
function dimensionner(entree, stop, capital = null, risquePct = null) {
  const cfg = configuration();
  const e = Number(entree), s = Number(stop);
  // ⚠️ `Number(null)` vaut 0, pas NaN : sans ce test explicite, un appel sans
  // capital calculait une taille de ZÉRO (déjà mesuré ici, et déjà payé ailleurs
  // dans ce projet avec les objectifs null du journal).
  const cap = (capital === null || capital === undefined) || !Number.isFinite(Number(capital))
    ? cfg.capital : Number(capital);
  const pct = (risquePct === null || risquePct === undefined) || !Number.isFinite(Number(risquePct))
    ? cfg.risquePct : Number(risquePct);
  if (!Number.isFinite(e) || !Number.isFinite(s) || e <= 0) {
    return { taille: null, risqueMontant: null, risquePct: null, exposition: null, raison: 'prix d entrée invalide' };
  }
  if (!(cap > 0) || !(pct > 0) || s <= 0 || entree == null || stop == null) {
    return { taille: null, risqueMontant: null, risquePct: pct, exposition: null, raison: 'capital, risque ou niveaux invalides' };
  }
  const distance = Math.abs(e - s);
  if (!(distance > 0)) {
    return { taille: null, risqueMontant: null, risquePct: null, exposition: null, raison: 'risque nul : entrée et stop confondus' };
  }
  if (pct > cfg.maxRisqueTradePct) {
    return {
      taille: null, risqueMontant: null, risquePct: pct, exposition: null,
      raison: `risque demandé ${pct} % au-delà du plafond par trade ${cfg.maxRisqueTradePct} %`
    };
  }
  const risqueMontant = cap * pct / 100;
  const taille = risqueMontant / distance;
  if (!Number.isFinite(taille) || !Number.isFinite(risqueMontant) || !Number.isFinite(taille * e) || taille < 0.00000001) {
    return { taille: null, risqueMontant: null, risquePct: pct, exposition: null, raison: 'taille de position invalide ou trop faible' };
  }
  return {
    taille: +taille.toFixed(8),
    risqueMontant: +risqueMontant.toFixed(2),
    risquePct: pct,
    exposition: +(taille * e).toFixed(2),
    raison: null
  };
}

/**
 * État du compte déduit du journal : courbe de capital, perte du jour,
 * positions ouvertes, exposition par marché.
 *
 * La composition est celle du journal (R par trade × risque% × capital) : c'est
 * la seule mesure honnête, puisqu'on n'a pas d'exécution réelle.
 */
function etat(signaux, options = {}) {
  const cfg = configuration();
  const capitalInitial = (options.capital === null || options.capital === undefined)
    || !Number.isFinite(Number(options.capital))
    ? cfg.capital : Number(options.capital);
  const pct = (options.risquePct === null || options.risquePct === undefined)
    || !Number.isFinite(Number(options.risquePct))
    ? cfg.risquePct : Number(options.risquePct);
  const liste = Array.isArray(signaux) ? signaux : [];

  const clos = liste.filter(s => Number.isFinite(s.r) && s.resultat !== 'ouvert')
    .slice().sort((a, b) => (a.at || 0) - (b.at || 0));
  const ouverts = liste.filter(s => s.resultat === 'ouvert');

  // Courbe composée : chaque trade risque pct % du capital COURANT.
  let capital = capitalInitial;
  let pic = capitalInitial;
  let pireDrawdown = 0;
  const courbe = [];
  for (const s of clos) {
    capital *= (1 + (s.r * pct) / 100);
    pic = Math.max(pic, capital);
    const dd = pic > 0 ? (capital - pic) / pic : 0;
    pireDrawdown = Math.min(pireDrawdown, dd);
    courbe.push({ at: s.at || null, r: s.r, capital: +capital.toFixed(2) });
  }

  // Perte du jour : celle qu'on a RÉELLEMENT subie, donc celle des trades que les
  // plafonds auraient laissé passer. Additionner tous les trades du jour
  // déclenchait le stop sur des pertes jamais encaissées (mesuré : 27,48 % avec
  // un livre vide, parce que le journal d'avant les garde-fous avait tout pris).
  const simJour = simuler(liste, { capital: capitalInitial, risquePct: pct, depuis: options.depuis });
  const rJour = simJour.rJour;
  const perteJourPct = simJour.perteJourPct;

  // Le capital de référence est celui de la SIMULATION, pas la composition
  // naïve : dimensionner sur un capital gonflé par des trades qu'on n'aurait pas
  // pris donnait des tailles trop grosses (mesuré : 21,90 de risque pour 1 % d'un
  // capital affiché 2 190, alors que le compte simulé en vaut 918).
  capital = simJour.capital;
  pic = simJour.pic;
  pireDrawdown = simJour.drawdownPct / 100;

  // Risque engagé : ce qu'on perd si TOUS les stops sont touchés. C'est le seul
  // chiffre qui mesure le danger d'un ensemble de positions — le notionnel ne
  // dit que la marge nécessaire.
  const risqueParMarche = {};
  const expositionParMarche = {};
  let risqueTotal = 0;
  let expositionTotale = 0;
  for (const s of ouverts) {
    const d = dimensionner(s.entree, s.stop, capital, pct);
    if (d.taille === null) continue;
    const cle = s.symbol || '?';
    const risque = Math.abs(Number(s.entree) - Number(s.stop)) * d.taille;
    risqueParMarche[cle] = +((risqueParMarche[cle] || 0) + risque).toFixed(2);
    expositionParMarche[cle] = +((expositionParMarche[cle] || 0) + d.exposition).toFixed(2);
    risqueTotal += risque;
    expositionTotale += d.exposition;
  }

  return {
    capitalInitial,
    capital: +capital.toFixed(2),
    gainPct: capitalInitial > 0 ? +(((capital - capitalInitial) / capitalInitial) * 100).toFixed(2) : null,
    pic: +pic.toFixed(2),
    drawdownPct: +(pireDrawdown * 100).toFixed(2),
    tradesTranches: clos.length,
    positionsOuvertes: ouverts.length,
    rJour: +rJour.toFixed(2),
    perteJourPct: +perteJourPct.toFixed(2),
    // Risque et exposition : deux choses différentes, toutes deux exposées.
    risqueEngage: +risqueTotal.toFixed(2),
    // Un compte à zéro n'a pas un risque « infini pour cent » : la part n'existe
    // pas. La ligne voisine (levier) était déjà protégée, pas celle-ci.
    risqueEngagePct: capital > 0 ? +((risqueTotal / capital) * 100).toFixed(2) : null,
    risqueParMarche,
    expositionTotale: +expositionTotale.toFixed(2),
    expositionParMarche,
    levier: capital > 0 ? +(expositionTotale / capital).toFixed(2) : null,
    plafonds: cfg,
    courbe: courbe.slice(-200)
  };
}

/**
 * Peut-on prendre ce trade ? Rend un refus CHIFFRÉ, jamais un simple « non ».
 * @param {{entree:number, stop:number, symbol?:string}} trade
 * @param {object} etatCourant sortie de `etat()`
 */
function verifierPrise(trade, etatCourant, options = {}) {
  const cfg = configuration();
  const e = etatCourant;
  const refus = [];
  if (!trade || !e || !['capital', 'perteJourPct', 'positionsOuvertes', 'risqueEngage', 'expositionTotale'].every(k => Number.isFinite(e[k])) || e.capital <= 0 || e.positionsOuvertes < 0 || e.risqueEngage < 0 || e.expositionTotale < 0) {
    return { ok: false, refus: ['état du compte absent ou invalide'], taille: null, risqueMontant: null, exposition: null, raison: 'état du compte absent ou invalide' };
  }

  // Preferences may only tighten the configured risk, never loosen it.
  const contraintes = options.contraintes || {};
  const plafondMemoire = contraintes.risqueMaxPct;
  const plafondDD = contraintes.drawdownMaxPct;
  if (plafondMemoire != null && (!Number.isFinite(plafondMemoire) || plafondMemoire <= 0)) {
    return {ok:false,refus:['plafond de risque mémorisé invalide'],taille:null,risqueMontant:null,exposition:null,raison:'plafond de risque mémorisé invalide'};
  }
  if (plafondDD != null) {
    if (!Number.isFinite(plafondDD) || plafondDD <= 0 || !Number.isFinite(e.pic) || e.pic <= 0) {
      return {ok:false,refus:['drawdown courant non vérifiable'],taille:null,risqueMontant:null,exposition:null,raison:'drawdown courant non vérifiable'};
    }
    const dd = Math.max(0, 100 * (e.pic - e.capital) / e.pic);
    if (dd >= plafondDD - 1e-9) {
      return {ok:false,refus:[`drawdown courant ${dd.toFixed(2)} % atteint le plafond mémorisé ${plafondDD} %`],taille:null,risqueMontant:null,exposition:null,raison:'plafond de drawdown mémorisé atteint'};
    }
  }
  const demandePct = options.risquePct ?? cfg.risquePct;
  const risqueEffectif = plafondMemoire == null ? demandePct : Math.min(demandePct, plafondMemoire);
  const d = dimensionner(trade.entree, trade.stop, e.capital, risqueEffectif);
  if (d.taille === null) refus.push(d.raison);

  if (e.perteJourPct >= cfg.maxPerteJourPct) {
    refus.push(`perte du jour ${e.perteJourPct.toFixed(2)} % pour un plafond de ${cfg.maxPerteJourPct} %`);
  }
  if (e.positionsOuvertes >= cfg.maxSimultanes) {
    refus.push(`${e.positionsOuvertes} positions ouvertes pour ${cfg.maxSimultanes} autorisées`);
  }
  const symbole = trade.symbol || '?';
  if (symbole === '?') refus.push('instrument absent : risque par marché non vérifiable');
  // Plafonds de RISQUE ENGAGÉ (pas de notionnel : voir la note de DEFAUT).
  const risqueMarche = (e.risqueParMarche && e.risqueParMarche[symbole]) || 0;
  const risqueApres = risqueMarche + (d.risqueMontant || 0);
  const plafondMarche = e.capital * cfg.maxRisqueMarchePct / 100;
  if (risqueApres > plafondMarche + 1e-9) {
    refus.push(`risque ${symbole} ${risqueApres.toFixed(2)} > plafond ${plafondMarche.toFixed(2)} (${cfg.maxRisqueMarchePct} % du capital)`);
  }
  const risqueTotalApres = e.risqueEngage + (d.risqueMontant || 0);
  const plafondTotal = e.capital * cfg.maxRisqueTotalPct / 100;
  if (risqueTotalApres > plafondTotal + 1e-9) {
    refus.push(`risque total ${risqueTotalApres.toFixed(2)} > plafond ${plafondTotal.toFixed(2)} (${cfg.maxRisqueTotalPct} % du capital)`);
  }
  const levierApres = e.capital > 0 ? (e.expositionTotale + (d.exposition || 0)) / e.capital : null;
  if (levierApres !== null && levierApres > cfg.maxLevier + 1e-9) {
    refus.push(`levier ${levierApres.toFixed(2)}× > plafond ${cfg.maxLevier}×`);
  }

  return {
    ok: refus.length === 0,
    refus,
    taille: d.taille,
    risquePct: d.risquePct,
    plafondMemoire: plafondMemoire ?? null,
    risqueMontant: d.risqueMontant,
    exposition: d.exposition,
    raison: refus.length ? refus.join(' · ') : null
  };
}

/**
 * SIMULATION HONNÊTE : rejouer le journal comme le COMPTE l'aurait vécu, avec
 * les plafonds appliqués à chaque prise.
 *
 * Pourquoi ce n'est pas la même chose que composer tous les R : mesuré sur le
 * journal réel, la composition naïve de 531 trades affichait **+127 %** de
 * capital. Or 29 positions étaient ouvertes en même temps pour un plafond de 5 :
 * la plupart de ces trades n'auraient jamais été pris. Un chiffre flatteur qui
 * décrit une stratégie qu'on n'a pas suivie est pire qu'aucun chiffre.
 *
 * On avance donc dans le temps : on libère les positions dont la sortie est
 * antérieure, on vérifie les plafonds, et on ne compose QUE ce qui passe.
 */
function simuler(signaux, options = {}) {
  const cfg = configuration();
  const capital0 = (options.capital === null || options.capital === undefined)
    || !Number.isFinite(Number(options.capital)) ? cfg.capital : Number(options.capital);
  const pct = (options.risquePct === null || options.risquePct === undefined)
    || !Number.isFinite(Number(options.risquePct)) ? cfg.risquePct : Number(options.risquePct);

  const trades = (Array.isArray(signaux) ? signaux : [])
    .filter(s => Number.isFinite(s.r) && s.resultat !== 'ouvert' && Number.isFinite(s.at))
    .slice().sort((a, b) => a.at - b.at);

  let capital = capital0;
  let pic = capital0;
  let pireDrawdown = 0;
  let prises = 0, refusees = 0;
  let rJour = 0;
  const debutJour = new Date();
  debutJour.setHours(0, 0, 0, 0);
  // `depuis` : instant de remise à zéro du compte papier (voir entretien.js
  // heritage). Après une remise à zéro, la perte du jour repart de zéro — sinon
  // le stop journalier bloquerait la journée entière à cause de trades qui
  // appartenaient au compte précédent.
  const depuis = Number.isFinite(Number(options.depuis)) && Number(options.depuis) > 0
    ? Number(options.depuis) : 0;
  const debutJourMs = Math.max(debutJour.getTime(), depuis);
  const raisonsRefus = {};
  const ouvertes = [];     // {sortie, risque, marche}
  const courbe = [];

  const jours = new Map();
  const jourCle = at => { const d = new Date(at); d.setHours(0, 0, 0, 0); return d.getTime(); };
  function jour(at) {
    const cle = jourCle(at);
    if (!jours.has(cle)) jours.set(cle, { capitalDebut: capital, pnl: 0 });
    return jours.get(cle);
  }
  function solder(jusqua) {
    ouvertes.sort((a, b) => a.sortie - b.sortie);
    while (ouvertes.length && ouvertes[0].sortie <= jusqua) {
      const p = ouvertes.shift();
      const bilan = jour(p.sortie);
      const pnl = p.risque * p.r;
      capital = Math.max(0, capital + pnl);
      bilan.pnl += pnl;
      pic = Math.max(pic, capital);
      if (pic > 0) pireDrawdown = Math.min(pireDrawdown, (capital - pic) / pic);
      if (p.sortie >= debutJourMs) rJour += p.r;
      courbe.push({ at: p.sortie, r: p.r, capital: +capital.toFixed(2) });
    }
  }
  for (const t of trades) {
    // Le résultat futur ne devient disponible qu'à la clôture effective.
    solder(t.at);
    const bilan = jour(t.at);
    // 2. État à cet instant, calculé sur les positions encore ouvertes.
    const risqueParMarche = {};
    const expositionParMarche = {};
    let risqueEngage = 0, expositionTotale = 0;
    for (const p of ouvertes) {
      risqueParMarche[p.marche] = (risqueParMarche[p.marche] || 0) + p.risque;
      expositionParMarche[p.marche] = (expositionParMarche[p.marche] || 0) + p.exposition;
      risqueEngage += p.risque;
      expositionTotale += p.exposition;
    }
    const instantane = {
      capital, positionsOuvertes: ouvertes.length, risqueEngage, risqueParMarche,
      expositionTotale, expositionParMarche,
      perteJourPct: bilan.capitalDebut > 0 ? Math.max(0, -100 * bilan.pnl / bilan.capitalDebut) : 100
    };
    // 3. Vérifier les plafonds.
    const verdict = verifierPrise(
      { entree: t.entree, stop: t.stop, symbol: t.symbol },
      instantane, { capital, risquePct: pct }
    );
    if (!verdict.ok) {
      refusees++;
      const motif = (verdict.refus && verdict.refus[0]) || 'refusé';
      const cle = /positions ouvertes/.test(motif) ? 'positions simultanées'
        : /risque .* plafond/.test(motif) ? 'risque par marché'
        : /risque total/.test(motif) ? 'risque total'
        : /levier/.test(motif) ? 'levier'
        : /perte du jour/.test(motif) ? 'perte journalière' : 'autre';
      raisonsRefus[cle] = (raisonsRefus[cle] || 0) + 1;
      continue;
    }
    // 4. Prise : on compose et on mémorise l'occupation.
    const horizon = (t.leveLe && t.leveLe > t.at) ? t.leveLe : t.at + 60 * 5 * 60 * 1000;
    ouvertes.push({
      sortie: horizon,
      risque: verdict.risqueMontant || 0,
      exposition: verdict.exposition || 0,
      marche: t.symbol || '?',
      r: t.r
    });
    prises++;
  }
  solder(Infinity);
  const bilanJour = jours.get(jourCle(Date.now()));
  const perteJourPct = bilanJour && bilanJour.capitalDebut > 0 ? Math.max(0, -100 * bilanJour.pnl / bilanJour.capitalDebut) : 0;

  return {
    capitalInitial: capital0,
    capital: +capital.toFixed(2),
    gainPct: capital0 > 0 ? +(((capital - capital0) / capital0) * 100).toFixed(2) : null,
    pic: +pic.toFixed(2),
    drawdownPct: +(pireDrawdown * 100).toFixed(2),
    tradesJournal: trades.length,
    prises,
    refusees,
    tauxPrise: trades.length ? +((prises / trades.length) * 100).toFixed(1) : null,
    raisonsRefus,
    risquePct: pct,
    // Perte du jour RÉELLEMENT subie (trades pris seulement) : c'est elle qui
    // doit arrêter la journée, pas la somme de tout ce qui a été détecté.
    rJour: +rJour.toFixed(2),
    perteJourPct: +perteJourPct.toFixed(2),
    plafonds: cfg,
    courbe: courbe.slice(-200),
    // Comparaison : ce que donnerait la composition naïve (sans plafonds).
    naif: (() => {
      let c = capital0;
      for (const t of trades) c *= (1 + (t.r * pct) / 100);
      return {
        capital: +c.toFixed(2),
        gainPct: capital0 > 0 ? +(((c - capital0) / capital0) * 100).toFixed(2) : null,
        avertissement: 'compose TOUS les trades, y compris ceux que les plafonds auraient refusés'
      };
    })()
  };
}

/**
 * PRÉRÉGLAGES MESURÉS — des réglages issus de simulations, pas d'intuitions.
 *
 * `indices` : balayage du 2026-10-23 sur 8 indices d'actions, 10 ans, bougies
 * quotidiennes, glissement d'un spread entier. 12 combinaisons testées ; celle-ci
 * maximise le rapport rendement / drawdown :
 *
 *   0,25 % · 3 pos.  →  1,2 %/an · 10,2 % DD  (ratio 0,12)
 *   0,50 % · 10 pos. → 22,4 %/an · 15,7 % DD  (ratio 1,43)  ← retenu
 *   1,00 % · 5 pos.  → 16,5 %/an · 34,8 % DD  (ratio 0,47)
 *   2,00 % · 5 pos.  →  0,6 %/an ·  2,2 % DD  (les plafonds bloquent tout)
 *
 * Un risque par trade plus élevé ne rend pas plus riche : au-delà de 1 %, les
 * plafonds de marché et de total refusent les trades et le rendement s'effondre
 * pendant que le drawdown reste.
 */
const PRESETS = {
  indices: {
    titre: 'Portefeuille d’indices (quotidien)',
    risquePct: 0.5, maxSimultanes: 10, maxRisqueMarchePct: 2, maxRisqueTotalPct: 5,
    // Les signaux de STRATÉGIE coûtent : −0,19 R par trade sur NQ en quotidien
    // (avant plafond de rr). Les écarter fait passer le portefeuille de 17,3 %/an
    // (ratio 0,68) à 23,2 %/an pour 15,7 % de drawdown (ratio 1,48).
    sources: ['motif', 'structure'],
    mesure: '8 indices, 10 ans, 1d, glissement 1 spread, motifs + structure : '
      + '23,2 %/an, drawdown 15,7 % (ratio 1,48, 4 721 prises)'
  },
  'indices-tendance': {
    titre: 'Indices, tendance confirmée (agressif)',
    risquePct: 1, maxSimultanes: 5, maxRisqueMarchePct: 2, maxRisqueTotalPct: 5,
    sources: ['motif', 'structure'],
    regime: true,
    // Le filtre de tendance écarte les trades qui vont contre la moyenne 200.
    // Mesuré sur NQ : +6,49 % → +24,59 % du risque par trade. Sur le
    // portefeuille : 23,2 % → 48,5 %/an, mais le drawdown passe de 15,7 % à
    // 35,3 % (ratio 1,38 contre 1,48). Plus rentable, moins confortable.
    mesure: 'mêmes règles + filtre de tendance (SMA200 et pente) : '
      + '48,5 %/an, drawdown 35,3 % (ratio 1,38, 1 853 prises)'
  },
  'multi-marches': {
    titre: 'Multi-marchés, tendance confirmée',
    risquePct: 0.5, maxSimultanes: 10, maxRisqueMarchePct: 2, maxRisqueTotalPct: 5,
    sources: ['motif', 'structure'],
    regime: true,
    // 8 indices + or, argent, cuivre, coton, café. Les 8 indices ne valaient que
    // 2,7 paris indépendants ; ces matières premières sont corrélées 0,09 à 0,34
    // aux actions. 12 marchés positifs sur 13, +11,25 % du risque par trade.
    // Hors échantillon (2022-2026, jamais regardé) : +14,38 % contre +7,69 % sur
    // la période où les choix ont été faits — le filtre a changé de camp en 2022
    // (26 % de longs) puis en 2024 (88 %).
    mesure: '13 marchés, 10 ans, filtre de tendance : 44,1 %/an, drawdown 29,1 % '
      + '(ratio 1,52, 4 068 prises) · à 1 %/5 positions : 62,7 %/an pour 38,2 % (ratio 1,64)'
  }
};

function configurerPreset(nom) {
  const p = PRESETS[String(nom || '').toLowerCase()];
  if (!p) throw new Error(`préréglage inconnu : ${nom} (disponibles : ${Object.keys(PRESETS).join(', ')})`);
  configurer({
    risquePct: p.risquePct, maxSimultanes: p.maxSimultanes,
    maxRisqueMarchePct: p.maxRisqueMarchePct, maxRisqueTotalPct: p.maxRisqueTotalPct
  });
  // Les sources et le filtre de tendance ne sont pas des réglages de risque : on
  // les rend à l'appelant pour qu'il les passe au backtest, sans les écrire dans
  // le fichier de configuration du risque.
  return { ...configuration(), preset: nom, titre: p.titre,
    sources: p.sources || null, regime: p.regime === true, mesure: p.mesure };
}

module.exports = {
  FICHIER, DEFAUT, PRESETS, configuration, configurer, configurerPreset, hydraterDepuisBase,
  dimensionner, etat, verifierPrise, simuler, normaliser
};
