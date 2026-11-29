'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const E=require('../risk-engine/exposure-manager'),P=require('../risk-engine/position-sizing');
test('cumulative limit uses unrounded percentage; invalid thresholds fail closed',()=>{
 assert.equal(E.verifier({capital:1000,nouvelle:{risqueMontant:60.1}}).ok,false);
 for(const limits of [{risqueCumulePct:NaN},{correlationMax:2},{positionsMax:0},{pertesConsecutivesMax:1.5}])assert.equal(E.verifier({capital:1000,limites:limits}).ok,false);
});
test('inverse correlation and opposite positions reinforce exposure, same side does not',()=>{
 const a=Array.from({length:60},(_,i)=>100+Math.sin(i/4)*3),b=a.map(x=>10000/x);
 const check=direction=>E.verifier({capital:10000,nouvelle:{symbole:'A',direction:'BUY',risqueMontant:10},ouvertes:[{symbole:'B',direction,risqueMontant:10}],series:{A:a,B:b}});
 assert.equal(check('SELL').ok,false);assert.equal(check('BUY').ok,true);assert.equal(check('unknown').ok,false);
});
test('correlation aligns timestamps, rejects contradictory duplicates and invalid positional alignment',()=>{
 const a=Array.from({length:60},(_,i)=>({t:i,c:100+Math.sin(i/4)*3}));
 assert.equal(E.correlation(a,[...a].reverse()),1);
 assert.equal(E.correlation(a,[...a,{t:3,c:200}]),null);
 assert.equal(E.correlation(a.map(x=>x.c),a.slice(1).map(x=>x.c)),null);
 assert.equal(E.pertesEnCours([{r:-1},{r:-1},{r:null}]),2);
});
test('lot ceiling is on step; invalid limits and negative fees cannot produce a plan',()=>{
 const p={capital:10000,risquePct:1,entree:100,stop:99.5,instrument:{tickSize:0.01,tickValue:1,spread:0.02}};
 const r=P.dimensionner(p,{lotMax:0.25,lotStep:0.1});
 assert.equal(r.ok,true);assert.equal(r.lots,0.2);
 assert.equal(P.dimensionner(p,{lotStep:0}).ok,false);
 assert.equal(P.rentableApresFrais({entree:100,stop:99,objectif:98,cout:0.1,rrMin:1}).ok,false);
 assert.equal(P.rentableApresFrais({entree:100,stop:99,objectif:102,cout:-1,rrMin:1}).ok,false);
});
