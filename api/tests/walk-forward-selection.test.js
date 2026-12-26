'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const WF=require('../engine/walk-forward');
const Sel=require('../strategy-engine/selector'),Signals=require('../engine/signals');
const completeCoverage={pas:1,skipsSampling:0,unprocessed:0};
const bars=Array.from({length:400},(_,i)=>({t:i*60000,o:100,h:101,l:99,c:100,closed:true}));
test('walk-forward preserves disjoint windows, rejects unknown fees and never changes live settings',async()=>{
 const res=await WF.walkForward({candles:bars,candidates:[{id:'a',version:'1'},{id:'b',version:'1'}],train:200,test:100,minTrades:10,run:async(window,p)=>({trades:Array.from({length:20},(_,i)=>({at:window[i].t,clotureAt:window[i+1].t,resultat:'tp1',rNet:p.id==='a'?1:10,fraisConnus:p.id==='a'})),coverage:completeCoverage})});
 assert.equal(res.ok,true);assert.equal(res.folds.length,2);
 assert.ok(res.folds.every(f=>f.trainTo<f.testFrom&&f.selected.id==='a'));
 assert.equal(res.outOfSample.n,40);assert.equal(res.selectionAppliedToLive,false);
 assert.equal(res.candidates[0].sha256.length,64);
});
test('historical aggregate does not change score; wrong timeframe cannot be selected',()=>{
 const doc={id:'test',title:'Test',marches:['forex'],moteur:{regles:['R4'],seuilRegles:1,seuilForce:0.5,timeframes:['1h']}};
 const original=Signals.detect;
 try{Signals.detect=()=>({status:'confirme',strength:.9,reglesPour:['R4'],confirmations:1,direction:'BUY'});
 const base={candles:bars,meta:{symbol:'EURUSD',timeframe:'1h'},strategies:[doc]};
 const a=Sel.selectionner(base),b=Sel.selectionner({...base,performances:{test:{total:100,r:100}}});
 assert.equal(a.candidates[0].score,b.candidates[0].score);
 assert.deepEqual(Sel.selectionner({...base,meta:{symbol:'EURUSD',timeframe:'5m'}}).retenues,[]);
 }finally{Signals.detect=original;}
});

test('walk-forward refuses ambiguous historical chronology and incomplete net evidence',async()=>{
 const opts={candles:bars,candidates:[{id:'a',version:'1'}],train:200,test:100,minTrades:10,
  run:async window=>({trades:Array.from({length:20},(_,i)=>({at:window[i].t,clotureAt:window[i+1].t,resultat:'tp1',rNet:1,fraisConnus:i!==0}))})};
 for(const bad of [[...bars].reverse(),bars.map((b,i)=>i===5?{...b,closed:undefined}:b),bars.map((b,i)=>i===5?{...b,closed:false}:b)])
  await assert.rejects(WF.walkForward({...opts,candles:bad}),/Historique invalide/);
 const r=await WF.walkForward(opts);
 assert.equal(r.outOfSample.n,0);
 assert(r.folds.every(f=>f.selected===null&&/frais connus/.test(f.training[0].reason)));
 const duplicate=await WF.walkForward({...opts,run:async window=>({trades:Array.from({length:20},()=>({at:window[0].t,clotureAt:window[1].t,resultat:'tp1',rNet:1,fraisConnus:true}))})});
 assert(duplicate.folds.every(f=>f.selected===null&&/dupliqués/.test(f.training[0].reason)));
});

test('historical verdict requires the exact saved version and multiple usable validation windows',()=>{
 const wf=require('../engine/walk-forward');
 const c={id:'library-id',version:'1.0.0',etatVersion:'brouillon'};
 const fold={selected:{id:c.id},validation:{n:12},reason:null,validationIntegrity:true,trainingIntegrity:true};
 const m={n:24,rTotal:4,profitFactor:1.4,maxDrawdownR:2};
 assert.deepEqual(wf.qualificationRecherche([c],[fold,fold],m),
   {statut:'criteres_atteints',motifs:[],publicationAutorisee:false});
 assert.equal(wf.qualificationRecherche([{...c,version:'snapshot-non-publie'}],[fold,fold],m).statut,'non_etablie');
 assert.equal(wf.qualificationRecherche([c],[fold],m).statut,'non_etablie');
 assert.equal(wf.qualificationRecherche([c],[fold,fold],{...m,n:0,rTotal:0}).statut,'non_etablie');
});

