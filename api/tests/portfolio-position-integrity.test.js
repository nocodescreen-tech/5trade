'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const P=require('../risk/portfolioRisk'),S=require('../engine/surveillance-positions');
test('correlated stops add instead of reducing exposure',()=>{
 const positions=Array.from({length:5},()=>({pair:'EURUSD',direction:'BUY',risk:10,size:1}));
 assert.equal(P.risqueTotal(positions,1000).risqueAjustePct,5);
 assert.equal(P.peutOuvrirPosition({positionsExistantes:positions,capital:1000,nouvelleRisquePct:.1}).ok,false);
 positions.push({pair:'XAUUSD',risk:null,size:null});
 assert.equal(P.risqueTotal(positions,1000).risqueAjustePct,null);
 assert.equal(P.peutOuvrirPosition({positionsExistantes:positions,capital:1000,nouvelleRisquePct:1}).ok,false);
});
test('null prices and invalid stop geometry are not live position advice',()=>{
 const p={sens:'long',entree:100,stop:90,objectifs:[120,130]};
 assert.equal(S.analyserPosition(p,{prix:null}).evaluable,false);
 assert.equal(S.analyserPosition({...p,stop:110},{prix:100}).evaluable,false);
 assert.equal(S.analyserPosition({...p,objectifs:[120,null]},{prix:100}).evaluable,false);
 assert.equal(S.analyserPosition(p,{prix:85}).risqueRestantR,0);
});
