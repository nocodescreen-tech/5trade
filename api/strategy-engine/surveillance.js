'use strict';
const Monitoring=require('./monitoring-profile');
const {marchesDeclares,marcheCompatible}=require('./strategy-contract');
const {classifier}=require('../market-intelligence/instrument-classifier');
const TF=require('./orchestrateur-tf');
const uniq=x=>[...new Set(x)];
const idOk=x=>typeof x==='string'&&x.length>0;
function publiable(p){return Monitoring.executable(p)&&p.validationPublication?.publication===true&&p.versionEtat==='validee';}
async function lire({config,docs,registry,profileFor}){
  if(!Array.isArray(docs))throw Error('Bibliothèque des stratégies indisponible');
  // Legacy alert allowlists must not exclude newly imported strategies.
  const {monitoringEnabled,libraryState}=require('./library-state');
  const source=new Map(docs.filter(d=>idOk(d?.id)).map(d=>[d.id,d]));
  const ids=[...source.values()].filter(monitoringEnabled).map(d=>d.id);
  const profils=Monitoring.selectedProfiles(ids,docs,profileFor);
  const records=await registry.dernieres(ids);
  return profils.map(p=>{
    const doc=source.get(p.id),r=records.get(p.id);
    const etatBibliotheque=libraryState(doc);
    const expliquer=x=>etatBibliotheque==='active_a_verifier'&&typeof x==='string'
      ? x.split(' · ').map(m=>m==='stratégie désactivée'?'fiche active dans la bibliothèque, exécution à valider':m).join(' · '):x;
    p={...p,monitoringEnabled:true,etatBibliotheque,
      ...(p.motif?{motif:expliquer(p.motif)}:{}),...(Array.isArray(p.manquants)?{manquants:p.manquants.map(expliquer)}:{})};
    if(!doc||doc.type!=='strategy'||!Monitoring.executable(p))return {...p,executable:false,
      validationPublication:{ok:false,publication:false,raison:p.motif||'fiche non exécutable'}};
    const v=registry.verifierProfil(r,doc,p);
    return {...p,version:v.ok?v.version:null,versionEtat:r?.etat||null,ficheHash:v.ok?v.hash:null,
      executable:r?.etat==='retiree'?false:p.executable,
      validationPublication:{...v,publication:v.ok===true&&v.publication===true}};
  });
}
function diagnosticPlan(marches,actifs,profils,TF_MS){
  const cibles=new Map(),details=[],seen=new Set();
  for(const m of marches){
    const keyMarche=JSON.stringify([m.provider,m.symbol]);
    if(seen.has(keyMarche))continue;
    seen.add(keyMarche);
    const classe=classifier(m.symbol,{provider:m.provider}).classe;
    const detail={symbol:m.symbol,provider:m.provider,classe,cibles:0,strategies:0,raison:null};
    details.push(detail);
    if(!Monitoring.activeMarket(m,actifs)){detail.raison='instrument_inactif';continue;}
    if(classe==='synthetique'){detail.raison='synthetique_recherche_uniquement';continue;}
    const valides=profils.filter(publiable);
    if(!valides.length){detail.raison='aucune_version_publiable';continue;}
    const compatibles=valides.filter(p=>marcheCompatible(p.marches||marchesDeclares(p),{classe,symbol:m.symbol,provider:m.provider}));
    if(!compatibles.length){detail.raison='aucune_fiche_compatible';continue;}
    const keys=new Set(),ids=new Set();
    for(const p of compatibles){
      for(const tf of TF.rolesDe({timeframes:p.timeframesDeclares}).execution.map(TF.tfCanonique)){
        if(!tf||!Object.hasOwn(TF_MS||{},tf))continue;
        const key=JSON.stringify([m.provider,m.symbol,tf]);
        keys.add(key);ids.add(p.id);
        if(!cibles.has(key))cibles.set(key,{symbol:m.symbol,provider:m.provider,tf,profils:[]});
        const c=cibles.get(key);
        if(!c.profils.some(x=>x.id===p.id))c.profils.push(p);
      }
    }
    detail.cibles=keys.size;detail.strategies=ids.size;
    if(!keys.size)detail.raison='aucune_unite_execution_supportee';
  }
  return {cibles:[...cibles.values()],details};
}
function planifier(marches,actifs,profils,TF_MS){
  return diagnosticPlan(marches,actifs,profils,TF_MS).cibles;
}
function lotCyclique(cibles,curseur=0,limite=20){
  const n=cibles.length;
  if(!n)return {lot:[],suivant:0};
  const offset=curseur%n, taille=Math.min(n,limite);
  return {lot:Array.from({length:taille},(_,i)=>cibles[(offset+i)%n]),suivant:(offset+taille)%n};
}
module.exports={lire,publiable,planifier,diagnosticPlan,lotCyclique};
