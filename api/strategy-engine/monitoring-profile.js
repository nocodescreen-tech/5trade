'use strict';
const normalize=v=>String(v??'').trim().toLowerCase();
const list=v=>Array.isArray(v)?v.map(normalize).filter(Boolean):[];
const {marchesDeclares,normaliserUnites,normaliserEtapes,marcheConnu,marcheCompatible}=require('./strategy-contract');
function executable(p){
 return !!(p&&p.executable!==false&&p.actif!==false&&!p.partiel&&!p.reglesEcartees?.length&&!p.filtresEcartes?.length&&!p.timeframesRefusees?.length&&((Array.isArray(p.regles)&&p.regles.length)||(Array.isArray(p.operators)&&p.operators.length)));
}
function compatible(p,{classe,symbol,provider,timeframe,regime,proxy}={}){
 if(!p)return {ok:true};
 if(!executable(p))return {ok:false,reason:'stratégie non exécutable'};
 const markets=list(p.marches);
 if(markets.length&&!marcheCompatible(markets,{classe:normalize(classe),symbol,provider,proxy}))return {ok:false,reason:'stratégie incompatible avec '+classe};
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
  if (!doc) return {id:null,executable:false,motif:'stratégie introuvable'};
  const p = profileFor(doc);
  const m = doc.moteur;
  const marches = marchesDeclares(doc);
  const regimes = [p.regimes,m?.regimes].find(v=>Array.isArray(v)&&v.length)||null;
  const raw = m?.timeframes ?? doc.timeframes ?? doc.structured?.rules?.timeframes;
  const tf = normaliserUnites(raw);
  const stages = normaliserEtapes(m?.roleStages ?? doc.roleStages,p.regles || [],tf.timeframes);
  const manquants = [];
  if(doc.sourceAnalysis?.extractionMode==='sections_source_non_compilees')manquants.push('Source importée, règles non compilées');
  const SpecialistScope=require('./specialist-source-scope');
  const specialistScope=SpecialistScope.decrire(doc);
  const specialistResearchOnly=Boolean(SpecialistScope.famille(doc));
  if(specialistResearchOnly)manquants.push('Moteur spécialiste : contrat exact non implémenté, recherche uniquement');
  if (doc.actif===false) manquants.push('stratégie désactivée');
  const nonImplementees=(Array.isArray(doc.structured?.conditionsNonImplementees)
    ?doc.structured.conditionsNonImplementees:[]).filter(x=>typeof x==='string'&&x.trim())
    .slice(0,12).map(x=>x.trim().slice(0,220));
  if(nonImplementees.length) manquants.push('conditions de la source non implémentées');
  if (doc.knowledgeReview?.statut==='a_verifier') manquants.push('contrat de stratégie non vérifié');
  if (!m || ((!Array.isArray(m.regles) || !m.regles.length) && (!Array.isArray(m.operators) || !m.operators.length))) manquants.push('description seule : moteur de règles ou opérateurs explicite requis');
  if (!marches.length) manquants.push('marchés non déclarés');
  if (marches.some(x=>!marcheConnu(x))) manquants.push('marché inconnu dans la fiche');
  manquants.push(...tf.erreurs,...stages.erreurs);
  if (!executable(p)) manquants.push(...((p.erreurs?.length?p.erreurs:[p.motif || 'règles de stratégie non exécutables'])));
  // A threshold requiring every rule is equivalent to explicit obligations.
  const obligatoires = p.obligatoires?.length ? p.obligatoires
    : p.regles?.length && p.seuilRegles===p.regles.length ? p.regles : [];
  if (!obligatoires?.length && (doc.source==='decrite'||doc.actif===false)) manquants.push('aucune condition obligatoire confirmée');
  const stagesRequired=['context','setup','confirmation','execution'].flatMap(role=>tf.timeframes[role] || []);
  const timeframes=[...tf.timeframes.execution, ...(tf.timeframes.confirmation || []), ...(tf.timeframes.setup || []),
    ...(tf.timeframes.context || []), ...(tf.timeframes.refinement || []), ...(tf.timeframes.surveillance || [])];
  const seuilAlignes=Number.isInteger(m?.seuilAlignes)?Math.min(stagesRequired.length,m.seuilAlignes):stagesRequired.length;
  if (m?.seuilAlignes!=null && (!Number.isInteger(m.seuilAlignes)||m.seuilAlignes<1||m.seuilAlignes>stagesRequired.length))
    manquants.push('seuil MTF supérieur au nombre d’unités obligatoires ou invalide');
  return {...p,obligatoires,marches,regimes,timeframes,seuilAlignes,timeframesDeclares:tf.timeframes,roleStages:stages.roleStages,
    specialistScope,specialistResearchOnly,executable:manquants.length===0,manquants:[...new Set(manquants)],nonImplementees, ...(manquants.length?{motif:[...new Set(manquants)].join(' · ')}:{})};
}

function selectedProfiles(ids,docs,profileFor) {
 if(!Array.isArray(ids)||!ids.length)return [];
 const byId=new Map((docs||[]).map(d=>[d.id,d]));
 return [...new Set(ids)].map(id=>{
  const doc=byId.get(id);
  if(!doc)return {id,executable:false,motif:'stratégie introuvable'};
  return profilDeclare(doc,profileFor);
 });
}
function activeMarket(m,actifs){
 return !!(m?.symbol&&m?.provider&&Array.isArray(actifs)&&actifs.some(a=>a?.actif!==false&&normalize(a?.symbol)===normalize(m.symbol)&&normalize(a?.provider)===normalize(m.provider)));
}
module.exports={executable,compatible,profilDeclare,selectedProfiles,activeMarket};
