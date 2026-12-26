/**
 * 5trade — HISTORIQUE LONG.
 *
 * Le problème résolu : le cache de marché contient ~300 bougies par série, soit
 * UN JOUR en 5m. Un moteur ne peut pas être évalué, et encore moins apprendre,
 * sur un jour de données. Le backtest existait mais ne voyait jamais plus de
 * 800 bougies (sa propre limite) — et il n'y avait de toute façon rien à lui
 * donner.
 *
 * Ce module télécharge des dizaines de milliers de bougies et les stocke UNE
 * fois, en JSONL, une ligne par bougie. Aucune clé, aucun abonnement :
 *  - Binance  : `/api/v3/klines`, 1000 bougies par appel, pagination par endTime.
 *  - Deriv    : WebSocket public, `ticks_history`, 5000 bougies par appel,
 *               pagination par `end`.
 *
 * Les deux sources sont GRATUITES (contrainte du projet : aucun service payant).
 *
 * Stockage : data/historique/<provider>-<symbol>-<tf>.jsonl
 * Surchargeable par HISTORIQUE_DOSSIER (les tests écrivent ailleurs).
 */

const fs = require('fs');
const path = require('path');
const { TF_MS,intervalSpec,isNativeGrid,floorNativeOpen } = require('../core/timeframes');
const { fetchAvecReprise } = require('../core/reseau');

const DOSSIER = process.env.HISTORIQUE_DOSSIER
  || path.join(require('../core/dossiers').DATA_DIR,'historique');

const BINANCE = 'https://api.binance.com/api/v3/klines';
const DERIV_WS = 'wss://api.derivws.com/trading/v1/options/ws/public';

const MAX_APPEL_BINANCE = 1000;
const MAX_APPEL_DERIV = 5000;

function nomFichier(provider, symbol, tf) {
  const propre = s => String(s).replace(/[^A-Za-z0-9_.-]/g, '_');
  return path.join(DOSSIER, `${propre(provider)}-${propre(symbol)}-${propre(tf)}.jsonl`);
}

const MAX_HISTORIQUE = 50000;
const MAX_PAGES = 128;
const DERIV_GRANULARITES = new Set([60,120,180,300,600,900,1800,3600,7200,14400,28800,86400]);

function intervalleBinance(tf) {
  // Seules les unités natives et prises en charge par le moteur sont admises.
  // W1 Binance UTC suit le contrat ancré au lundi ; MN1 reste à part.
  const valides = new Set(['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1d', '1w']);
  if (!valides.has(tf)) throw new Error(`Intervalle Binance inconnu : ${tf}`);
  return tf;
}
function pasPour(provider, tf) {
  const pas = intervalSpec(provider,tf)?.step;
  if(!Number.isSafeInteger(pas)||pas<=0)throw Error('Unité historique non supportée : '+tf);
  if(provider==='binance')intervalleBinance(tf);
  else if(provider==='deriv'&&!DERIV_GRANULARITES.has(pas/1000))throw Error('Unité Deriv non native : '+tf);
  return pas;
}
function nombreValide(n) {
  if(!Number.isSafeInteger(n)||n<1||n>MAX_HISTORIQUE)throw Error('Profondeur historique hors limites (1–50000)');
  return n;
}
function numerique(x) {
  if((typeof x!=='number'&&typeof x!=='string')||String(x).trim()===''||!Number.isFinite(Number(x)))
    throw Error('Valeur historique non numérique');
  return Number(x);
}
function bougie({t,o,h,l,c,v},provider,pas,{grille=true,tf=null}={}) {
  const b={t:numerique(t),o:numerique(o),h:numerique(h),l:numerique(l),c:numerique(c),v:numerique(v),closed:true,provider};
  if(!Number.isSafeInteger(b.t)||b.t<=0||(grille&&(tf?!isNativeGrid(b.t,provider,tf):b.t%pas!==0))||b.l<=0||b.h<Math.max(b.o,b.c,b.l)||
    b.l>Math.min(b.o,b.c)||b.v<0)throw Error('Horodatage UTC ou OHLCV historique invalide : '+provider);
  return b;
}
function enregistrer(map,b) {
  const old=map.get(b.t);
  if(old&&['o','h','l','c','v'].some(k=>old[k]!==b[k]))
    throw Error('Doublon historique contradictoire : '+b.t);
  map.set(b.t,b);
}
function trier(map) {return [...map.values()].sort((a,b)=>a.t-b.t);}
function instant(deps) {
  const now=(deps.clock||Date.now)();
  if(!Number.isSafeInteger(now)||now<=0)throw Error('Instant de synchronisation UTC invalide');
  return now;
}
async function pageBinance({symbol,tf,limit,start,end,pas},deps) {
  const url = `${BINANCE}?symbol=${encodeURIComponent(symbol)}&interval=${intervalleBinance(tf)}&limit=${limit}&endTime=${end}`
    +(tf==='1w'?'&timeZone=0':'')
    +(start===undefined?'':`&startTime=${start}`);
  const r=await (deps.fetch||fetchAvecReprise)(url);
  if(!r.ok)throw Error(`Binance ${r.status} pour ${symbol} ${tf}`);
  const list=await r.json();
  if(!Array.isArray(list)||list.length>limit)throw Error('Page historique Binance invalide');
  return list.map(l=>{
    if(!Array.isArray(l)||l.length<7)throw Error('Bougie Binance incomplète');
    const b=bougie({t:l[0],o:l[1],h:l[2],l:l[3],c:l[4],v:l[5]},'binance',pas,{tf});
    // La réponse native doit attester l'heure de clôture attendue.
    if(numerique(l[6])!==b.t+pas-1)throw Error('Clôture Binance hors intervalle');
    return b;
  });
}