test('un verdict vide ne rapporte pas une perte ni des métriques calculées',()=>{
 const c={id:'fiche',version:'1.0.0',etatVersion:'brouillon'};
 const v=WF.qualificationRecherche([c],[],{n:0,rTotal:0,profitFactor:null,maxDrawdownR:0});
 assert.equal(v.statut,'non_etablie');
 assert.match(v.motifs.join(' '),/Aucun résultat clôturé/);
 assert.doesNotMatch(v.motifs.join(' '),/Résultat net non positif|inférieur/);
 const loss=WF.qualificationRecherche([c],[],{n:25,rTotal:-3,profitFactor:.8,maxDrawdownR:4});
 assert.ok(loss.motifs.includes('Résultat net non positif'));
});

test('a profitable replay cannot qualify if a selected validation is sampled or has an ambiguous outcome',async()=>{
 const makeTrades=window=>Array.from({length:20},(_,i)=>({at:window[i].t,clotureAt:window[i+1].t,resultat:i%4?'tp2':'sl',rNet:i%4?1:-1,fraisConnus:true}));
 const opts={candles:bars,candidates:[{id:'a',version:'1.0.0',etatVersion:'brouillon'}],train:200,test:100,minTrades:10};
 const sampled=await WF.walkForward({...opts,run:async window=>({trades:makeTrades(window),coverage:{pas:window.length===100?5:1,skipsSampling:window.length===100?40:0,unprocessed:0}})});
 assert.equal(sampled.outOfSample.n,0);
 assert.equal(sampled.coverage.validationCandles,200);
 assert.equal(sampled.coverage.failedValidation,2);
 assert.equal(sampled.qualificationRecherche.statut,'non_etablie');
 assert.match(sampled.qualificationRecherche.motifs.join(' '),/échantillonné/);
 const ambiguous=await WF.walkForward({...opts,run:async window=>({trades:window.length===100?[...makeTrades(window),{resultat:'ambigu'}]:makeTrades(window),coverage:completeCoverage})});
 assert.equal(ambiguous.coverage.failedValidation,2);
 assert.equal(ambiguous.outOfSample.n,0);
 assert.equal(ambiguous.qualificationRecherche.statut,'non_etablie');
});

test('an explicit detector error is not a normal no-trade in strict historical replay',()=>{
 const Replay=require('../engine/rejeu-direct'),Decision=require('../engine/DecisionEngine');
 const original=Decision.decider;
 try{
  Decision.decider=()=>({decision:'NO_TRADE',signaux:[{id:'strat:a',status:'erreur',raison:'fixture'}]});
  const replay=Replay.rejouer(bars,{symbol:'EURUSD',timeframe:'1m',provider:'deriv'},{profils:[{id:'a'}],strategieStricte:true},{fenetre:60,pas:1,maxEtapes:1,initialCapital:1000,riskPct:1});
  assert.equal(replay.trades.length,0);
  assert.match(replay.etapes[0].erreur,/Évaluation stratégique incomplète/);
 }finally{Decision.decider=original;}
});
test('sampled training cannot qualify despite complete profitable validation',async()=>{
 const r=await WF.walkForward({candles:bars,candidates:[{id:'a',version:'1.0.0',etatVersion:'brouillon'}],train:200,test:100,minTrades:10,run:async window=>({trades:Array.from({length:20},(_,i)=>({at:window[i].t,clotureAt:window[i+1].t,resultat:i%4?'tp2':'sl',rNet:i%4?1:-1,fraisConnus:true})),coverage:{pas:window.length===200?5:1,skipsSampling:window.length===200?40:0,unprocessed:0}})});
 assert.equal(r.outOfSample.n,0);
 assert.equal(r.coverage.validationWindowsExecuted,0);
 assert.ok(r.folds.every(f=>f.selected===null&&f.training[0].integrity===false));
 assert.equal(r.coverage.failedValidation,0);
 assert.equal(r.qualificationRecherche.statut,'non_etablie');
});

