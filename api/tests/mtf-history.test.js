'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const H=require('../strategy-engine/mtf-history'),Q=require('../data-engine/quality');
const end=1700000000000;
const bars=(step,n)=>Array.from({length:n},(_,i)=>({t:end-(n-i)*step,o:100,h:102,l:99,c:101,closed:true}));
const p={id:'p',regles:['R1'],timeframes:['5m','1h'],seuilAlignes:2};
const candles=bars(300000,120),upper=bars(3600000,100);
const input=(feed)=>({candles,profiles:[p],symbol:'XAUUSD',tf:'5m',provider:'fixture',quality:Q,
 market:{TF_MS:Q.TF_MS,getCandles:async()=>feed},
 signals:{detect:(_b)=>({direction:'BUY',status:'confirme',trend:'bullish',confirmations:2})}});
test('historical loader freezes same-source evidence and excludes future higher bars',async()=>{
 const history=await H.prepare(input({provider:'fixture',candles:upper}));
 assert.equal(history.dataMtf[0].timeframe,'1h');
 assert.equal(history.dataMtf[0].sha256.length,64);
 const at=candles[59].t+300000;
 const observed=[];
 const h=await H.prepare({...input({provider:'fixture',candles:upper}),
 signals:{detect:(b,m)=>{observed.push({last:b.at(-1).t,tf:m.timeframe});return {direction:'BUY',status:'confirme',trend:'bullish',confirmations:2};}}});
 const result=h.confluenceHistorique(candles.slice(0,60),at,[p]);
 assert.equal(result.manquantes.length,0);
 assert.ok(observed.length>=2);
 assert.ok(observed.every(x=>x.last+Q.TF_MS[x.tf]<=at));
});
test('wrong provider, duplicate bars, insufficient warmup and invalid execution are refused',async()=>{
 await assert.rejects(H.prepare(input({provider:'other',candles:upper})),/indisponible/);
 await assert.rejects(H.prepare(input({provider:'fixture',candles:[...upper,upper.at(-1)]})),/non fiable/);
 await assert.rejects(H.prepare(input({provider:'fixture',candles:upper.slice(-5)})),/insuffisante/);
 assert.throws(()=>H.requiredUnits([p],'1h'),/incompatible/);
 assert.throws(()=>H.requiredUnits([{...p,timeframes:['5m','unknown']}],'5m'),/incompatible/);
});

test('10,000-bar archive lookup matches full scan at every close, including boundaries',()=>{
 const O=require('../strategy-engine/orchestrateur-tf');
 const series=Array.from({length:10000},(_,i)=>({t:1700000000000+i*60000,closed:true}));
 for(let i=0;i<=series.length;i++){
  const at=series[0].t+i*60000;
  const bounded=H.closedWindow(series,60000,at);
  const expected=O.cloturesA(series,'1m',at).slice(-300);
  assert.equal(bounded.length,expected.length);
  assert.equal(bounded[0]?.t,expected[0]?.t);
  assert.equal(bounded.at(-1)?.t,expected.at(-1)?.t);
  assert.ok(bounded.every((b,j)=>b===expected[j]));
 }
});
