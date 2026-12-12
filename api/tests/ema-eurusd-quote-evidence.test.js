'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {analyser}=require('../tools/ema-eurusd-quote-evidence');
const start=Date.UTC(2026,11,14,8);
const window={startedAt:start,endedAt:start+30000};
const row=(i,change={})=>({receivedAt:start+1000*i+200,tick:{
  symbol:'frxEURUSD',epoch:start/1000+i,bid:1,ask:1.0002,...change
}});
test('real-time sample is descriptive only, never execution fees or orders',()=>{
  const r=analyser(Array.from({length:22},(_,i)=>row(i)),window);
  assert.equal(r.etat,'spread_indicatif');assert.equal(r.cotations,22);
  assert.ok(Math.abs(r.spread.median-0.0002)<1e-10);
  for(const key of ['cfdVerifie','fraisVerifies','publication','ordres'])assert.equal(r[key],false);
});
test('quotes without bid/ask, recent timestamp, exact symbol or unique epoch do not fill the sample',()=>{
  const rows=Array.from({length:19},(_,i)=>row(i));
  rows.push(row(0),row(21,{symbol:'frxGBPUSD'}),row(22,{bid:undefined}),row(23,{ask:1}),row(24,{bid:'1'}),row(25,{epoch:start/1000-60}),row(26,{epoch:start/1000+60}));
  const r=analyser(rows,window);
  assert.equal(r.etat,'cotations_insuffisantes');assert.equal(r.cotations,19);
  assert.equal(r.spread,null);
});
