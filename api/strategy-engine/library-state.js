'use strict';

/** Library availability is not a trading or publication authorization. */
function libraryState(doc){
  if(!doc||doc.type!=='strategy')return 'reference';
  if(doc.actif!==false)return 'active';
  if(doc.source==='decrite'&&!doc.activationManuelle)return 'active_a_verifier';
  return 'desactivee';
}

module.exports={libraryState};
