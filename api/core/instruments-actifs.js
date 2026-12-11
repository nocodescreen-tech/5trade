/**
 * 5TRADE — GESTIONNAIRE DES INSTRUMENTS ACTIFS
 *
 * Règle fondamentale du système :
 * 1. Première initialisation durable : XAUUSD et les paires Forex du catalogue réel.
 * 2. Les indices Deriv et les cryptos supplémentaires n'apparaissent QUE
 *    lorsque l'utilisateur les sélectionne explicitement dans le catalogue.
 * 3. Lorsqu'un instrument est retiré/désactivé, il disparaît de l'écran live ET son scan/alertes s'arrêtent.
 * 4. Si l'utilisateur désactive tout : état « Aucun instrument actif », aucun scan ni nouvelle alerte.
 * 5. Persistance serveur (PostgreSQL ou data/instruments-actifs.json) : au redémarrage de 5TRADE,
 *    la même sélection est fidèlement restaurée.
 * 6. Les signaux et positions déjà pris dans le journal sont conservés intacts même après retrait.
 */

const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./dossiers');

const FICHIER_ACTIFS = path.join(DATA_DIR, 'instruments-actifs.json');
const CLE_PERSISTANCE = 'instruments-actifs-v2';
let sqlStockage = null, listeMemoire = null;
const identite = a => String(a.provider).toLowerCase()+'|'+String(a.symbol).toUpperCase();
const copie = liste => liste.map(x=>({...x}));

// Instrument par défaut initial (Première ouverture : XAUUSD uniquement)
const DEFAUT_INITIAL = [
  {
    symbol: 'frxXAUUSD',
    provider: 'deriv',
    label: 'Or / USD — spot',
    tv: 'DERIV:XAUUSD',
    tf: '5m',
    famille: 'metaux',
    actif: true,
    ajouteLe: new Date().toISOString()
  }
];

function lireFichier() {
  try {
    const data = JSON.parse(fs.readFileSync(FICHIER_ACTIFS, 'utf8'));
    if (!Array.isArray(data)) throw new Error('Configuration des instruments invalide');
    return data;
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    // Never silently re-enable the default instrument after corrupt storage.
    throw e;
  }
}