// Pagination vers le passé pour une profondeur récente. Le nombre de
// bougies est compté APRÈS contrôle des bornes et des doublons ; aucune
// bougie ouverte ni changement de fournisseur n'entre dans l'archive.
async function derniereSerie({symbol,tf,nombre,provider},deps) {
  const pas=pasPour(provider,tf),but=nombreValide(nombre),now=instant(deps);
  let cursor=floorNativeOpen(now,provider,tf)-1;
  const parTemps=new Map(),max=provider==='binance'?MAX_APPEL_BINANCE:MAX_APPEL_DERIV;
  for(let page=0;parTemps.size<but;page++){
    if(page>=MAX_PAGES)throw Error('Pagination historique : limite de pages dépassée');
    // Deriv may emit one incomplete, off-grid *oldest* page boundary.
    // Request one extra position and advance from the oldest valid native bar.
    const limit=Math.min(max,but-parTemps.size+(provider==='deriv'?1:0));
    const rows=provider==='binance'
      ?await pageBinance({symbol,tf,limit,end:cursor,pas},deps)
      :await pageDeriv({symbol,tf,limit,end:cursor,pas,adjust:true},deps);
    if(!rows.length)break;
    const avant=parTemps.size;
    for(const b of rows){
      if(b.t>cursor||b.t+pas>now)throw Error('Page historique hors bornes ou bougie non clôturée');
      enregistrer(parTemps,b);
    }
    const next=Math.min(...rows.map(b=>b.t))-1;
    if(next>=cursor||parTemps.size===avant)throw Error('Pagination historique sans progression');
    cursor=next;
    if(provider==='binance'&&parTemps.size<but)await (deps.pause||pause)();
  }
  return trier(parTemps).slice(-but);
}
const pause=()=>new Promise(r=>setTimeout(r,120));
async function telechargerBinance(symbol,tf,nombre,deps={}) {
  return derniereSerie({symbol,tf,nombre,provider:'binance'},deps);
}

/** Un aller-retour sur le WebSocket public de Deriv, sans dépendance externe. */
function demanderDeriv(payload, want, ms = 20000) {
  return new Promise((resolve, reject) => {
    let socket;
    const finir = (fn, arg) => { clearTimeout(timer); try { socket && socket.close(); } catch {} fn(arg); };
    const timer = setTimeout(() => finir(reject, new Error('Deriv : délai dépassé')), ms);
    try { socket = new WebSocket(DERIV_WS); }
    catch (e) { return finir(reject, e); }
    socket.onopen = () => { try { socket.send(JSON.stringify(payload)); } catch (e) { finir(reject, e); } };
    socket.onerror = e => finir(reject, new Error('Deriv : ' + (e.message || 'erreur réseau')));
    socket.onmessage = raw => {
      let d; try { d = JSON.parse(raw.data || raw); } catch { return; }
      if (d.error) return finir(reject, Object.assign(new Error('Deriv : ' + d.error.message),{providerCode:d.error.code}));
      if (d.msg_type === want) finir(resolve, d);
    };
  });
}

