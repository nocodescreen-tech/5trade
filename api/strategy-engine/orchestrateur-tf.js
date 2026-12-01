/**
 * ORCHESTRATEUR MULTI-TIMEFRAME, PAR STRATÉGIE — phase 3.
 *
 * Défaut mesuré : une SEULE confluence était calculée puis distribuée à toutes
 * les fiches. Une stratégie qui exige H1 + M15 pouvait donc être « confirmée »
 * par les unités d'une autre stratégie (H4 + M5), simplement parce qu'elles
 * figuraient dans la même liste.
 *
 * Ici, chaque fiche est évaluée sur SES unités et SES rôles :
 *   contexte       → la situation générale (le plus haut)
 *   confirmation   → le setup est-il confirmé (intermédiaire)
 *   execution      → où et quand entrer (le plus bas, l'unité de travail)
 *   surveillance   → ce qui invaliderait le setup (facultatif)
 *
 * L'ordre compte : `Signals.confluence` prend la PREMIÈRE unité comme unité de
 * travail. On lui passe donc toujours l'exécution en tête, sinon la direction
 * affichée serait celle d'un timeframe supérieur — et l'écran contredirait le
 * graphique que l'utilisateur a sous les yeux.
 */

const ORDRE_ROLES = ['execution', 'confirmation', 'contexte', 'surveillance'];

/** Durée approximative en minutes, pour classer les unités. */
function minutes(tf) {
  const t = String(tf || '').trim().toUpperCase();
  // Les unités de la plateforme s'écrivent LETTRE puis nombre (M15, H4, D1).
  // Une première version attendait le nombre en premier : `minutes('M15')`
  // valait null, aucun rôle n'était déduit, et une fiche qui déclarait
  // ['M15','H4','H1'] passait pour « sans timeframe ».
  let m = t.match(/^([MHDW])(\d+)$/);
  if (m) return Number(m[2]) * { M: 1, H: 60, D: 1440, W: 10080 }[m[1]];
  m = t.match(/^(\d+)([MHDW])$/);           // tolère aussi 15M, 4H
  if (m) return Number(m[1]) * { M: 1, H: 60, D: 1440, W: 10080 }[m[2]];
  return null;
}

/**
 * Extrait les rôles d'une fiche.
 *
 * Trois cas, dans cet ordre :
 *  1. la fiche déclare ses rôles (objet `{context, confirmation, execution}`) ;
 *  2. la fiche déclare une liste plate → on la classe par durée (le plus grand
 *     est le contexte, le plus petit l'exécution) ;
 *  3. la fiche ne dit rien → aucun rôle, et on le signale (pas de rôle inventé).
 */
function rolesDe(fiche) {
  const brut = fiche && (fiche.moteur || fiche);
  const tfs = brut && (brut.timeframes || brut.unites || brut.tfs);

  const roles = { contexte: [], confirmation: [], execution: [], surveillance: [] };

  if (tfs && !Array.isArray(tfs) && typeof tfs === 'object') {
    const prendre = v => (Array.isArray(v) ? v : (v ? [v] : [])).map(String);
    roles.contexte = prendre(tfs.context || tfs.contexte);
    roles.confirmation = prendre(tfs.confirmation);
    roles.execution = prendre(tfs.execution || tfs.entree);
    roles.surveillance = prendre(tfs.surveillance || tfs.veille);
    if (roles.contexte.length || roles.confirmation.length || roles.execution.length) {
      return { ...roles, source: 'declares' };
    }
  }

  const liste = Array.isArray(tfs) ? tfs.map(String) : [];
  const classables = liste
    .map(tf => ({ tf, min: minutes(tf) }))
    .filter(x => Number.isFinite(x.min))
    .sort((a, b) => b.min - a.min);

  if (!classables.length) {
    return { ...roles, source: 'absents', motif: 'la fiche ne déclare aucun timeframe' };
  }
  if (classables.length === 1) {
    return { ...roles, execution: [classables[0].tf], source: 'deduits' };
  }
  roles.contexte = [classables[0].tf];
  roles.execution = [classables[classables.length - 1].tf];
  roles.confirmation = classables.slice(1, -1).map(x => x.tf);
  return { ...roles, source: 'deduits' };
}

/** Liste ordonnée des unités à analyser, avec leur rôle. */
function unitesOrdonnees(fiche) {
  const roles = rolesDe(fiche);
  const sortie = [];
  for (const role of ORDRE_ROLES) {
    for (const tf of roles[role]) {
      if (!sortie.some(x => x.tf === tf)) sortie.push({ tf, role });
    }
  }
  return { unites: sortie, roles };
}

/**
 * Confluence PROPRE à une stratégie.
 *
 * @param {object} fiche     la fiche (ou un profil normalisé)
 * @param {object} deps      { chargerUnite(tf) -> Promise<verdict|null> }
 */
