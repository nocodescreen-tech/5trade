'use strict';
const normalize=v=>String(v??'').trim().toLowerCase();
const list=v=>Array.isArray(v)?v.map(normalize).filter(Boolean):[];
function executable(p){
 return !!(p&&p.executable!==false&&p.actif!==false&&!p.partiel&&!p.reglesEcartees?.length&&!p.filtresEcartes?.length&&!p.timeframesRefusees?.length&&Array.isArray(p.regles)&&p.regles.length);
}
function compatible(p,{classe,timeframe,regime}={}){
 if(!p)return {ok:true};
 if(!executable(p))return {ok:false,reason:'stratégie non exécutable'};
 const markets=list(p.marches);
 if(markets.length&&!markets.includes('*')&&!markets.includes(normalize(classe)))return {ok:false,reason:'stratégie incompatible avec '+classe};
 const O=require('./orchestrateur-tf');
 const tf=p.timeframesDeclares??p.timeframes;
 const roles=O.rolesDe({timeframes:tf});
 const tfs=roles.execution.map(O.tfCanonique).filter(Boolean);
 if(tf&&(!tfs.length||!tfs.includes(O.tfCanonique(timeframe))))return {ok:false,reason:'unité hors exécution déclarée par la stratégie'};
 const regimes=list(p.regimes);
 if(regimes.length&&(!regime||normalize(regime)==='unknown'||!regimes.includes(normalize(regime))))return {ok:false,reason:'régime incompatible ou inconnu ('+regime+')'};
 return {ok:true};
}
function selectedProfiles(ids,docs,profileFor){
 if(!Array.isArray(ids)||!ids.length)return [];
 const byId=new Map((docs||[]).map(d=>[d.id,d]));
 return [...new Set(ids)].map(id=>{
  const doc=byId.get(id);
  if(!doc||doc.actif===false)return {id,executable:false,motif:doc?'stratégie désactivée':'stratégie introuvable'};
  const p=profileFor(doc);
  const marches=[doc.supportedMarkets,doc.marches,doc.structured?.supportedMarkets,doc.moteur?.marches,doc.moteur?.markets].find(v=>Array.isArray(v)&&v.length)||[];
  const regimes=[p.regimes,doc.moteur?.regimes].find(v=>Array.isArray(v)&&v.length)||null;
  return {...p,marches,regimes,executable:executable(p)};
 });
}
function activeMarket(m,actifs){
 return !!(m?.symbol&&m?.provider&&Array.isArray(actifs)&&actifs.some(a=>a?.actif!==false&&normalize(a?.symbol)===normalize(m.symbol)&&normalize(a?.provider)===normalize(m.provider)));
}
module.exports={executable,compatible,selectedProfiles,activeMarket};
