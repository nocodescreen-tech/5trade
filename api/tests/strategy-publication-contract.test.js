'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const C=require('../strategy-engine/strategy-contract');
const Registry=require('../strategy-engine/registry');
const Monitoring=require('../strategy-engine/monitoring-profile');
const Signals=require('../engine/signals');
const Selector=require('../strategy-engine/selector');

const mk=()=>({
 id:'contract-published-test', title:'Fiche explicite', version:'2.0.0',
 moteur:{marches:['forex'],timeframes:{context:['H4'],setup:['H1'],confirmation:['M15'],execution:['M5'],affinement:['M1']},
   roleStages:{context:{mode:'range'}, setup:{regles:['R1']}, confirmation:{regles:['R2']}},
   regles:['R1','R2','R3'],obligatoires:['R1','R2'],seuilForce:0.65,seuilRegles:2},
});
const profile=d=>Monitoring.profilDeclare(d,Signals.profilDepuisStrategie);
const record=(d,etat='validee')=>{
 const v=C.valider(Registry.ficheDepuisDocument(d));
 assert.equal(v.ok,true,JSON.stringify(v.erreurs));
 return {version:v.fiche.version,hash:Registry.empreinte(v.fiche),etat,fiche:v.fiche};
};

test('explicit stage roles, optional refinement and numerical rule thresholds survive registry normalization',()=>{
 const doc=mk(),contract=record(doc).fiche;
 assert.deepEqual(contract.timeframes,{context:['4h'],setup:['1h'],confirmation:['15m'],execution:['5m'],refinement:['1m']});
 assert.deepEqual(contract.requiredConditions,['R1','R2']);
 assert.deepEqual(contract.optionalConditions,['R3']);
 assert.equal(contract.roleStages.context.mode,'range');
 const p=profile(doc);
 assert.equal(p.executable,true,p.motif);
 assert.equal(p.seuilAlignes,4);
 assert.equal(Monitoring.compatible(p,{classe:'forex',timeframe:'1m'}).ok,false);
 assert.equal(Monitoring.compatible(p,{classe:'forex',timeframe:'5m'}).ok,true);
});

test('legacy multi-unit arrays map consistently; malformed or missing roles fail closed',()=>{
 assert.deepEqual(C.normaliserUnites(['H1','4h','15m','5m']).timeframes,
   {context:['4h'],confirmation:['1h','15m'],execution:['5m']});
 assert.equal(C.normaliserUnites({context:['H4']}).erreurs.length,1);
 assert.match(C.normaliserUnites({context:['H4'],execution:['4h']}).erreurs.join(),/répétée/);
 assert.match(C.normaliserUnites({execution:['M5'],siwtch:['H1']}).erreurs.join(),/inconnu/);
 const doc=mk(); doc.moteur.roleStages.setup = {regles:['R7']};
 assert.match(profile(doc).motif,/règles non déclarées/);
 assert.equal(profile(doc).executable,false);
});

test('registered version must match original inputs, runtime checks and publication state',()=>{
 const doc=mk(),v=record(doc),p=profile(doc);
 assert.equal(Registry.verifierProfil(v,doc,p).publication,true);
 assert.equal(Registry.verifierProfil({...v,etat:'testee'},doc,p).publication,false);
 assert.equal(Registry.verifierProfil({...v,etat:'retiree'},doc,p).ok,false);
 assert.equal(Registry.verifierProfil(v,doc,{...p,obligatoires:[]}).ok,false);
 const mutated=mk();mutated.moteur.atrStop=2;
 assert.equal(Registry.verifierProfil(v,mutated,profile(mutated)).ok,false);
});

test('document only or undeclared market cannot produce a shortlisted automatic profile',()=>{
 const textual={id:'notes',title:'Notes SMC',content:'sweep et rupture de structure', supportedMarkets:['forex'], timeframes:['5m']};
 assert.equal(profile(textual).executable,false);
 const doc=mk();delete doc.moteur.marches;
 assert.equal(profile(doc).executable,false);
 const original=Signals.detect;
 try{
  let called=0; Signals.detect=()=>{called++;return {status:'confirme',strength:1,reglesPour:['R1','R2'],confirmations:2,direction:'BUY'};};
  const run=(strategies,timeframe)=>Selector.selectionner({strategies,candles:[],meta:{symbol:'EURUSD',timeframe}});
  assert.deepEqual(run([textual,doc,mk()],'4h').retenues,[]);
  assert.equal(called,0);
  assert.deepEqual(run([mk()],'5m').retenues,[mk().id]);
  assert.equal(called,1);
 }finally{Signals.detect=original;}
});

test('curated research contract cannot falsely label baseline synth as the new version',()=>{
 const legacy=require('../../knowledge-base/man_mv58vzhi9hyrqd.json');
 const v=record(legacy);
 assert.equal(v.fiche.version,'1.2.0');
 assert.equal(Registry.verifierProfil(v,legacy,profile(legacy)).ok,false);
 assert.equal(Registry.verifierProfil(v,null,null).ok,false);
});

test('shortlisting assesses role-specific execution rules rather than expecting every base rule',()=>{
 const doc=mk();doc.moteur.roleStages.execution={regles:['R3'],obligatoires:['R3'],seuilRegles:1,seuilForce:0.5};
 const original=Signals.detect;
 try{
   Signals.detect=(_bars,_meta,plan)=>{
     assert.deepEqual(plan.regles,['R3']);
     return {status:'confirme',strength:0.8,reglesPour:['R3'],confirmations:1,direction:'BUY'};
   };
   assert.deepEqual(Selector.selectionner({strategies:[doc],candles:[],meta:{symbol:'EURUSD',timeframe:'5m'}}).retenues,[doc.id]);
 }finally{Signals.detect=original;}
});
