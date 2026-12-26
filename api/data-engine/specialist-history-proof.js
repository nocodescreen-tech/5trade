'use strict';
// Additive evidence for a frozen research variant, not a qualification.
// Preserve the raw JSON digests and never read, repair or mutate an archive.
const crypto=require('node:crypto');
const OHLCV=require('./ohlcv-proof');
const {TF_MS}=require('../core/timeframes');
const {gaps}=require('../strategy-engine/research-session-gaps');
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const VERSION='specialist-replay-inputs-v1';
function describe(rows,{symbol,provider,tf,requested,asOf,source,role}){
 const step=TF_MS[tf],ohlcvProof=OHLCV.fingerprint(rows,{symbol,provider,tf,asOf});
 const from=rows[0]?.t,to=rows.length?rows.at(-1).t+step:null;
 const valid=ohlcvProof.status==='available';
 const aligned=valid&&rows.every(b=>b.t%step===0);
 const spans=aligned?gaps(rows,step):null;
 const continuous=Array.isArray(spans)&&spans.length===0;
 const tailAligned=valid&&asOf-to>=0&&asOf-to<step;
 // Only a measured internal window, not evidence of a synchronization
 // operation, external calendar, missing history outside it, or repair.
 const reason=!valid?'Empreinte canonique indisponible : '+ohlcvProof.reason:
  !aligned?'Ouvertures UTC hors grille : couverture non vérifiée.':
  !continuous?'Discontinuité interne : aucune fermeture ou réparation attestée.':
  !tailAligned?'Fin de série non alignée sur la clôture finale du rejeu.':
  'Continuité interne et fin alignée observées sur la série fournie ; aucune opération de synchronisation, fermeture externe ou réparation vérifiée dans ce rejeu.';
 return {timeframe:tf,role,requested,count:rows.length,source,from,to,sha256:hash(rows),ohlcvProof,
  requestedComplete:rows.length>=requested,observedWindow:{from,to,count:rows.length,scope:'interieur_de_la_serie_fournie',asOf},
  continuity:aligned?continuous:null,tailAligned:valid?tailAligned:null,
  etatSynchronisation:continuous&&tailAligned?'continuite_interne_verifiee':'non_verifie',
  raisonSynchronisation:reason,
  // On a valid contiguous scope there are provably no internal gaps. For
  // an invalid/non-contiguous scope no calendar categorization is inferred.
  trousReels:continuous?[]:null,trousNonVerifies:spans&&!continuous?spans.map(g=>({...g,reason:'discontinuité non caractérisée'})):null,
  fermeturesConfirmees:null,segmentsRepares:null};
}
function build({series,units,symbol,provider,source,requested,requestedByUnit,asOf}){
 const common={symbol,provider,source,asOf};
 const data=describe(series.fenetre,{...common,tf:units.M5,requested,role:'fenetre_rejeu'});
 const dataMtf=Object.entries(units).map(([k,tf])=>describe(series[k],{...common,tf,requested:requestedByUnit[k],role:k==='M5'?'serie_execution_avec_chauffe':'serie_mtf'}));
 const entries=[data,...dataMtf].map(d=>({role:d.role,timeframe:d.timeframe,status:d.ohlcvProof.status,
  ...(d.ohlcvProof.status==='available'?{scope:d.ohlcvProof.scope,window:d.ohlcvProof.window,sha256:d.ohlcvProof.sha256}:{reason:d.ohlcvProof.reason})}));
 const available=entries.every(x=>x.status==='available');
 const ohlcvManifest={version:VERSION,status:available?'available':'partial',canonicalVersion:OHLCV.VERSION,entries,
  ...(available?{sha256:hash([VERSION,entries])}:{}),publicationAutorisee:false};
 return {data,dataMtf,ohlcvManifest};
}
module.exports={describe,build,VERSION};
