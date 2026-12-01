'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const Q=require('../data-engine/quality');
const C=require('../engine/contrat');
const Risk=require('../risk-engine/position-sizing');
const K=require('../core/knowledge-description');

test('closed evidence rejects malformed, future and nonpositive candles',()=>{
 const b={t:60000,o:100,h:102,l:99,c:101,closed:true};
 const options={timeframe:'1m',maintenant:120000,historique:true};
 assert.equal(Q.analyserClotures([b],options).ok,true);
 for(const v of [null,{},[{...b,t:120000}],[{...b,l:0}],[{...b,closed:false}],[b,b]]) {
   assert.equal(Q.analyserClotures(v,options).ok,false);
 }
});

test('signal normalization preserves explicit third target and rejects invalid levels',()=>{
 const signal=C.normaliser({direction:'BUY',status:'confirme',timeframe:'5m',strength:.8,levels:{entry:100,stop:95,target1:110,target2:115,target3:120,rr:2}});
 assert.deepEqual(signal.objectifs,[110,115,120]);
 assert.equal(C.validerSignal(signal).ok,true);
 assert.equal(C.validerSignal({...signal,objectifs:[110,115,114]}).ok,false);
 assert.equal(C.validerSignal({...signal,stop:0}).ok,false);
 assert.equal(C.validerSignal({...signal,rr:-1}).ok,false);
});

test('risk refuses stop on the wrong side of an explicit direction',()=>{
 const p={capital:1000,risquePct:1,entree:100,stop:105,direction:'BUY',instrument:{tickSize:1,tickValue:1}};
 assert.equal(Risk.dimensionner(p).ok,false);
 assert.equal(Risk.dimensionner({...p,direction:'SELL'}).ok,true);
});

test('strategy description cannot inflate confirmations with duplicate rules',()=>{
 const f={titre:'Fixture',resume:'Fixture',entree:'Fixture',invalidation:null,objectif:null,contexte:null,regles:['R1'],filtres:[],style:'intraday',timeframes:['5m'],concepts:[],motsCles:[],seuilAlignes:1,seuilForce:.5};
 assert.doesNotThrow(()=>K.validerFicheDescription(JSON.stringify(f)));
 assert.throws(()=>K.validerFicheDescription(JSON.stringify({...f,regles:['R1','R1']})));
 assert.throws(()=>K.validerFicheDescription(JSON.stringify({...f,seuilAlignes:2})));
});

test('REST candle status follows completion time, not array position',()=>{
 const M=require('../sources/market');
 const rows=[{t:60000,closed:true},{t:120000,closed:true},{t:0,closed:true}];
 const output=M.marquerEnCours(rows,'1m',150000);
 assert.deepEqual(output.map(x=>x.closed),[true,false,true]);
 assert.equal(rows[1].closed,true);
 assert.throws(()=>M.providerById('constructor'));
});
