'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {observer,rapport}=require('../../docs/research/ema-eurusd-m15-exit-protocol');
const step=900000, start=Date.UTC(2026,11,14,8);
const bars=(n)=>Array.from({length:n},(_,i)=>({t:start+i*step,o:1+i/10000}));
const cross=(picks)=>(prefix)=>({direction:picks[prefix.length-1]});
test('entry and opposite-cross exit use only successive known opens',()=>{
 const r=observer(bars(6),{cross:cross({0:'BUY',2:'SELL'})}).observations;
 assert.equal(r.length,1);
 assert.deepEqual(r[0],{direction:'BUY',signalAt:start+step,entryAt:start+step,entryOpen:1.0001,index:1,
   reason:'croisement_inverse',exitAt:start+3*step,exitOpen:1.0003,netReturn:null});
});
test('an open observation exits after 16 bars at the verified next opening, not on the trigger bar',()=>{
 const [r]=observer(bars(19),{cross:cross({0:'SELL'})}).observations;
 assert.equal(r.reason,'horizon_16');assert.equal(r.exitAt,start+17*step);
 assert.equal(r.netReturn,null);
});
test('no assumed prices following a gap or the end of a window',()=>{
 const r=observer(bars(5).filter((_,i)=>i!==2),{cross:cross({0:'BUY'})}).observations[0];
 assert.equal(r.reason,'continuite_non_verifiee');assert.equal(r.exitOpen,null);
 const s=observer(bars(3),{cross:cross({0:'SELL',2:'BUY'})}).observations[0];
 assert.equal(s.reason,'fin_de_fenetre_sans_sortie');assert.equal(s.exitOpen,null);
 assert.equal(observer(bars(1),{cross:cross({0:'BUY'})}).entreeNonObservee,true);
});
test('historical report refuses other feed and short series',()=>{
 const b={symbol:'frxEURUSD',provider:'deriv',tf:'15m',source:'rest',candles:[]};
 assert.throws(()=>rapport({...b,provider:'other'}),/exact/);
 assert.throws(()=>rapport(b),/400/);
});
