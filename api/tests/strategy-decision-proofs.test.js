'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const D=require('../engine/DecisionEngine');
const Signals=require('../engine/signals');
const MTF=require('../strategy-engine/orchestrateur-tf');
const Monitoring=require('../strategy-engine/monitoring-profile');
const Quality=require('../data-engine/quality');

const {bars,scope,doc,fees}=require('./fixtures/qualification-positive');
function decide(moteur,end=67){
 const candles=bars(420).slice(end-60,end);
 const at=candles.at(-1).t+300_000;
 const profile=Monitoring.profilDeclare({...doc,moteur},Signals.profilDepuisStrategie);
 const {confluencesStrategie}=MTF.confluencesHistoriques([profile],{...scope,at,base:candles,series:{},signals:Signals,
  qualite:(b,u,t)=>Quality.analyserClotures(b,{timeframe:u,maintenant:t}).ok});
 return D.decider(candles,{symbol:scope.symbol,provider:scope.provider,timeframe:scope.tf,at},
  {profils:[profile],strategieStricte:true,exigerAlignement:true,confluencesStrategie,frais:fees,verifierFrais:'strict',sansRisqueCompte:true});
}
test('decision preserves independent proof, exact declared thresholds and normalized evidence',()=>{
 const v=decide(doc.moteur);
 const own=v.signaux.find(s=>s.id==='strat:'+scope.id);
 assert.equal(own.confirmations,1);
 assert.deepEqual(own.seuils,{regles:1,force:.55});
 assert.deepEqual(own.preuves[0].regles.map(e=>e.rule),['R7']);
 assert.equal(own.contrat.ok,true);
 assert.equal(v.trace.confirmation.details.find(row=>row.source==='strategie').ok,true);
 assert.equal(v.trace.execution.details.find(row=>row.source==='strategie').ok,true);
 assert.equal(v.decision,'ACHAT');
});
test('a proof cannot satisfy multiple confirmations or silently replace a missing mandatory rule',()=>{
 const v=decide({...doc.moteur,regles:['R7','R8'],obligatoires:['R7','R8'],seuilRegles:2});
 const own=v.signaux.find(s=>s.id==='strat:'+scope.id);
 assert.ok(own);
 assert.equal(own.seuils.regles,2);
 assert.notEqual(v.decision,'ACHAT');
 assert.notEqual(v.decision,'VENTE');
 assert.equal(v.trace.execution.details.find(row=>row.source==='strategie').ok,false);
});

test('contradictory server proofs remain incompatible with execution',()=>{
 const v=decide({...doc.moteur,regles:['R7','R8']});
 const own=v.signaux.find(s=>s.id==='strat:'+scope.id);
 assert.equal(own.contradiction.franche,true);
 assert.ok(v.trace.confirmation.details.find(r=>r.source==='strategie').blocages.some(reason=>reason.includes('désaccord franc')));
 assert.equal(v.decision,'NO_TRADE');
});
test('absent server proof is not invented from the strategy thresholds or requested rules',()=>{
 const v=decide(doc.moteur,65);
 const own=v.signaux.find(s=>s.id==='strat:'+scope.id);
 assert.equal(own.confirmations,0);
 assert.deepEqual(own.preuves,[]);
 assert.equal(v.decision,'NO_TRADE');
});
