'use strict';

const Monitoring=require('./monitoring-profile');
const Contracts=require('./strategy-contract');
const O=require('./orchestrateur-tf');

function inspecter(doc,{symbol,provider,tf},profileFor,version=null){
  if (!doc) return {ok:false,motif:'Fiche introuvable.'};
  const p=Monitoring.profilDeclare(doc,profileFor);
  const roles=O.rolesDe({timeframes:p.timeframesDeclares??p.timeframes});
  const units=O.ORDRE_ROLES.flatMap(role=>roles[role]).map(O.tfCanonique);
  const manquants=[...(p.manquants||[])];
  if(doc.actif===false && !manquants.includes('stratégie désactivée'))manquants.push('stratégie désactivée');
  if(doc.type&&doc.type!=='strategy')manquants.push('document non exécutable comme stratégie');
  if(!Contracts.filtrerParClasse([doc],symbol,{provider}).compatibles.length)
    manquants.push('instrument ou fournisseur non couvert par la fiche');
  if(!roles.execution.map(O.tfCanonique).includes(tf))manquants.push('unité de déclenchement non déclarée pour ce test');
  if(units.some(x=>!x)||new Set(units).size!==units.length)manquants.push('unités MTF invalides ou répétées');
  if(version?.etat==='retiree')manquants.push('version retirée');
  if(!Monitoring.executable(p)&&!manquants.length)manquants.push('contrat non exécutable');
  const blocages=[...new Set(manquants)];
  return {ok:blocages.length===0,motif:blocages.join(' · ')||null,profil:p,blocages};
}

module.exports={inspecter};