test('training rejection explains insufficient sample and negative expectancy; skipped OOS is not executed',async()=>{
 const r=await WF.walkForward({candles:bars,candidates:[{id:'a',version:'1'},{id:'b',version:'1'}],train:200,test:100,run:async(w,p)=>({
  trades:Array.from({length:p.id==='a'?3:20},(_,i)=>({at:w[i].t,clotureAt:w[i+1].t,resultat:p.id==='a'?'tp1':'sl',rNet:p.id==='a'?1:-1,fraisConnus:true})),
  diagnostic:{evaluated:180,candidates:3,entries:3},coverage:completeCoverage
 })});
 assert.equal(r.coverage.validationCandlesExecuted,0);
 assert.equal(r.coverage.validationWindowsExecuted,0);
 for(const f of r.folds){
  assert.equal(f.selected,null);
  assert.ok(f.training.find(s=>s.id==='a').selectionReasons.some(x=>x.includes('3 / 20')));
  assert.ok(f.training.find(s=>s.id==='b').selectionReasons.some(x=>x.includes('Espérance')));
  assert.equal(f.training[0].diagnostic.evaluated,180);
 }
});

 test('complete training wins over a higher-scoring sampled candidate',async()=>{
 const r=await WF.walkForward({candles:bars,candidates:[{id:'complete',version:'1'},{id:'sampled',version:'1'}],train:200,test:100,minTrades:10,run:async(w,p)=>({trades:Array.from({length:20},(_,i)=>({at:w[i].t,clotureAt:w[i+1].t,resultat:'tp1',rNet:p.id==='sampled'?10:1,fraisConnus:true})),coverage:{pas:p.id==='sampled'?5:1,skipsSampling:p.id==='sampled'?40:0,unprocessed:0}})});
 assert.ok(r.folds.every(f=>f.selected?.id==='complete'));
 assert.equal(r.outOfSample.n,40);
 });


test('missing or incomplete coverage cannot contribute to net OOS or bootstrap',async()=>{
 const opts={candles:bars,candidates:[{id:'a',version:'1.0.0',etatVersion:'brouillon'}],train:200,test:100,minTrades:10};
 const makeTrades=w=>Array.from({length:10},(_,i)=>({at:w[i].t,clotureAt:w[i+1].t,resultat:i<8?'tp2':'sl',rNet:i<8?1:-1,fraisConnus:true}));
 const complete=await WF.walkForward({...opts,run:w=>({trades:makeTrades(w),coverage:completeCoverage})});
 assert.equal(complete.outOfSample.n,20);
 assert.equal(complete.qualificationRecherche.statut,'criteres_atteints');
 const missing=await WF.walkForward({...opts,run:w=>({trades:makeTrades(w)})});
 assert.equal(missing.coverage.validationWindowsExecuted,0);
 assert.equal(missing.qualificationRecherche.statut,'non_etablie');
 const partial=await WF.walkForward({...opts,run:w=>({trades:makeTrades(w),coverage:{...completeCoverage,unprocessed:w[0].t===bars[300].t?1:0}})});
 assert.equal(partial.coverage.failedValidation,1);
 assert.equal(partial.folds[1].validation,null);
 assert.match(partial.folds[1].reason,/incomplète/);
 assert.equal(partial.outOfSample.n,10);
 assert.equal(partial.outOfSample.rTotal,6);
 assert.equal(partial.qualificationRecherche.statut,'non_etablie');
});

test('engine error reasons and timestamps survive research proof while invalid windows contribute no trades',async()=>{
 const opts={candles:bars,candidates:[{id:'a',version:'1'}],train:200,test:100,minTrades:10};
 const result=await WF.walkForward({...opts,run:async w=>({trades:[],coverage:completeCoverage,etapes:[{at:w[0].t,erreur:'H1 : amplitude anormale'},{at:w[1].t,erreur:'H1 : amplitude anormale'},{at:w[2].t,erreur:'M15 : données absentes'}]})});
 assert.equal(result.outOfSample.n,0);assert.equal(result.coverage.failedTraining,2);assert.equal(result.coverage.validationWindowsExecuted,0);
 for(const f of result.folds){const t=f.training[0];assert.equal(t.integrity,false);assert.equal(t.diagnostic.engineErrors,3);assert.equal(t.diagnostic.engineErrorReasons[0].count,2);assert.equal(t.diagnostic.engineErrorReasons[0].firstAt,f.trainFrom);assert.equal(t.diagnostic.engineErrorReasons[0].lastAt,f.trainFrom+60000);}
});
