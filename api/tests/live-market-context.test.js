'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../moteurs/live-context'),M=require('../moteurs'),D=require('../engine/DecisionEngine');
const now=Date.UTC(2026,11,1,10);
const bars=Array.from({length:60},(_,i)=>{const p=100+Math.sin(i/4);return {t:now-(60-i)*60000,o:p,h:p+1,l:p-1,c:p,closed:true};});
test('class diagnostics do not assert predictive calibration',()=>{
 for(const [classe,symbol] of [['forex','EURUSD'],['metaux','XAUUSD'],['crypto','BTCUSDT'],['indices','US30']]){
  const d=M.analyser(classe,bars.map(b=>b.c),{symbol,candles:bars,now});
  assert.equal(d.directionPredictive,false);assert.equal(d.calibre,false);assert.ok(d.manquants.length);
 }
});
test('live context blocks unverifiable macro and future candles',async()=>{
 const meta={symbol:'EURUSD',provider:'deriv',timeframe:'1m'};
 const context=await C.collect(bars,meta,{now,calendar:async()=>({applicable:true,verifie:false,bloque:true,detail:'Calendrier absent'})});
 assert.equal(context.ok,false);assert.equal(D.decider(bars,meta,{contexteMarche:context}).decision,'NO_TRADE');
 const bad=C.build([...bars,{...bars.at(-1),t:now}],meta,{now});assert.equal(bad.ok,false);
});