async function confluenceStrategie(fiche, deps = {}) {
  const { unites, roles } = unitesOrdonnees(fiche);
  if (!unites.length) {
    return { aligne: false, score: 0, direction: 'NEUTRE', detail: [], parRole: {},
      motif: 'aucun timeframe déclaré : confluence non calculable', source: roles.source };
  }
  if (typeof deps.chargerUnite !== 'function') {
    return { aligne: false, score: 0, direction: 'NEUTRE', detail: [], parRole: {},
      motif: 'aucun chargeur d’unité fourni', source: roles.source };
  }

  const parTF = [];
  for (const u of unites) {
    let verdict = null;
    let erreur = null;
    try { verdict = await deps.chargerUnite(u.tf, u.role); } catch (e) { erreur = e.message; }
    parTF.push({ tf: u.tf, role: u.role, verdict, erreur });
  }

  return evaluerConfluence(parTF,unites,roles,deps);
}

function evaluerConfluence(parTF,unites,roles,deps={}) {
  const requises = parTF.filter(x => x.role !== 'surveillance');
  const detailComplet = parTF.map(x => ({tf:x.tf,role:x.role,direction:x.verdict?.direction || null,status:x.verdict?.status || null,erreur:x.erreur}));
  const manquantes = requises.filter(x => !x.verdict || !['BUY','SELL'].includes(x.verdict.direction) || (deps.exigerConfirmation === true && ['execution','confirmation'].includes(x.role) && x.verdict.status !== 'confirme'));
  if (!roles.execution.length || !requises.some(x=>x.role==='execution') || manquantes.length) {
    return {aligne:false,score:0,direction:'NEUTRE',detail:detailComplet,parRole:{},source:roles.source,
      unites:unites.map(u=>u.tf),manquantes:manquantes.map(x=>x.tf),
      motif:!roles.execution.length?'unité d’exécution non déclarée':'unités requises absentes, sans direction ou non confirmées : '+manquantes.map(x=>x.tf).join(', ')};
  }
  const exploitables = requises.filter(x => x.verdict);
  if (!exploitables.length) {
    return { aligne: false, score: 0, direction: 'NEUTRE', detail: parTF, parRole: {},
      motif: 'aucune unité exploitable (données absentes)', source: roles.source };
  }

  const Signals = require('../engine/signals');
  // L'exécution est TOUJOURS en tête : c'est elle qui porte la direction.
  const conf = Signals.confluence(exploitables, {
    seuilAlignes: Number.isFinite(deps.seuilAlignes) ? deps.seuilAlignes : undefined
  });

  const parRole = {};
  for (const x of exploitables) {
    parRole[x.role] = parRole[x.role] || [];
    parRole[x.role].push(x.tf);
  }

  // Conflit explicite : le contexte et l'exécution ne disent pas la même chose.
  const dirRole = role => {
    const v = exploitables.filter(x => x.role === role && x.verdict.direction
      && x.verdict.direction !== 'NEUTRE');
    return v.length ? v[0].verdict.direction : null;
  };
  const dCtx = dirRole('contexte');
  const dExec = dirRole('execution') || conf.direction;
  const conflit = dCtx && dExec && dCtx !== dExec
    ? `contexte ${dCtx} contre exécution ${dExec}` : null;

  // Un contexte qui dit SELL et une exécution qui dit BUY ne sont PAS un
  // alignement, même si la majorité des unités est d'accord. Mesuré sur
  // strategy_trend : 1d SELL · 4h BUY · 1h BUY rendait `aligne: true`.
  if (conflit) {
    return {
      ...conf,
      aligne: false,
      score: 0,
      conflit,
      motif: `conflit de timeframes : ${conflit}`,
      parRole,
      source: roles.source,
      unites: unites.map(u => u.tf),
      detail: detailComplet
    };
  }

  const contradictoires = exploitables.filter(x => x.verdict.direction !== dExec);
  if (contradictoires.length) {
    return {...conf,aligne:false,score:0,conflit:'unités requises contre exécution '+dExec,
      motif:'conflit de timeframes : '+contradictoires.map(x=>x.tf).join(', '),
      parRole,source:roles.source,unites:unites.map(u=>u.tf),detail:detailComplet};
  }
  return {
    ...conf,
    conflit,
    parRole,
    source: roles.source,
    unites: unites.map(u => u.tf),
    detail: detailComplet
  };
}