/**
 * Deriv attend des secondes ; les limites de réponse sont conservées en ms.
 * Pour un segment exact, adjust_start_time est absent : ne jamais décaler
 * une demande fermée vers des données plus anciennes.
 */
async function pageDeriv({symbol,tf,limit,start,end,pas,adjust=false},deps) {
  const payload={ticks_history:symbol,count:limit,end:String(Math.floor(end/1000)),
    style:'candles',granularity:pas/1000,req_id:1};
  if(start!==undefined)payload.start=start/1000;
  if(adjust)payload.adjust_start_time=1;
  const d=await (deps.deriv||demanderDeriv)(payload,'candles');
  if(!Array.isArray(d?.candles)||d.candles.length>limit)throw Error('Page historique Deriv invalide');
  if(d.echo_req?.ticks_history!==undefined&&d.echo_req.ticks_history!==symbol)
    throw Error('Identité de réponse Deriv incohérente');
  const rows=d.candles.map(c=>{
    if(!c||typeof c!=='object')throw Error('Bougie Deriv invalide');
    const epoch=numerique(c.open_time!==undefined?c.open_time:c.epoch);
    if(!Number.isSafeInteger(epoch)||epoch<=0)throw Error('Horodatage Deriv non entier');
    return bougie({t:epoch*1000,o:c.open,h:c.high,l:c.low,c:c.close,v:0},'deriv',pas,{grille:false});
  });
  // Real ticks_history recent pages can begin inside a native candle, e.g.
  // XAUUSD H1 at :45. Do not round, relabel, archive or count that fragment.
  // Only the oldest boundary of a recent page can be excluded; any interior
  // or exact-segment off-grid value remains an integrity error.
  const off=rows.filter(b=>b.t%pas!==0);
  if(off.length){
    const first=rows[0],next=rows[1];
    if(!adjust||start!==undefined||off.length!==1||off[0]!==first||!next||next.t!==Math.ceil(first.t/pas)*pas||rows.some((b,i)=>i&&b.t<=rows[i-1].t))
      throw Error('Horodatage UTC ou OHLCV historique invalide : deriv');
    return rows.slice(1);
  }
  return rows;
}
async function telechargerDeriv(symbol,tf,nombre,deps={}) {
  return derniereSerie({symbol,tf,nombre,provider:'deriv'},deps);
}

/**
 * Télécharge exclusivement les bougies natives clôturées demandées par
 * [from,to), UTC ms. Les lacunes restent visibles au demandeur. Ne touche ni
 * les fichiers locaux ni PostgreSQL ; l'appelant vérifie et persiste.
 */
async function telechargerSegment({symbol,tf,provider,from,to},deps={}) {
  if(!symbol||!['binance','deriv','yahoo'].includes(provider))throw Error('Identité de segment historique invalide');
  if(provider==='yahoo')throw Error('Réparation segment Yahoo non attestée : téléchargement exact indisponible');
  const pas=pasPour(provider,tf),now=instant(deps);
  if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<=0||to<=from||
    !isNativeGrid(from,provider,tf)||!isNativeGrid(to,provider,tf)||to>now)throw Error('Bornes du segment UTC non alignées ou non clôturées');
  nombreValide((to-from)/pas);
  const parTemps=new Map();
  // Deriv ne garantit pas le sens de sélection lorsque start ET count
  // sont fournis. Des pages disjointes contenant au plus 1000 positions
  // évitent de sauter silencieusement la partie récente d'un segment.
  if(provider==='deriv'){
    const pageSlots=1000;
    for(let low=from;low<to;low+=pageSlots*pas){
      const high=Math.min(to,low+pageSlots*pas);
      const rows=await pageDeriv({symbol,tf,limit:(high-low)/pas,start:low,end:high-1,pas},deps);
      for(const b of rows){
        if(b.t<low||b.t+pas>high||b.t+pas>now)throw Error('Page historique hors segment ou bougie non clôturée');
        enregistrer(parTemps,b);
      }
    }
    return trier(parTemps);
  }
  let cursor=from;
  for(let page=0;cursor<to;page++){
    if(page>=MAX_PAGES)throw Error('Pagination historique : limite de pages dépassée');
    const limit=Math.min(MAX_APPEL_BINANCE,(to-cursor)/pas);
    const rows=await pageBinance({symbol,tf,limit,start:cursor,end:to-1,pas},deps);
    if(!rows.length)break;
    const avant=parTemps.size;
    for(const b of rows){
      if(b.t<cursor||b.t+pas>to||b.t+pas>now)throw Error('Page historique hors segment ou bougie non clôturée');
      enregistrer(parTemps,b);
    }
    const next=Math.max(...rows.map(b=>b.t))+pas;
    if(next<=cursor||parTemps.size===avant)throw Error('Pagination historique sans progression');
    cursor=next;
    if(cursor<to)await (deps.pause||pause)();
  }
  return trier(parTemps);
}

