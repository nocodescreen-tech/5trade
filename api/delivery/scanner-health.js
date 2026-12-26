'use strict';
const VERSION='scanner-diagnostics-v1',TYPES=['fermeture_confirmee','strategie_incompatible','refus_moteur','configuration','non_fiable','erreur'];
const LEGACY_LIMIT=20,SAMPLE_LIMIT=4;
const clean=value=>String(value??'').replace(/(token|api[_-]?key|password|authorization|secret)\s*[:=]\s*[^\s&,;]+/gi,'$1=[masqué]').slice(0,400);
function createDiagnostics(){
 const errors=[],counts=Object.fromEntries(TYPES.map(t=>[t,0])),samples=Object.fromEntries(TYPES.map(t=>[t,[]]));
 let total=0;
 function add(type,code,message,scope={}){
  if(!Object.hasOwn(counts,type))throw Error('Catégorie scanner inconnue');
  total++;counts[type]++;
  if(errors.length<LEGACY_LIMIT)errors.push(String(message));
  if(samples[type].length<SAMPLE_LIMIT)samples[type].push({code,detail:type==='erreur'?'Erreur du traitement scanner.':clean(message),
   ...(typeof scope.symbol==='string'?{symbol:clean(scope.symbol)}:{}),...(typeof scope.provider==='string'?{provider:clean(scope.provider)}:{}),
   ...(typeof scope.tf==='string'?{tf:clean(scope.tf)}:{}),...(typeof scope.strategy==='string'?{strategy:clean(scope.strategy)}:{}),
   ...(type==='fermeture_confirmee'&&scope.calendar?.source==='trading_times'?{calendar:scope.calendar}:{})});
 }
 function summary(){
  const omitted=Object.fromEntries(TYPES.map(t=>[t,counts[t]-samples[t].length]));
  return {version:VERSION,total,parType:{...counts},echantillons:Object.fromEntries(TYPES.map(t=>[t,[...samples[t]]])),omis:omitted,
   echantillonLegacy:errors.length,omisLegacy:total-errors.length,incidentsTechniques:counts.non_fiable+counts.erreur,
   blocagesStrategie:counts.strategie_incompatible+counts.configuration,publicationAutorisee:false,ordres:false};
 }
 return {add,summary,errors};
}
function scannerStatus(auto,now=Date.now()){
 if(auto?.source!=='planificateur')return {name:'Scanner',state:'not_checked',lastRun:null,busy:false,source:'planificateur',lastAttemptAt:null,error:'Source automatique non vérifiée.',diagnosticsScan:null,publicationAutorisee:false,ordres:false,mode:'observation'};
 const cycle=auto?.dernier,d=auto?.diagnosticsScan??null;
 const valid=d?.version===VERSION&&TYPES.every(t=>Number.isSafeInteger(d.parType?.[t])&&d.parType[t]>=0)&&
   Number.isSafeInteger(d.total)&&d.total>=0&&d.total===TYPES.reduce((s,t)=>s+d.parType[t],0)&&d.incidentsTechniques===d.parType.non_fiable+d.parType.erreur&&
   d.blocagesStrategie===d.parType.strategie_incompatible+d.parType.configuration&&d.publicationAutorisee===false&&d.ordres===false;
 const oldCount=Array.isArray(auto?.erreurs)?auto.erreurs.length:0;
 const last=cycle?.at??null,at=typeof last==='number'?last:Date.parse(last);
 const age=Number.isFinite(at)&&at<=now?now-at:null;
 const maxAge=Math.max(120000,3*(Number(auto?.intervalleMin)||15)*60000);
 const failures=valid?d.incidentsTechniques+d.blocagesStrategie:oldCount;
 const requested=Object.values(cycle?.couverture||{}).reduce((s,v)=>s+(Number.isSafeInteger(v?.demandes)?v.demandes:0),0);
 const closed=valid?d.parType.fermeture_confirmee:0;
 const state=!auto?.actif?'unavailable':auto.derniereErreurCycle?'degraded':!cycle?oldCount?'degraded':'not_checked':
  failures?'degraded':!valid?'not_checked':age===null||age>maxAge?'stale':closed>0&&requested===closed?'market_closed':'observed';
 const message=valid&&d.total>0?d.total+' motif(s) · '+d.incidentsTechniques+' incident(s) techniques · '+d.blocagesStrategie+' blocage(s) de stratégie/configuration · '+closed+' fermeture(s) attestée(s)':
  oldCount?oldCount+' motif(s) échantillonnés, total non établi':'';
 return {name:'Scanner',state,lastRun:last,busy:auto?.enCours===true,source:'planificateur',lastAttemptAt:auto?.lastAttemptAt||null,
  error:message,diagnosticsScan:valid?d:null,publicationAutorisee:false,ordres:false,mode:'observation'};
}
module.exports={createDiagnostics,scannerStatus,TYPES,VERSION};
