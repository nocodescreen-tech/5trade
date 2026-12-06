'use strict';
const normalize=v=>String(v??'').trim().toLowerCase();
const list=v=>Array.isArray(v)?v.map(normalize).filter(Boolean):[];
const {marchesDeclares,normaliserUnites,normaliserEtapes,CLASSES_CONNUES}=require('./strategy-contract');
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
 if(tf&&timeframe&&(!tfs.length||!tfs.includes(O.tfCanonique(timeframe))))return {ok:false,reason:'unité hors exécution déclarée par la stratégie'};
 const regimes=list(p.regimes);
 if(regimes.length&&(!regime||normalize(regime)==='unknown'||!regimes.includes(normalize(regime))))return {ok:false,reason:'régime incompatible ou inconnu ('+regime+')'};
 return {ok:true};
}
function profilDeclare(doc, profileFor) {
  if (!doc || doc.actif===false) return {id:doc?.id,executable:false,motif:doc?'stratégie désactivée':'stratégie introuvable'};
  const p = profileFor(doc);
  const m = doc.moteur;
  const marches = marchesDeclares(doc);
  const regimes = [p.regimes,m?.regimes].find(v=>Array.isArray(v)&&v.length)||null;
  const raw = m?.timeframes ?? doc.timeframes ?? doc.structured?.rules?.timeframes;
  const tf = normaliserUnites(raw);
  const stages = normaliserEtapes(m?.roleStages ?? doc.roleStages,p.regles || [],tf.timeframes);
  const manquants = [];
  if (!m || !Array.isArray(m.regles) || !m.regles.length) manquants.push('description seule : moteur de règles explicite requis');
  if (!marches.length) manquants.push('marchés non déclarés');
  if (marches.some(x=>x!=='*'&&!CLASSES_CONNUES.includes(x))) manquants.push('marché inconnu dans la fiche');
  manquants.push(...tf.erreurs,...stages.erreurs);
  if (!executable(p)) manquants.push(p.motif || 'règles de stratégie non exécutables');
  // A threshold requiring every rule is equivalent to explicit obligations.
  const obligatoires = p.obligatoires?.length ? p.obligatoires
    : p.regles?.length && p.seuilRegles===p.regles.length ? p.regles : [];
  const stagesRequired=['context','setup','confirmation','execution'].flatMap(role=>tf.timeframes[role] || []);
  const timeframes=[...tf.timeframes.execution, ...(tf.timeframes.confirmation || []), ...(tf.timeframes.setup || []),
    ...(tf.timeframes.context || []), ...(tf.timeframes.refinement || []), ...(tf.timeframes.surveillance || [])];
  const seuilAlignes=Number.isInteger(m?.seuilAlignes)?Math.min(stagesRequired.length,m.seuilAlignes):stagesRequired.length;
  if (m?.seuilAlignes!=null && (!Number.isInteger(m.seuilAlignes)||m.seuilAlignes<1||m.seuilAlignes>stagesRequired.length))
    manquants.push('seuil MTF supérieur au nombre d’unités obligatoires ou invalide');
  return {...p,obligatoires,marches,regimes,timeframes,seuilAlignes,timeframesDeclares:tf.timeframes,roleStages:stages.roleStages,
    executable:manquants.length===0, ...(manquants.length?{motif:[...new Set(manquants)].join(' · ')}:{})};
}

function selectedProfiles(ids,docs,profileFor) {
 if(!Array.isArray(ids)||!ids.length)return [];
 const byId=new Map((docs||[]).map(d=>[d.id,d]));
 return [...new Set(ids)].map(id=>{
  const doc=byId.get(id);
  if(!doc||doc.actif===false)return {id,executable:false,motif:doc?'stratégie désactivée':'stratégie introuvable'};
  return profilDeclare(doc,profileFor);
 });
}
function activeMarket(m,actifs){
 return !!(m?.symbol&&m?.provider&&Array.isArray(actifs)&&actifs.some(a=>a?.actif!==false&&normalize(a?.symbol)===normalize(m.symbol)&&normalize(a?.provider)===normalize(m.provider)));
}
module.exports={executable,compatible,profilDeclare,selectedProfiles,activeMarket};
