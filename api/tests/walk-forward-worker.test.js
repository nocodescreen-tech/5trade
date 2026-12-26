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


test('experimental resource budget refuses unsupported inputs and preserves ordinary worker concurrency',async()=>{
 await assert.rejects(W.runIsolated(input,{budget:'unknown'}),/Budget de rejeu inconnu/);
 await assert.rejects(W.runIsolated(input,{budget:W.EXPERIMENTAL_BUDGET}),/Périmètre expérimental/);
 const [a,b]=await Promise.all([W.runIsolated(input),W.runIsolated(input)]);
 assert.deepEqual(a,b);
 // The exclusive experimental admission rejects before allocating a worker
 // while ordinary workers run; the production route never selects it.
 const fake={kind:'supply-demand',series:Object.fromEntries([['fenetre',25920],['M5',26010],['H4',640],['H1',2260],['M15',8740]].map(([k,n])=>[k,Array(n)]))};
 const ctrl=new AbortController(),pending=W.runIsolated(input,{signal:ctrl.signal});
 await assert.rejects(W.runIsolated(fake,{budget:W.EXPERIMENTAL_BUDGET}),/exclusif/);
 ctrl.abort();await assert.rejects(pending,/annulé/);
 assert.equal((await W.runIsolated(input)).ok,true);
});

test('experimental admission releases on abort and on worker construction failure',async()=>{
 const fake={kind:'supply-demand',series:Object.fromEntries([['fenetre',25920],['M5',26010],['H4',640],['H1',2260],['M15',8740]].map(([k,n])=>[k,Array(n)]))};
 const ctrl=new AbortController(),pending=W.runIsolated(fake,{budget:W.EXPERIMENTAL_BUDGET,signal:ctrl.signal});
 await assert.rejects(W.runIsolated(input),/exclusif/);
 ctrl.abort();await assert.rejects(pending,/annulé/);
 await assert.rejects(W.runIsolated({...fake,uncloneable:()=>{}},{budget:W.EXPERIMENTAL_BUDGET}),/clone/i);
 assert.equal((await W.runIsolated(input)).ok,true);
});
