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
 * Le parcours part du contexte et descend vers l'entrée. Un raffinement
 * déclaré rend une observation séparée ; il ne transforme jamais une
 * absence de trigger en entrée. Une fiche mono-UT reste mono-UT.
 */

const ORDRE_ROLES = ['contexte', 'setup', 'confirmation', 'execution', 'refinement', 'surveillance'];
const OPTIONAL = new Set(['refinement','surveillance']);
const isOptionalRole = role => OPTIONAL.has(role);
const {ouvrirEtape,verifierAllocation} = require('./role-pipeline');

/** Durée approximative en minutes, pour classer les unités. */
function minutes(tf) {
  const t = String(tf || '').trim().toUpperCase();
  if(t==='DAILY'||t==='DAILY1')return 1440;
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

  const roles = { contexte: [], setup: [], confirmation: [], execution: [], refinement: [], surveillance: [] };

  if (tfs && !Array.isArray(tfs) && typeof tfs === 'object') {
    const src = tfs.roles && typeof tfs.roles === 'object' ? tfs.roles : tfs;
    const prendre = v => (Array.isArray(v) ? v : (v ? [v] : [])).map(String);
    roles.contexte = prendre(src.context || src.contexte || src.reference);
    roles.setup = prendre(src.setup ?? src.preparation ?? src.zones ?? src.structure);
    roles.confirmation = prendre(src.confirmation ?? src.liquidity);
    roles.execution = prendre(src.execution || src.entree || src.trigger);
    roles.refinement = prendre(src.refinement ?? src.affinement);
    roles.surveillance = prendre(src.surveillance || src.veille || src.tracking);
    if (ORDRE_ROLES.some(role => roles[role].length)) {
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
    for (const tf of [...roles[role]].sort((a,b)=>minutes(b)-minutes(a))) {
      const existing = sortie.find(x => x.tf === tf);
      if (existing) {
        if (!existing.roles.includes(role)) existing.roles.push(role);
      } else {
        sortie.push({ tf, role, roles: [role] });
      }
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
    try { verdict = await deps.chargerUnite(u.tf, u.role, precedence(parTF)); } catch (e) { erreur = e.message; }
    parTF.push({ tf: u.tf, role: u.role, verdict, erreur });
  }

  return evaluerConfluence(parTF,unites,roles,deps);
}

function precedence(prior) {
  return prior.map(x=>({
    tf:x.tf,role:x.role,direction:x.verdict?.direction??null,support:x.verdict?.support===true,
    contexteNeutre:x.verdict?.contexteNeutre===true,candleCloseAt:x.verdict?.candleCloseAt??null
  }));
}

function detailsFor(parTF) {
  return parTF.map(x => ({
    tf:x.tf,role:x.role,direction:x.verdict?.direction || null,status:x.verdict?.status || null,erreur:x.erreur,
    ...(x.verdict?.pipelineRole ? {
      support:x.verdict.support===true,contexteNeutre:x.verdict.contexteNeutre===true,
      candleAt:x.verdict.candleAt,candleCloseAt:x.verdict.candleCloseAt,
      raison:x.verdict.raison,preuves:x.verdict.preuves??[],regles:x.verdict.regles??[],
      ...(x.role==='refinement'?{indicatif:true,niveauxIndicatifs:x.verdict.niveauxIndicatifs??null}:{})
    }:{})
  }));
}

function evaluerConfluence(parTF,unites,roles,deps={}) {
  const requises = parTF.filter(x => !isOptionalRole(x.role));
  const enEtapes=deps.enEtapes===true;
  const execution=requises.find(x=>x.role==='execution');
  const detailComplet = detailsFor(!enEtapes&&execution?[execution,...parTF.filter(x=>x!==execution)]:parTF);
  const meta=enEtapes?{
    pipeline:'role-v1',executionProfile:execution?.verdict?.executionProfile??null,
    affinements:detailComplet.filter(x=>x.role==='refinement')
  }:{};
  // Dérive le biais directionnel depuis la tendance structurelle pour contexte/confirmation si direction === 'NEUTRE'
  for (const x of requises) {
    if (x !== execution && x.verdict && (!['BUY', 'SELL'].includes(x.verdict.direction)) && x.verdict.trend) {
      const tr = String(x.verdict.trend).toLowerCase();
      if (/bullish|hauss/.test(tr)) x.verdict = { ...x.verdict, direction: 'BUY', derivedFromTrend: true };
      else if (/bearish|baiss/.test(tr)) x.verdict = { ...x.verdict, direction: 'SELL', derivedFromTrend: true };
    }
  }
  const manquantes = requises.filter(x => !x.verdict ||
    (!['BUY','SELL'].includes(x.verdict.direction) && !(x.role==='contexte' && x.verdict.contexteNeutre===true)) ||
    (deps.exigerConfirmation === true && ['execution','confirmation','setup'].includes(x.role) && x.verdict.status !== 'confirme'));
  const refuserConflit = (exec,conflict) => ({
    ...meta,aligne:false,score:0,direction:exec||'NEUTRE',detail:detailComplet,parRole:{},source:roles.source,
    unites:unites.map(u=>u.tf),conflit:conflict,motif:'conflit de timeframes : '+conflict
  });
  if(enEtapes&&execution&&['BUY','SELL'].includes(execution.verdict?.direction)){
    const opposition=requises.find(x=>x!==execution&&['BUY','SELL'].includes(x.verdict?.direction)&&x.verdict.direction!==execution.verdict.direction);
    if(opposition)return refuserConflit(execution.verdict.direction,opposition.role+' '+opposition.tf+' '+opposition.verdict.direction+' contre exécution '+execution.verdict.direction);
  }
  if (!roles.execution.length || !execution || manquantes.length) {
    return {...meta,aligne:false,score:0,direction:'NEUTRE',detail:detailComplet,parRole:{},source:roles.source,
      unites:unites.map(u=>u.tf),manquantes:manquantes.map(x=>x.tf),
      motif:!roles.execution.length?'unité d’exécution non déclarée':'unités requises absentes, sans direction ou non confirmées : '+manquantes.map(x=>x.tf).join(', ')};
  }
  if(enEtapes){
    const direction=execution.verdict.direction,stats={};
    for(const x of requises)(stats[x.role]??=[]).push(x.tf);
    const directionnelles=requises.filter(x=>x.verdict?.contexteNeutre!==true);
    const appuis=directionnelles.filter(x=>x.verdict?.support===true&&x.verdict.direction===direction);
    const aligne=appuis.length>0&&requises.every(x=>x.verdict.contexteNeutre===true||appuis.includes(x));
    return {...meta,aligne,direction,score:directionnelles.length?+(appuis.length/directionnelles.length).toFixed(3):0,
      nbAlignes:appuis.length,nbConfirmees:appuis.filter(x=>x.verdict.status==='confirme').length,
      total:directionnelles.length,seuilAlignes:directionnelles.length,tfTravail:execution.tf,
      tfSuperieure:requises[0]?.tf??execution.tf,tendanceSuperieure:requises[0]?.verdict?.trend??null,
      contreTendance:false,conflit:null,parRole:stats,source:roles.source,detail:detailComplet,unites:unites.map(x=>x.tf),
      ...(aligne?{}:{motif:'Preuves d’une ou plusieurs étapes requises non concordantes.'})};
  }

  // Compatibilité des analyseurs injectés : l'ancienne fonction appelle
  // l'exécution en tête même si la collecte réelle descend depuis le contexte.
  const exploitables = [execution,...requises.filter(x=>x!==execution).reverse()];
  const Signals = require('../engine/signals');
  const conf = Signals.confluence(exploitables, {
    seuilAlignes: Number.isFinite(deps.seuilAlignes) ? deps.seuilAlignes : undefined
  });
  const parRole = {};
  for (const x of exploitables) (parRole[x.role]??=[]).push(x.tf);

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
  return ({1:'1m',5:'5m',15:'15m',30:'30m',60:'1h',120:'2h',240:'4h',480:'8h',1440:'1d',10080:'1w'})[m] || null;
}
function contratParcours(fiche, tf) {
  const tfTravail=tfCanonique(tf);
  const {unites,roles}=unitesOrdonnees(fiche);
  const rawUnits=ORDRE_ROLES.flatMap(role=>roles[role]);
  const canonical=rawUnits.map(tfCanonique);
  if ((Array.isArray(fiche.timeframes)&&fiche.timeframes.some(x=>!tfCanonique(x)))||
      canonical.some(x=>!x)||new Set(canonical).size!==canonical.length)
    return {erreur:'unités invalides ou répétées sous plusieurs rôles'};
  if(!roles.execution.map(tfCanonique).includes(tfTravail))
    return {erreur:'unité de décision hors exécution déclarée'};
  const actives=unites.filter(u=>u.role!=='execution'||tfCanonique(u.tf)===tfTravail);
  // Plusieurs UT d'exécution sont des alternatives déclarées, pas des
  // confirmations à accumuler. Les autres rôles respectent la hiérarchie.
  let duree=Infinity;
  for(const u of actives.filter(x=>x.role!=='surveillance')){
    const d=minutes(u.tf);
    if(d>=duree)return {erreur:'les unités doivent décroître du contexte au raffinement'};
    duree=d;
  }
  return {unites:actives,roles:{...roles,execution:actives.filter(x=>x.role==='execution').map(x=>x.tf)}};
}

function lireEtape(deps,bars,unit,profil,role,precedents) {
  if(deps.symbol&&deps.signals) {
    return ouvrirEtape({bars,tf:unit,role,profile:profil,symbol:deps.symbol,provider:deps.provider,at:deps.at,
      closeAt:bars.at(-1)?.t+minutes(unit)*60000,precedents,signals:deps.signals});
  }
  return deps.detecter(bars,unit,profil,role,precedents);
}
function ignorerAffinement(role,parTF,deps) {
  if(role!=='refinement'||!deps.symbol||!deps.signals)return false;
  const execution=parTF.find(x=>x.role==='execution')?.verdict;
  return execution?.support!==true||execution?.status!=='confirme';
}
const affinageEnAttente = () => ({
  pipelineRole:'refinement',status:'non_evalue',direction:'NEUTRE',
  candleAt:null,candleCloseAt:null,raison:'Affinement facultatif : déclenchement principal non confirmé.'
});
const erreurUnite = 'Historique insuffisant ou non fiable';
function collecterBougies(feed,unit,deps){
  if(!feed||feed.offline||feed.source==='cache'||!deps.provider||feed.provider!==deps.provider)
    throw Error('Fournisseur de données indisponible ou différent.');
  const bars=cloturesA(feed.candles,unit,deps.at).slice(-300);
  if(bars.length<20)throw Error(erreurUnite+' : '+bars.length+'/20 bougies clôturées');
  const checked=deps.qualite(bars,unit,deps.at);
  if(checked!==true&&checked?.ok!==true)throw Object.assign(Error(erreurUnite+(checked?.reason?' : '+checked.reason:'')),{code:checked?.volatilityBlocked===true?'RESEARCH_VOLATILITY_GUARD':'HISTORY_QUALITY'});
  return bars;
}
const params = (profil,deps) => ({seuilAlignes:profil.seuilAlignes??undefined,exigerConfirmation:true,enEtapes:!!(deps.symbol&&deps.signals)});
const profilValide=p=>p.executable!==false&&p.actif!==false&&!p.partiel&&!p.timeframesRefusees?.length;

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
    const effective=profil.roleStages?profil:{...profil,roleStages:doc?.moteur?.roleStages??doc?.roleStages};
    const refusal = motif => ({aligne:false,score:0,direction:'NEUTRE',detail:[],motif,at:deps.at});
    if (!profilValide(profil)) { result[key] = refusal('profil de stratégie non exécutable'); continue; }
    if (!Number.isFinite(deps.at)) { result[key]=refusal('instant de décision invalide');continue; }
    const {unites,roles,erreur}=contratParcours(fiche,deps.tf);
    if(erreur){result[key]=refusal(erreur);continue;}
    const allocation=deps.symbol&&deps.signals?verifierAllocation(effective,roles):null;
    if(allocation){result[key]=refusal(allocation);continue;}
    try {
      const parTF=[];
      for(const {tf,role} of unites){
        if(ignorerAffinement(role,parTF,deps)){parTF.push({tf,role,verdict:affinageEnAttente(),erreur:null});continue;}
        const unit=tfCanonique(tf);
        try{
          const feed=await charger(unit), bars=collecterBougies(feed,unit,deps);
          const ref=lireEtape(deps,bars,unit,effective,role,precedence(parTF));
          parTF.push({tf,role,verdict:ref,erreur:null});
        }catch(e){
          // Load failures previously returned null without a reason. Keep the
          // detailed reason in the staged API, and preserve legacy parity.
          parTF.push({tf,role,verdict:null,erreur:String(e.message).slice(0,160)});
        }
      }
      const syncSeries = [];
      for (const { tf } of unites) {
        const unit = tfCanonique(tf);
        if (!cache.has(unit)) continue;
        try {
          const feed = await cache.get(unit);
          const bars = cloturesA(feed?.candles, unit, deps.at);
          if (bars.length) syncSeries.push({ timeframe: unit, bougies: bars });
        } catch {}
      }
      let syncWarning = null;
      if (syncSeries.length >= 2) {
        try {
          const Qualite = require('../data-engine/quality');
          const sync = Qualite.synchroniser(syncSeries, { maintenant: deps.at });
          if (sync && sync.aligne === false) syncWarning = sync;
        } catch {}
      }
      result[key]={...evaluerConfluence(parTF,unites,roles,params(profil,deps)),...(syncWarning?{sync:syncWarning}:{}),at:deps.at};
    } catch (e) { result[key] = refusal('confluence indisponible : '+String(e.message).slice(0,160)); }
  }
  return result;
}
// Shared live adapter, with one timestamp and no generic strategy fallback.
async function confluencesLive({profils,market,signals,quality,symbol,tf,provider,feed,docs=[]}) {
  const base = cloturesA(feed?.candles,tf,Date.now());
  const duration = minutes(tf)*60000;
  const at = base.length ? base.at(-1).t+duration : NaN;
  const infoCls = require('../market-intelligence/instrument-classifier').classifier(symbol, { provider });
  const ignorerFermeturesMarche = infoCls.reconnu && !infoCls.continu;
  return confluencesDecision(profils,docs,{
    tf,provider,at,symbol,signals,
    chargerBougies: unit=>unit===tf?feed:market.getCandles(symbol,unit,300,provider),
    qualite:(bars,unit,time)=>quality.analyserClotures(bars,{timeframe:unit,maintenant:time,ignorerFermeturesMarche}).ok
  });
}
// Replay calls the same staged evaluator, but cannot acquire a live cache or
// inspect a candle whose interval had not finished at the decision timestamp.
function confluencesHistoriques(profils,{tf,at,provider,base,series,qualite,detecter,symbol,signals,etapeCache}) {
  const result=Object.create(null), missing=[],qualityBlocks=[];
  const deps={tf,at,provider,qualite,detecter,symbol,signals};
  for(const p of profils||[]) {
    if(!p?.id)continue;
    const key='strat:'+p.id;
    const {unites,roles,erreur}=contratParcours({timeframes:p.timeframesDeclares??p.timeframes},tf);
    const refuse=motif=>({aligne:false,score:0,direction:'NEUTRE',detail:[],motif,at});
    if(!profilValide(p)||!Number.isFinite(at)||erreur) {
      result[key]=refuse('Contrat MTF historique invalide'+(erreur?' : '+erreur:''));missing.push(key+':contrat');continue;
    }
    const allocation=deps.symbol&&deps.signals?verifierAllocation(p,roles):null;
    if(allocation){result[key]=refuse(allocation);missing.push(key+':contrat');continue;}
    const parTF=[];
    for(const u of unites){
      if(ignorerAffinement(u.role,parTF,deps)){parTF.push({...u,verdict:affinageEnAttente(),erreur:null});continue;}
      const unit=tfCanonique(u.tf);
      const feed=unit===tf?{provider,candles:base}:series?.[unit];
      let verdict=null,erreur=null;
      try{
        const bars=collecterBougies(feed,unit,deps);
        const prec=precedence(parTF);
        const cKey=etapeCache&&unit!==tf&&bars.length?JSON.stringify([p.id,unit,u.role,bars[0].t,bars.at(-1).t,bars.length,prec]):null;
        if(cKey&&etapeCache.has(cKey))verdict=etapeCache.get(cKey);
        else{verdict=lireEtape(deps,bars,unit,p,u.role,prec);if(cKey)etapeCache.set(cKey,verdict);}
      }catch(e){erreur=String(e.message).slice(0,160);if(!isOptionalRole(u.role)){if(e.code==='RESEARCH_VOLATILITY_GUARD')qualityBlocks.push({id:key,unit,role:u.role,reason:erreur});else missing.push(key+':'+unit);}}
      parTF.push({...u,verdict,erreur});
    }
    result[key]={...evaluerConfluence(parTF,unites,roles,params(p,deps)),at};
  }
  return {confluencesStrategie:result,manquantes:missing,qualityBlocks};
}
module.exports = { rolesDe, unitesOrdonnees, confluenceStrategie, minutes, ORDRE_ROLES, cloturesA, tfCanonique, confluencesDecision, confluencesLive, confluencesHistoriques, contratParcours, isOptionalRole };
