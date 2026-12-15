'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const W=require('../engine/walk-forward-worker');
const risk={capital:1000,risquePct:1,maxRisqueTradePct:2,maxRisqueTotalPct:5,maxSimultanes:5};
const start=Date.UTC(2026,10,1);
const input={candles:Array.from({length:400},(_,i)=>({t:start+i*300000,o:100,h:101,l:99,c:100,closed:true})),profiles:[{id:'fixture',version:'1.0.0',etatVersion:'brouillon',regles:['R2'],regimes:['never-matches'],timeframes:['5m'],marches:['forex']}],train:200,test:100,maxFolds:2,pas:1,symbol:'EURUSD',provider:'fixture',tf:'5m',fees:{},risk,series:{}};
test('isolated exact walk-forward preserves synchronous research output and no live promotion',async()=>{
 const expected=await W.calculate(input);
 const actual=await W.runIsolated(input,{timeoutMs:15000});
 assert.deepEqual(actual,expected);
 assert.equal(actual.ok,true);
 assert.equal(actual.selectionAppliedToLive,false);
 assert.equal(actual.independentValidationProven,false);
 assert.equal(actual.coverage.folds,2);
});
test('worker timeout rejects instead of qualifying a partial replay',async()=>{
 await assert.rejects(W.runIsolated(input,{timeoutMs:1}),/Durée maximale/);
});
test('worker can be cancelled before or during computation',async()=>{
 const ctrl=new AbortController();
 const pending=W.runIsolated(input,{signal:ctrl.signal});
 ctrl.abort();
 await assert.rejects(pending,/annulé/);
 await assert.rejects(W.runIsolated(input,{signal:ctrl.signal}),/annulé/);
});
