'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Surveillance=require('../strategy-engine/surveillance');

test('a legacy incomplete fiche is monitored but cannot publish, and is not labeled manually disabled',async()=>{
 const docs=[
  {id:'legacy',type:'strategy',actif:false,knowledgeReview:{statut:'a_verifier'}},
  {id:'manual',type:'strategy',actif:false,activationManuelle:true},
  {id:'reference',type:'concept'},
 ];
 const profils=await Surveillance.lire({config:{strategies:['manual']},docs,
  registry:{dernieres:async ids=>{assert.deepEqual(ids,['legacy']);return new Map();}},
  profileFor:()=>({id:'legacy',actif:false,regles:[],erreurs:['stratégie désactivée']}),
 });
 const [p]=profils;
 assert.equal(profils.length,1);
 assert.equal(p.etatBibliotheque,'active_a_verifier');
 assert.equal(p.monitoringEnabled,true);
 assert.equal(p.executable,false);
 assert.equal(Surveillance.publiable(p),false);
 assert.doesNotMatch(p.validationPublication.raison,/stratégie désactivée/);
 assert.match(p.validationPublication.raison,/exécution à valider/);
 assert.match(p.validationPublication.raison,/contrat de stratégie non vérifié/);
});
