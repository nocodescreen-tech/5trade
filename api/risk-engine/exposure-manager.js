/**
 * Risk Engine — exposition du portefeuille.
 *
 * Le dimensionnement par trade ne protège de rien si l'on empile dix positions qui
 * misent la même chose. Ce module regarde l'ENSEMBLE : risque cumulé, nombre de
 * positions simultanées, corrélation entre instruments, et série de pertes en cours.
 *
 * Il ne connaît ni le broker ni les ordres : il raisonne sur des positions
 * déclarées (symbole, direction, risque en devise, entrée, stop).
 */

// `Number(null)` vaut 0 : un risque ABSENT était donc lu comme un risque NUL.
// De plus, un risque STRICTEMENT NÉGATIF est une anomalie mathématique dangereuse
// qui réduirait le risque cumulé : il doit être rejeté (retourne null).
const nombre = v => {
  if (v === null || v === undefined || typeof v === 'boolean' || Array.isArray(v) || typeof v === 'object' || (typeof v === 'string' && !v.trim())) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
};

const LIMITES = {
  risqueCumulePct: 6,        // risque total simultané, en % du capital
  positionsMax: 6,           // positions ouvertes en même temps
  correlationMax: 0.7,       // corrélation absolue au-delà de laquelle deux positions se doublonnent
  pertesConsecutivesMax: 3   // au-delà, on arrête d'ajouter du risque
};

/** Rendements logarithmiques d'une série de clôtures. */
function rendements(closes) {
  const r = [];
  for (let i = 1; i < closes.length; i++) {
    const a = Number(closes[i - 1]), b = Number(closes[i]);
    if (a > 0 && b > 0) r.push(Math.log(b / a));
  }
  return r;
}

/**
 * Synchronise deux séries temporelles par horodatage (time / t) avant calcul de corrélation.
 * Évite d'aligner aveuglément des positions d'index dont les timestamps ne correspondent pas.
 */
function synchroniserSeries(serieA, serieB) {
  if (!Array.isArray(serieA) || !Array.isArray(serieB)) return { a: [], b: [] };
  const aObjets = serieA.some(x => x && typeof x === 'object' && (x.t !== undefined || x.time !== undefined));
  const bObjets = serieB.some(x => x && typeof x === 'object' && (x.t !== undefined || x.time !== undefined));

  if (aObjets || bObjets) {
    if (!aObjets || !bObjets) return {a:[],b:[]};
    function index(serie) {
      const m=new Map();
      for(const item of serie){
        if(!item||item.closed===false)continue;
        const t=nombre(item.t??item.time),c=nombre(item.c??item.close);
        if(t===null||c===null||c<=0)continue;
        if(m.has(t)&&m.get(t)!==c)return null;
        m.set(t,c);
      }
      return m;
    }
    const ma=index(serieA),mb=index(serieB);
    if(!ma||!mb)return {a:[],b:[]};
    const times=[...ma.keys()].filter(t=>mb.has(t)).sort((a,b)=>a-b);
    return {a:times.map(t=>ma.get(t)),b:times.map(t=>mb.get(t))};
  }
  // Untimestamped data are accepted only as explicitly aligned, equally sized arrays.
  if(serieA.length!==serieB.length)return {a:[],b:[]};
  const a=serieA.map(nombre),b=serieB.map(nombre);
  if(a.some(v=>v===null||v<=0)||b.some(v=>v===null||v<=0))return {a:[],b:[]};
  return {a,b};
}

/**
 * Corrélation de Pearson entre deux séries de clôtures, sur la fenêtre commune synchronisée.
 * @returns {number|null} null si le calcul n'a pas de sens (séries trop courtes)
 */
function correlation(closesA, closesB) {
  const sync = synchroniserSeries(closesA, closesB);
  const a = rendements(sync.a);
  const b = rendements(sync.b);
  const n = Math.min(a.length, b.length);
  if (n < 20) return null;
  const A = a.slice(-n), B = b.slice(-n);
  const ma = A.reduce((s, v) => s + v, 0) / n;
  const mb = B.reduce((s, v) => s + v, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    const x = A[i] - ma, y = B[i] - mb;
    num += x * y; da += x * x; db += y * y;
  }
  if (da === 0 || db === 0) return null;
  return Math.round((num / Math.sqrt(da * db)) * 1000) / 1000;
}

/**
 * Série de pertes en cours (la plus récente d'abord).
 * @param {Array<{r:number}>} trades ordre chronologique
 */
function pertesEnCours(trades) {
  const t = (trades || []).filter(x => x && x.r!==null && x.r!==undefined && x.r!=='' && typeof x.r!=='boolean' && Number.isFinite(Number(x.r)));
  let n = 0;
  for (let i = t.length - 1; i >= 0; i--) {
    if (Number(t[i].r) < 0) n++;
    else break;
  }
  return n;
}

/**
 * Vérifie qu'une nouvelle position peut être ajoutée.
 *
 * @param {object} p
 *   capital          capital de référence
 *   nouvelle         { symbole, direction, risqueMontant }
 *   ouvertes         [{ symbole, direction, risqueMontant }]
 *   series           { SYMBOLE: [clôtures] } pour la corrélation
 *   trades           historique tranché, pour la série de pertes
 *   limites          surcharge des seuils
 * @returns {{ok:boolean, bloquants:string[], avertissements:string[], mesures:object}}
 */