/**
 * YAHOO — la seule source qui donne des marchés RÉELS sur plusieurs années sans
 * clé d'API. Deriv ne remonte pas assez loin et surtout : ses indices synthétiques
 * sortent d'un RNG cryptographique, donc un backtest dessus ne prouve rien.
 * Ici on a de l'or (GC=F), du forex et du BTC réels sur 2 ans.
 */
const YAHOO = 'https://query1.finance.yahoo.com/v8/finance/chart';
const RANGE_YAHOO = { '1m': '7d', '5m': '60d', '15m': '60d', '30m': '60d', '1h': '2y', '1d': '10y' };

function supporteHistorique(provider,tf){
  if(provider==='yahoo')return Object.hasOwn(RANGE_YAHOO,tf);
  if(!['deriv','binance'].includes(provider))return false;
  try{pasPour(provider,tf);return true;}catch{return false;}
}

async function telechargerYahoo(symbol, tf, nombre) {
  const interval = tf;
  const range = Object.hasOwn(RANGE_YAHOO,interval)?RANGE_YAHOO[interval]:null;
  if(!range)throw Error('Unité historique Yahoo non native : '+tf);
  const url = `${YAHOO}/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}`;
  const rep = await fetchAvecReprise(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!rep.ok) throw new Error(`Yahoo ${rep.status} pour ${symbol} ${tf}`);
  const j = await rep.json();
  const r = j?.chart?.result?.[0];
  if (!r || !r.timestamp) throw new Error(`Yahoo : aucune donnée pour ${symbol} ${tf}`);

  const q = r.indicators.quote[0];
  const bougies = new Map();
  for (let i = 0; i < r.timestamp.length; i++) {
    // Une bougie incomplète (close null) est écartée : la garder produirait un
    // trou que le moteur lirait comme un prix.
    if (q.open[i] == null || q.close[i] == null || q.high[i] == null || q.low[i] == null) continue;
    // Les séances Yahoo peuvent débuter hors grille UTC (ex. 09:30 heure locale).
    enregistrer(bougies,bougie({t:numerique(r.timestamp[i])*1000,o:q.open[i],h:q.high[i],
      l:q.low[i],c:q.close[i],v:q.volume?.[i]??0},'yahoo',TF_MS[tf],{grille:false}));
  }
  const triees = trier(bougies);
  return nombre===0?triees:triees.slice(-nombreValide(nombre));
}

/** Choisit la source : Binance pour les paires *USDT, Deriv pour le reste. */
function sourcePour(symbol, provider) {
  if (provider) return provider;
  if (/USDT$/i.test(symbol)) return 'binance';
  if (/^(GC=F|EURUSD=X|BTC-USD|ES=F|CL=F|^[A-Z]{1,5}=X)$/i.test(symbol)) return 'yahoo';
  return 'deriv';
}

/**
 * Télécharge et ÉCRIT le fichier. Rend ce qui a été obtenu, pas ce qui a été
 * demandé : un appel qui rend 3000 bougies sur 20000 demandées doit se voir.
 */
