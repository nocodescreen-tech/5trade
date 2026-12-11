'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {prepare}=require('../data-engine/research-candles');
const step=300000,start=1796708700000;
const candle=(t,c=100)=>({t,o:c,h:c+1,l:c-1,c,closed:true});

test('fin de séance Deriv : deux bougies hors grille écartées sans déplacer les cotations',()=>{
 const good=[0,step,2*step].map((v,i)=>candle(start+v,100+i));
 const irregular=[candle(1796708957000),candle(1796709009000)];
 const raw=[good[0],irregular[0],good[1],irregular[1],good[2],{...candle(start+3*step+1),closed:false}];
 const out=prepare(raw,{provider:'deriv',step,now:start+4*step});
 assert.deepEqual(out,{candles:good,horsGrille:2});
 assert.equal(prepare(raw,{provider:'yahoo',step,now:start+4*step}).horsGrille,0);
});
test('série largement décalée, invalide ou dupliquée : aucune réparation silencieuse',()=>{
 const raw=[0,1,2].map(i=>candle(start+i*step+9000));const opts={provider:'deriv',step,now:start+5*step};
 assert.throws(()=>prepare(raw,opts),/Trop de bougies/);
 assert.throws(()=>prepare([{...raw[0],h:90}],opts),/invalide/);
 assert.throws(()=>prepare([raw[0],raw[0]],opts),/chronologie/);
});
test('les six strategies redeviennent testables avec l’anomalie M5 observée',()=>{
 const R=require('../engine/strategies-research');
 const raw=Array.from({length:160},(_,i)=>candle(start+(i-30)*step,100+Math.sin(i*.24)));
 raw.push(candle(1796708957000),candle(1796709009000));raw.sort((a,b)=>a.t-b.t);
 const options={step,coutPrix:.1};
 assert.throws(()=>R.replay(raw,'ema-9-21',options),/aligné/);
 const p=prepare(raw,{provider:'deriv',step,now:start+200*step});
 assert.equal(p.horsGrille,2);
 for(const {id} of R.strategies)assert.equal(R.replay(p.candles,id,options).ordres,false);
});