// Market timestamps denote the OPEN of each candle. Only completed intervals
// at the decision instant can contribute, even if a provider marks them closed.
function cloturesA(candles, tf, at) {
  const ms = minutes(tf) * 60000;
  if (!Number.isFinite(at) || !Number.isFinite(ms) || ms <= 0) return [];
  return (candles || []).filter(c => c && c.closed === true && Number.isFinite(c.t) && c.t + ms <= at);
}
function tfCanonique(tf) {
  const m = minutes(tf);
  return ({1:'1m',5:'5m',15:'15m',30:'30m',60:'1h',240:'4h',1440:'1d'})[m] || null;
}
async function confluencesDecision(profils, docs, deps) {
  const result = Object.create(null);
  const cache = new Map();
  const charger = tf => {
    if (!cache.has(tf)) cache.set(tf, Promise.resolve().then(() => deps.chargerBougies(tf)));
    return cache.get(tf);
  };
  for (const profil of profils || []) {
    if (!profil || !profil.id) continue;
    const key = 'strat:' + profil.id;
    const doc = (docs || []).find(d => d.id === profil.id);
    const declared = doc?.moteur?.timeframes ?? doc?.timeframes ?? doc?.structured?.rules?.timeframes;
    const fiche = {timeframes: declared ?? profil.timeframesDeclares ?? profil.timeframes};
    const {unites,roles} = unitesOrdonnees(fiche);
    const refusal = motif => ({aligne:false,score:0,direction:'NEUTRE',detail:[],motif,at:deps.at});
    if (profil.executable === false || profil.partiel || profil.timeframesRefusees?.length) {
      result[key] = refusal('profil de stratégie non exécutable'); continue;
    }
    if (!Number.isFinite(deps.at) || !roles.execution.map(tfCanonique).includes(deps.tf)) {
      result[key] = refusal('unité de décision hors exécution déclarée'); continue;
    }
    const rawUnits = ORDRE_ROLES.flatMap(role=>roles[role]);
    const canonical = rawUnits.map(tfCanonique);
    if (canonical.some(x=>!x) || new Set(canonical).size!==canonical.length) {
      result[key] = refusal('unités invalides ou répétées sous plusieurs rôles'); continue;
    }
    try {
      const conf = await confluenceStrategie(fiche, {
        seuilAlignes: profil.seuilAlignes ?? undefined,
        exigerConfirmation: true,
        chargerUnite: async (tf,role) => {
          const unit = tfCanonique(tf);
          const feed = await charger(unit);
          if (!feed || feed.offline || feed.source === 'cache' || feed.provider !== deps.provider) return null;
          const bars = cloturesA(feed.candles, unit, deps.at).slice(-300);
          if (bars.length < 20 || !deps.qualite(bars,unit,deps.at)) return null;
          return deps.detecter(bars,unit,profil,role);
        }
      });
      result[key] = {...conf,at:deps.at};
    } catch (e) { result[key] = refusal('confluence indisponible : '+String(e.message).slice(0,160)); }
  }
  return result;
}
// Shared live adapter, with one timestamp and no generic strategy fallback.
async function confluencesLive({profils,market,signals,quality,symbol,tf,provider,feed,docs=[]}) {
  const base = cloturesA(feed?.candles,tf,Date.now());
  const duration = minutes(tf)*60000;
  const at = base.length ? base.at(-1).t+duration : NaN;
  return confluencesDecision(profils,docs,{
    tf,provider,at,
    chargerBougies: unit=>unit===tf?feed:market.getCandles(symbol,unit,300,provider),
    qualite:(bars,unit,time)=>quality.analyserClotures(bars,{timeframe:unit,maintenant:time}).ok,
    detecter:(bars,unit,profil)=>signals.detect(bars,{symbol,timeframe:unit},{...profil,strict:true})
  });
}
// Research uses the very same role evaluator. No fetch, live cache or future
// candle is accessible from a historical step.
function confluencesHistoriques(profils,{tf,at,provider,base,series,qualite,detecter}) {
  const result=Object.create(null), missing=[];
  for(const p of profils||[]) {
    if(!p?.id)continue;
    const key='strat:'+p.id;
    const {unites,roles}=unitesOrdonnees({timeframes:p.timeframesDeclares??p.timeframes});
    const units=ORDRE_ROLES.flatMap(role=>roles[role]).map(tfCanonique);
    const refuse=motif=>({aligne:false,score:0,direction:'NEUTRE',detail:[],motif,at});
    if(p.executable===false||p.partiel||p.timeframesRefusees?.length||!Number.isFinite(at)||
      !roles.execution.map(tfCanonique).includes(tf)||units.some(x=>!x)||new Set(units).size!==units.length) {
      result[key]=refuse('Contrat MTF historique invalide');missing.push(key+':contrat');continue;
    }
    const parTF=unites.map(u=>{
      const unit=tfCanonique(u.tf);
      const input=unit===tf?base:series[unit]?.candles;
      const sameSource=unit===tf||series[unit]?.provider===provider;
      const bars=sameSource?cloturesA(input,unit,at).slice(-300):[];
      let verdict=null,erreur=null;
      try{
        if(bars.length<20||!qualite(bars,unit,at))throw Error('Historique insuffisant ou non fiable');
        verdict=detecter(bars,unit,p,u.role);
      }catch(e){erreur=String(e.message);if(u.role!=='surveillance')missing.push(key+':'+unit);}
      return {...u,verdict,erreur};
    });
    result[key]={...evaluerConfluence(parTF,unites,roles,{seuilAlignes:p.seuilAlignes,exigerConfirmation:true}),at};
  }
  return {confluencesStrategie:result,manquantes:missing};
}
module.exports = { rolesDe, unitesOrdonnees, confluenceStrategie, minutes, ORDRE_ROLES, cloturesA, tfCanonique, confluencesDecision, confluencesLive, confluencesHistoriques };
