'use strict';

const Monitoring=require('./monitoring-profile');
const Contracts=require('./strategy-contract');
const O=require('./orchestrateur-tf');
const Specialist=require('./specialist-research-bridge');

function inspecter(doc,{symbol,provider,tf},profileFor,version=null){
  if (!doc) return {ok:false,motif:'Fiche introuvable.'};
  const p=Monitoring.profilDeclare(doc,profileFor);
  const roles=O.rolesDe({timeframes:p.timeframesDeclares??p.timeframes});
  const units=O.ORDRE_ROLES.flatMap(role=>roles[role]).map(O.tfCanonique);
  const manquants=[...(p.manquants||[])];
  if(units.includes('1w')||tf==='1w')manquants.push('W1 : lecture native Binance seulement ; parcours MTF causal non validé pour le rejeu.');
  const liaison=Specialist.decrire(doc);
  if(liaison)manquants.push('Moteur spécialiste de recherche uniquement : contrat exact non pris en charge',...liaison.manquantsExact);
  if(doc.actif===false && !manquants.includes('stratégie désactivée'))manquants.push('stratégie désactivée');
  if(doc.type&&doc.type!=='strategy')manquants.push('document non exécutable comme stratégie');
  if(!Contracts.filtrerParClasse([doc],symbol,{provider}).compatibles.length)
    manquants.push('instrument ou fournisseur non couvert par la fiche');
  const executionUnits=roles.execution.map(O.tfCanonique).filter(Boolean);
  const triggerMismatch='unité de déclenchement non déclarée pour ce test';
  if(!executionUnits.includes(tf))manquants.push(triggerMismatch);
  if(units.some(x=>!x)||new Set(units).size!==units.length)manquants.push('unités MTF invalides ou répétées');
  if(version?.etat==='retiree')manquants.push('version retirée');
  if(!Monitoring.executable(p)&&!manquants.length)manquants.push('contrat non exécutable');
  const blocages=[...new Set(manquants)];
  const suggestedTriggerTf=blocages.length===1&&blocages[0]===triggerMismatch&&executionUnits.length===1&&Monitoring.executable(p)?executionUnits[0]:null;
  return {ok:blocages.length===0,motif:suggestedTriggerTf?`Unité de déclenchement déclarée : ${suggestedTriggerTf} (reçu : ${tf}).`:blocages.join(' · ')||null,profil:p,blocages,...(suggestedTriggerTf?{suggestedTriggerTf}:{})};
}

// Bind an admissible, previously unversioned profile to an immutable research
// draft. Never modify an existing contract or grant publication.
async function rattacherVersion(doc,profil,record,registry){
  if(Specialist.decrire(doc))return {version:'snapshot-non-publie',raisonVersion:'Variante spécialiste de recherche, sans version du contrat exact'};
  const old=registry.verifierProfil(record,doc,profil);
  if(old.ok)return {version:old.version,etatVersion:record.etat};
  const snapshot={version:'snapshot-non-publie',raisonVersion:old.raison||'Version non vérifiée'};
  if(record)return snapshot;
  try{
    const v=Contracts.valider(registry.ficheDepuisDocument(doc,{empreinteRuntime:true}));
    if(!v.ok)return {...snapshot,raisonVersion:v.erreurs.join(' · ')};
    const attendu={version:v.fiche.version,etat:'brouillon',hash:registry.empreinte(v.fiche),fiche:v.fiche};
    const verifier=registry.verifierProfil(attendu,doc,profil);
    if(!verifier.ok)return {...snapshot,raisonVersion:verifier.raison};
    const save=await registry.enregistrer(v.fiche,{etat:'brouillon'});
    if(!save.ok)return {...snapshot,raisonVersion:save.etat==='conflit'?'Version existante différente': 'Enregistrement au registre indisponible'};
    const relu=await registry.derniere(doc.id);
    const preuve=registry.verifierProfil(relu,doc,profil);
    if(!preuve.ok||relu?.hash!==attendu.hash)return {...snapshot,raisonVersion:preuve.raison||'Version relue différente'};
    return {version:preuve.version,etatVersion:relu.etat};
  }catch{return {...snapshot,raisonVersion:'Registre temporairement indisponible'};}
}
module.exports={inspecter,rattacherVersion};