function verifier(p = {}) {
  const limites = { ...LIMITES, ...(p.limites || {}) };
  const bloquants = [];
  const avertissements = [];
  const capital = nombre(p.capital);
  const nouvelle = p.nouvelle || null;
  const ouvertes = Array.isArray(p.ouvertes) ? p.ouvertes : [];
  const series = p.series || {};
  const mesures = {};
  for(const k of Object.keys(LIMITES)){
    const n=nombre(limites[k]);
    if(n===null||n<=0||(k==='correlationMax'&&n>1)||(k==='risqueCumulePct'&&n>100)||
       (['positionsMax','pertesConsecutivesMax'].includes(k)&&!Number.isInteger(n)))
      return {ok:false,bloquants:['limite de risque invalide : '+k],avertissements,mesures};
    limites[k]=n;
  }

  if (!capital || capital <= 0) {
    return { ok: false, bloquants: ['capital inconnu : aucune limite ne peut être vérifiée'],
      avertissements, mesures };
  }

  mesures.positions = ouvertes.length + (nouvelle ? 1 : 0);
  mesures.plafondPct = limites.risqueCumulePct;

  // Une position dont le risque n'est pas chiffré compte dans le nombre (elle
  // existe) mais ne peut pas être mesurée : pour la sécurité du capital, un
  // risque inconnu est un blocage immédiat (P0) et NE DOIT JAMAIS être converti
  // temporairement en zéro ni agrégé dans le calcul arithmétique.
  const sansRisque = ouvertes.filter(x => !x || nombre(x.risqueMontant) === null).length
    + (nouvelle && nombre(nouvelle.risqueMontant) === null ? 1 : 0);

  if (sansRisque > 0) {
    mesures.positionsRisqueInconnu = sansRisque;
    mesures.risqueOuvertPct = null;
    mesures.risqueCumulePct = null;
    bloquants.push(`${sansRisque} position(s) sans risque chiffré : calcul de risque impossible`);
    avertissements.push(`${sansRisque} position(s) sans risque chiffré : risque cumulé non mesurable`);
  } else {
    const risqueOuvert = ouvertes.reduce((s, x) => s + nombre(x.risqueMontant), 0);
    const risqueNouveau = nouvelle ? nombre(nouvelle.risqueMontant) : 0;
    const cumule = risqueOuvert + risqueNouveau;

    mesures.risqueOuvertPct = Math.round((risqueOuvert / capital) * 1000) / 10;
    mesures.risqueCumulePct = Math.round((cumule / capital) * 1000) / 10;

    if (cumule / capital * 100 > limites.risqueCumulePct) {
      bloquants.push(`risque cumulé ${mesures.risqueCumulePct} % > plafond ${limites.risqueCumulePct} %`);
    }
  }
  if (mesures.positions > limites.positionsMax) {
    bloquants.push(`${mesures.positions} positions simultanées > maximum ${limites.positionsMax}`);
  }

  // Corrélation : deux positions très corrélées ne diversifient rien.
  if (nouvelle && nouvelle.symbole && series[nouvelle.symbole]) {
    const correlees = [];
    const sign = v => ['BUY','LONG','ACHAT'].includes(String(v||'').toUpperCase())?1:['SELL','SHORT','VENTE'].includes(String(v||'').toUpperCase())?-1:null;
    for (const o of ouvertes) {
      if (!o?.symbole || o.symbole === nouvelle.symbole) continue;
      if (!series[o.symbole]) {avertissements.push('Corrélation non disponible : '+o.symbole);continue;}
      const c = correlation(series[nouvelle.symbole], series[o.symbole]);
      if (c === null) {avertissements.push('Corrélation non mesurable : '+o.symbole);continue;}
      if (Math.abs(c) >= limites.correlationMax) {
        const so=sign(o.direction),sn=sign(nouvelle.direction);
        const exposition=so===null||sn===null?null:c*so*sn;
        correlees.push({symbole:o.symbole,correlation:c,memeSens:so===null||sn===null?null:so===sn,exposition});
      }
    }
    mesures.correlees = correlees;
    const doublons=correlees.filter(c=>c.exposition!==null&&c.exposition>=limites.correlationMax);
    const inconnues=correlees.filter(c=>c.exposition===null);
    const opposes=correlees.filter(c=>c.exposition!==null&&c.exposition<=-limites.correlationMax);
    if(doublons.length)bloquants.push('position(s) déjà ouverte(s) corrélée(s) renforçant le risque : '+doublons.map(c=>c.symbole+' ('+c.correlation+')').join(', '));
    if(inconnues.length)bloquants.push('sens de position inconnu : exposition corrélée impossible à vérifier');
    if(opposes.length)avertissements.push('exposition en sens inverse : couverture possible, non garantie — '+opposes.map(c=>c.symbole).join(', '));
  } else if(nouvelle?.symbole&&ouvertes.length) {
    avertissements.push('Corrélation non vérifiée : données indisponibles');
  }

  // Série de pertes : continuer à ajouter du risque après trois échecs est un
  // comportement de joueur, pas de gestionnaire.
  if (Array.isArray(p.trades)) {
    const serie = pertesEnCours(p.trades);
    mesures.pertesConsecutives = serie;
    if (serie >= limites.pertesConsecutivesMax) {
      bloquants.push(`${serie} pertes consécutives : pause exigée avant toute nouvelle position `
        + `(seuil ${limites.pertesConsecutivesMax})`);
    } else if (serie > 0) {
      avertissements.push(`${serie} perte(s) consécutive(s) en cours`);
    }
  }

  return { ok: bloquants.length === 0, bloquants, avertissements, mesures };
}

module.exports = { verifier, correlation, pertesEnCours, LIMITES, rendements };