async function telecharger({ symbol, tf = '5m', nombre = 5000, provider = null }) {
  if (!symbol) throw new Error('symbol est requis');
  const src = sourcePour(symbol, provider);
  if(!['binance','deriv','yahoo'].includes(src)||!intervalSpec(src,tf))throw Error('Fournisseur ou unité historique non pris en charge');
  // Le chemin analyse historique utilise 0 : toute la plage Yahoo ou
  // profondeur par défaut de 1000 chez les autres fournisseurs.
  const profondeur=nombre===0&&src!=='yahoo'?1000:nombre;
  if(!(src==='yahoo'&&profondeur===0))nombreValide(profondeur);
  const asOf=Date.now(),pas=intervalSpec(src,tf).step;
  const received = src === 'binance' ? await telechargerBinance(symbol, tf, profondeur,{clock:()=>asOf})
    : src === 'yahoo' ? await telechargerYahoo(symbol, tf, profondeur)
    : await telechargerDeriv(symbol, tf, profondeur,{clock:()=>asOf});
  const bougies=received.filter(c=>Number.isSafeInteger(c.t)&&c.t+pas<=asOf).map(c=>({...c,provider:src,closed:true}));
  if (!bougies.length) throw new Error(`Aucune bougie reçue pour ${symbol} ${tf} (${src})`);

  fs.mkdirSync(DOSSIER, { recursive: true });
  const fichier = nomFichier(src, symbol, tf);
  const contenu = bougies.map(c => JSON.stringify(c)).join('\n') + '\n';
  const tmp = fichier+'.'+require('node:crypto').randomUUID()+'.tmp';
  try{fs.writeFileSync(tmp,contenu,{flag:'wx'});fs.renameSync(tmp,fichier);}finally{try{fs.unlinkSync(tmp);}catch(e){if(e.code!=='ENOENT')throw e;}}      // atomique, même raison que le journal

  return {
    provider: src, symbol, tf, fichier,
    demandees: Math.round(Number(nombre) || 0),
    obtenues: bougies.length,
    debut: bougies[0].t,
    fin: bougies[bougies.length - 1].t,
    jours: +(((bougies[bougies.length - 1].t - bougies[0].t) / 86400000).toFixed(1))
  };
}

// ─── Lecture ─────────────────────────────────────────────────────────────

/** Relit une série stockée. Rend [] si le fichier n'existe pas. */
function charger(provider, symbol, tf) {
  const fichier = nomFichier(provider, symbol, tf);
  let brut;
  try { brut = fs.readFileSync(fichier, 'utf8'); } catch { return []; }
  const out = [];
  for (const ligne of brut.split('\n')) {
    if (!ligne.trim()) continue;
    try {
      const c = JSON.parse(ligne);
      if (Number.isFinite(c.t) && Number.isFinite(c.h) && Number.isFinite(c.l) && Number.isFinite(c.c)) {
        out.push(c);
      }
    } catch { /* une ligne abîmée ne doit pas rendre toute la série illisible */ }
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Ce qui est déjà sur le disque : le point de départ de tout travail hors ligne. */
function lister() {
  let noms = [];
  try { noms = fs.readdirSync(DOSSIER).filter(n => n.endsWith('.jsonl')); } catch { return []; }
  return noms.map(n => {
    const p = path.join(DOSSIER, n);
    const st = fs.statSync(p);
    const serie = charger(...decomposer(n));
    return {
      fichier: p,
      provider: decomposer(n)[0], symbol: decomposer(n)[1], tf: decomposer(n)[2],
      bougies: serie.length,
      debut: serie.length ? serie[0].t : null,
      fin: serie.length ? serie[serie.length - 1].t : null,
      tailleKo: Math.round(st.size / 1024)
    };
  });
}

function decomposer(nom) {
  const base = nom.replace(/\.jsonl$/, '');
  const [provider, symbol, tf] = base.split('-');
  return [provider, symbol, tf];
}

module.exports = {
  DOSSIER, nomFichier, telecharger, telechargerBinance, telechargerDeriv, telechargerSegment,
  charger, lister, sourcePour, supporteHistorique
};

// ─── Ligne de commande : node historique.js R_75 5m 20000 ────────────────
if (require.main === module) {
  const [symbol, tf = '5m', nombre = '5000'] = process.argv.slice(2);
  if (!symbol) {
    console.log('usage : node historique.js <symbole> [tf] [nombre]');
    process.exit(1);
  }
  telecharger({ symbol, tf, nombre: Number(nombre) })
    .then(r => console.log(JSON.stringify(r, null, 2)))
    .catch(e => { console.error('ERREUR :', e.message); process.exit(1); });
}
