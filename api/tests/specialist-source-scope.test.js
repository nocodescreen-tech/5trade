'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Scope=require('../strategy-engine/specialist-source-scope');
const Auto=require('../strategy-engine/auto-completer');
const Contracts=require('../strategy-engine/strategy-contract');
const Monitoring=require('../strategy-engine/monitoring-profile');
const Signals=require('../engine/signals');
const {normaliserMarchesDeclares}=require('../core/knowledge-description');
const fixed=()=> '2026-12-27T19:00:00.000Z';
const docs=[
 ['S/R Retest Indices Synthétiques Deriv','Volatility 10, 25, 50, 75, 100, leurs variantes 1s, Step Index et Range Break.'],
 ['Supply/Demand Deriv Indices H4-M5','Volatility 10, 25, 50, 75, 100, 150, 250 et leurs variantes disponibles, Boom, Crash et Jump Index.']
].map(([title,markets],i)=>({id:'fixture-'+i,title,source:'decrite',type:'strategy',actif:true,
 content:"Résumé IA : XAUUSD / indices boursiers.\n--- description d'origine ---\nMa stratégie repose sur les indices synthétiques Deriv.\n\nMarchés : "+markets+"\nH4 H1 M15 M5 ATR RBR DBD rebond retest 0,25",
 supportedMarkets:['indices'],marches:['indices'],moteur:{regles:['R2'],obligatoires:['R2'],seuilRegles:1,timeframes:['5m']},
 knowledgeReview:{statut:'a_verifier',blocages:['condition non implémentée']}}));
test('repair is anchored in the original market declaration and changes no executable rules',async()=>{
 for(const doc of docs){
  const previous=structuredClone(doc);
  const out=await Auto.autoCompleteStrategyAsync(doc,{now:fixed,analyserIA:()=>{throw Error('AI must not be consulted');}});
  assert.deepEqual(doc,previous);
  assert.equal(out.changed,true);
  assert.deepEqual(out.strategy.supportedMarkets,['synthetique:deriv']);
  assert.deepEqual(out.strategy.marches,['synthetique:deriv']);
  assert.deepEqual(out.strategy.moteur,doc.moteur);
  assert.deepEqual(out.strategy.knowledgeReview,doc.knowledgeReview);
  assert.equal(out.strategy.content,doc.content);
  assert.equal(out.strategy.actif,doc.actif);
  assert.equal(out.strategy.marketScopeCorrection.previous.marches[0],'indices');
  assert.match(out.strategy.marketScopeCorrection.preuve,/^Marchés : Volatility/);
  assert.equal(Auto.autoCompleteStrategy(out.strategy,{now:fixed}).changed,false);
  const p=Monitoring.profilDeclare(out.strategy,Signals.profilDepuisStrategie);
  assert.equal(p.executable,false);
  assert.match(p.motif,/contrat exact non implémenté/);
  assert.equal(Contracts.marcheCompatible(Contracts.marchesDeclares(out.strategy),{classe:'indices',symbol:'OTC_NDX',provider:'deriv'}),false);
  assert.equal(Contracts.marcheCompatible(Contracts.marchesDeclares(out.strategy),{classe:'synthetique',symbol:'R_75',provider:'other'}),false);
  assert.equal(Contracts.marcheCompatible(Contracts.marchesDeclares(out.strategy),{classe:'synthetique',symbol:'R_75',provider:'deriv'}),true);
 }
});
test('explicit mixed/changed/manual scope and disabled state are preserved',()=>{
 for(const doc of docs){
  for(const patch of [{marchesSource:'manual'},{supportedMarkets:['forex','indices']},{rechercherSurTexteEdite:true},
   {content:doc.content.replace('Marchés :','Marchés : Forex, ')},{content:doc.content.split('--- description')[0]}]){
   const changed={...doc,...patch};
   assert.equal(Scope.corriger(changed,fixed).strategy,changed);
  }
  const disabled={...doc,actif:false,manuallyDeactivated:true};
  const out=Auto.autoCompleteStrategy(disabled,{now:fixed});
  assert.equal(out.strategy.actif,false);
  assert.equal(out.strategy.manuallyDeactivated,true);
 }
});
test('exact scope survives serialization/edit and original research cannot be certified from a generic motor',()=>{
 assert.deepEqual(normaliserMarchesDeclares(['synthetique:deriv','symbol:frxeurusd:deriv','symbol:xauusd']),['synthetique:deriv','symbol:frxeurusd:deriv','symbol:xauusd']);
 for(const doc of docs){
  const fixedDoc=Scope.corriger(doc,fixed).strategy;
  const apparent={...fixedDoc,knowledgeReview:{statut:'verifie'},structured:{}};
  assert.equal(Monitoring.profilDeclare(apparent,Signals.profilDepuisStrategie).executable,false);
 }
});
