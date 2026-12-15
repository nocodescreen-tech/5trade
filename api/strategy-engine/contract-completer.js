'use strict';

const crypto=require('node:crypto');
const Search=require('../core/written-strategy-research');
const Completion=require('../core/written-strategy-completion');

const flatUnits=x=>Array.isArray(x)?x:x&&typeof x==='object'?Object.values(x).flat():[];
const VERSION='sources-separees-v2';
function decrire(doc){
 const fiche=doc.rechercherSurTexteEdite?{}:(doc.sourceAnalysis||{}), rules=doc.rechercherSurTexteEdite?{}:(doc.structured?.rules||{});
 const m=doc.moteur||{};
 return {marches:fiche.marches?.length?fiche.marches:doc.marches||[],
  timeframes:fiche.timeframes?.length?fiche.timeframes:flatUnits(m.timeframes),
  entree:fiche.entree||rules.entree,
  invalidation:fiche.invalidation||rules.invalidation,
  objectif:fiche.objectif||rules.objectif||doc.exitRule,objectifs:fiche.objectifs};
}
function cle(doc,fiche=decrire(doc)){
 return crypto.createHash('sha256').update(JSON.stringify([VERSION,doc.title,doc.content,fiche])).digest('hex');
}
function necessaire(doc){
 return !!doc?.id&&(!doc.type||doc.type==='strategy')&&doc.actif!==false&&Completion.champsManquants(decrire(doc)).length>0;
}
function completee(doc,now=Date.now()){
 const old=doc?.researchPlan?.verificationContrat;
 if(!old||old.cle!==cle(doc))return false;
 if(old.etat==='hypotheses_enregistrees')return true;
 return Number.isFinite(old.reessayerApres)&&old.reessayerApres>now;
}
async function completeStrategyContract(doc,{analyserIA=null,chercher,now=Date.now}={}){
 if(!doc||typeof doc!=='object')throw Error('Stratégie requise');
 const result=(strategy=doc,addedFields=[],mode='inchange')=>({strategy,addedFields,mode});
 if((doc.type&&doc.type!=='strategy')||doc.actif===false)return result();
 const fiche=decrire(doc);
 if(!Completion.champsManquants(fiche).length||completee(doc,now()))return result();
 const start=now();
 const existing=doc.researchPlan||{};
 const recherche=existing.verificationContrat?.cle===cle(doc,fiche)&&existing.sources?.length?existing:await Search.pistes(
  String(doc.title||'')+' '+String(doc.content||'').slice(0,20000),
  chercher||require('../sources/web-search').webSearch,{delaiMs:3500,now});
 const completion=await Completion.completer(fiche,recherche,analyserIA,{now,deadline:start+7200});
 const strategy={...doc,researchPlan:{...existing,...recherche,completion,verificationContrat:{
  cle:cle(doc,fiche),etat:completion.etat,enregistreLe:new Date(start).toISOString(),reessayerApres:start+6*3600000
 }}};
 return result(strategy,['researchPlan'],'propositions_recherche');
}

module.exports={completeStrategyContract,completee,necessaire};