function ecrireFichier(liste) {
  fs.mkdirSync(path.dirname(FICHIER_ACTIFS), { recursive: true });
  const tmp = FICHIER_ACTIFS + '.' + require('node:crypto').randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(liste, null, 2), { flag: 'wx', mode: 0o600 });
    fs.renameSync(tmp, FICHIER_ACTIFS);
  } finally {
    try { fs.unlinkSync(tmp); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  return true;
}

/**
 * Obtient la liste des instruments actifs.
 * @returns {Array<object>}
 */
function obtenirActifs() {
  if (listeMemoire!==null) return copie(listeMemoire);
  const existant = lireFichier();
  if (existant !== null) {
    return existant;
  }
  // Première ouverture : initialiser avec XAUUSD uniquement
  ecrireFichier(DEFAUT_INITIAL);
  return [...DEFAUT_INITIAL];
}

/**
 * Définit et persiste la liste complète des instruments actifs.
 * @param {Array<object>} liste
 * @returns {Array<object>} la liste normalisée enregistrée
 */
function normaliser(liste) {
  if (!Array.isArray(liste)) {
    throw new Error('La liste des instruments actifs doit être un tableau');
  }
  const propres = [];
  const vus = new Set();
  for (const item of liste) {
    if (!item || typeof item!=='object' || Array.isArray(item) || typeof item.symbol!=='string' || !item.symbol.trim() || typeof item.provider!=='string' || !item.provider.trim()) throw Error('Chaque instrument doit déclarer un symbole et un fournisseur');
    const sym = item.symbol.trim();
    const provider=item.provider.trim().toLowerCase();
    if (!['binance','deriv','twelvedata'].includes(provider)) throw Error('Fournisseur non pris en charge');
    if (!/^[A-Za-z0-9_.=^/-]{1,80}$/.test(sym)) throw Error('Symbole invalide');
    if (item.tf != null && !['1m','5m','15m','30m','1h','4h','1d'].includes(item.tf)) throw Error('Unité de temps non prise en charge');
    if (item.actif === false) continue;
    const key=provider+'|'+sym.toUpperCase();
    if (vus.has(key)) continue;
    vus.add(key);
    propres.push({
      symbol: sym,
      provider,
      label: item.label || sym,
      tv: item.tv || (provider === 'deriv' ? `DERIV:${sym.replace(/^frx/, '')}` : sym),
      tf: item.tf || '5m',
      famille: item.famille || (sym.includes('XAU') || sym.includes('XAG') ? 'metaux' : sym.startsWith('R_') ? 'synthetique' : 'forex'),
      actif: true,
      ajouteLe: item.ajouteLe || new Date().toISOString()
    });
  }
  return propres;
}

function definirActifs(liste) {
  const propres=normaliser(liste);
  ecrireFichier(propres);
  listeMemoire=null;
  synchroniserAlertes(propres);
  return propres;
}

function pairesForex(catalogue) {
  return normaliser((catalogue||[]).filter(x=>x?.kind==='forex' &&
    ((x.provider==='deriv' && /^frx[A-Z]{6}$/.test(x.symbol)) ||
     (x.provider==='twelvedata' && /^[A-Z]{3}\/[A-Z]{3}$/.test(x.symbol))))
    .map(x=>({...x,famille:'forex',tf:'5m'})));
}

function fusionnerForex(liste,catalogue) {
  return normaliser([...liste,...pairesForex(catalogue)]);
}

async function modifierStockage(calcul, initiale, hydratation=false) {
  if(!sqlStockage) return definirActifs(calcul(obtenirActifs()));
  const {suivante,change}=await sqlStockage.begin(async tx=>{
    await tx`select pg_advisory_xact_lock(hashtext(${CLE_PERSISTANCE}))`;
    const lignes=await tx`select data from kv where key = ${CLE_PERSISTANCE}`;
    const precedente=lignes.length?normaliser(lignes[0].data):initiale;
    if(hydratation&&lignes.length)return {suivante:precedente,change:false};
    if(!Array.isArray(precedente))throw new Error('Sélection durable non initialisée');
    const propre=normaliser(calcul(copie(precedente)));
    await tx`insert into kv (key, data) values (${CLE_PERSISTANCE}, ${tx.json(propre)})
      on conflict (key) do update set data=excluded.data`;
    return {suivante:propre,change:true};
  });
  listeMemoire=copie(suivante);
  if(change)synchroniserAlertes(suivante);
  return copie(suivante);
}

let file = Promise.resolve();
function enSerie(action) {
  const r=file.then(action);
  file=r.catch(()=>{});
  return r;
}

async function initialiserStockage(sql,{catalogue=[],marchesPrecedents=[]}={}) {
  return enSerie(async()=>{
    sqlStockage=sql||null;
    listeMemoire=null;
    const legacy=lireFichier();
    if(!sqlStockage) {
      if(process.env.NODE_ENV==='production'&&process.env.DATABASE_URL)throw Error('Stockage PostgreSQL des instruments indisponible');
      return legacy??definirActifs(fusionnerForex(DEFAUT_INITIAL,catalogue));
    }
    const restaurables=marchesPrecedents.filter(x=>catalogue.some(c=>identite(c)===identite(x)));
    const initiale=fusionnerForex(legacy??[...DEFAUT_INITIAL,...restaurables],catalogue);
    return modifierStockage(x=>x,initiale,true);
  });
}

function persisterActifs(liste) {
  return enSerie(()=>modifierStockage(()=>liste));
}
function persisterToggle(inst,actif) {
  return enSerie(()=>modifierStockage(liste=>{
    const key=identite(inst), prec=liste.find(a=>identite(a)===key);
    if(!actif)return liste.filter(a=>identite(a)!==key);
    if(prec)return liste.map(a=>identite(a)===key?{...a,tf:inst.tf||a.tf}:a);
    return [...liste,inst];
  }));
}
function activerForex(catalogue) {
  return enSerie(()=>modifierStockage(liste=>fusionnerForex(liste,catalogue)));
}

/**
 * Ajoute un instrument à la liste des actifs.
 */
function ajouterInstrument(inst) {
  if (!inst || !inst.symbol) return obtenirActifs();
  const actifs = obtenirActifs();
  const sym = String(inst.symbol).trim().toUpperCase();
  const provider=String(inst.provider || 'deriv').trim().toLowerCase();
  const deja = actifs.find(a => a.symbol.toUpperCase() === sym && a.provider===provider);
  if (deja) {
    if (inst.tf && deja.tf !== inst.tf) {
      deja.tf = inst.tf;
      return definirActifs(actifs);
    }
    return actifs;
  }
  actifs.push({
    symbol: inst.symbol,
    provider,
    label: inst.label || inst.symbol,
    tv: inst.tv || inst.symbol,
    tf: inst.tf || '5m',
    famille: inst.famille || (inst.symbol.includes('XAU') ? 'metaux' : inst.symbol.startsWith('R_') ? 'synthetique' : 'forex'),
    actif: true,
    ajouteLe: new Date().toISOString()
  });
  return definirActifs(actifs);
}

/**
 * Retire un instrument de la sélection active (sans toucher au journal des trades).
 */
function retirerInstrument(symbole,provider) {
  if (!symbole) return obtenirActifs();
  const sym = String(symbole).trim().toUpperCase();
  const actifs = obtenirActifs().filter(a => a.symbol.toUpperCase() !== sym || (provider && a.provider!==provider));
  return definirActifs(actifs);
}

/**
 * Synchronise les marchés surveillés par delivery/alerts.js
 */
function synchroniserAlertes(listeActifs) {
  try {
    const Alerts = require('../delivery/alerts');
    const marches = (listeActifs || []).filter(a => a && a.actif !== false).map(a => ({
      symbol: a.symbol,
      tf: a.tf || '15m',
      provider: a.provider || 'deriv'
    }));
    Alerts.update({ marches });
  } catch (e) {
    console.error('[InstrumentsActifs] Erreur synchronisation alertes :', e.message);
  }
}

module.exports = {
  obtenirActifs,
  definirActifs,
  ajouterInstrument,
  retirerInstrument,
  synchroniserAlertes,
  initialiserStockage, persisterActifs, persisterToggle, activerForex, pairesForex,
  DEFAUT_INITIAL
};
