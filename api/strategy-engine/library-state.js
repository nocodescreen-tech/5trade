'use strict';

/** Library availability is not a trading or publication authorization. */
function libraryState(doc){
  if(!doc||doc.type!=='strategy')return 'reference';
  if(doc.actif!==false)return 'active';
  if(doc.activationManuelle!==true)return 'active_a_verifier';
  return 'desactivee';
}

function monitoringEnabled(doc){return ['active','active_a_verifier'].includes(libraryState(doc));}
module.exports={libraryState,monitoringEnabled};
