'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const W=require('../engine/walk-forward-worker');
const Monitoring=require('../strategy-engine/monitoring-profile'),Signals=require('../engine/signals');

test('10,000 closed bars: full exact walk-forward keeps event loop responsive and records coverage',{timeout:250000},async t=>{
 const step=300000,start=Date.UTC(2026,9,1);
 // Deterministic technical fixture, not provider history and not profitability evidence.
 const candles=Array.from({length:10000},(_,i)=>{
   const o=60000+i*.5,c=o+.4;
   return {t:start+i*step,o,h:c+.2,l:o-.2,c,closed:true};
 });
 const doc={id:'ci-load-ema',title:'CI technical fixture',version:'1.0.0',moteur:{
   marches:['crypto'],timeframes:{execution:['5m']},regles:['R9'],obligatoires:['R9'],seuilRegles:1,seuilForce:.65}};
 const p=Monitoring.profilDeclare(doc,Signals.profilDepuisStrategie);
 assert.equal(p.executable,true,p.motif);
 const input={candles,profiles:[{...p,id:doc.id,version:doc.version,etatVersion:'brouillon'}],train:4000,test:1500,maxFolds:4,pas:1,symbol:'BTCUSDT',tf:'5m',provider:'binance',series:{},
 fees:{parSymbole:{BTCUSDT:{spread:.01,commissionPct:0,glissement:0}},partMax:.15},
 risk:{capital:1000,risquePct:1,maxRisqueTradePct:2,maxRisqueTotalPct:5,maxSimultanes:5}};
 let ticks=0;
 const begin=performance.now(),heartbeat=setInterval(()=>ticks++,50);
 try{
  const result=await W.runIsolated(input,{timeoutMs:240000});
  const elapsedMs=Math.round(performance.now()-begin);
  t.diagnostic(JSON.stringify({fixture:true,bars:candles.length,elapsedMs,heartbeatTicks:ticks,folds:result.folds.length,coverage:result.coverage}));
  assert.equal(result.ok,true);
  assert.equal(result.folds.length,4);
  assert.ok(ticks>0,'event loop heartbeat never ran');
  for(const fold of result.folds){
   const score=fold.training[0];
   assert.equal(score.integrity,true,score.reason);
   assert.equal(score.coverage.pas,1);
   assert.equal(score.coverage.unprocessed,0);
   assert.equal(score.coverage.skipsSampling,0);
   assert.equal(score.coverage.evaluated+score.coverage.skipsPosition,3940);
  }
  assert.equal(result.independentValidationProven,false);
  assert.equal(result.selectionAppliedToLive,false);
  assert.equal(result.qualificationRecherche.publicationAutorisee,false);
 }finally{clearInterval(heartbeat);}
});
