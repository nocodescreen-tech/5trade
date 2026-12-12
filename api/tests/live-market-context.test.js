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
test('R_75 H4 live context measures stale data from the last verified close',()=>{
 const step=4*3600000;
 const half=step/2;
 const closes=Array.from({length:60},(_,i)=>({...bars[i],t:now-half-(60-i)*step}));
 const meta={symbol:'R_75',provider:'deriv',timeframe:'4h'};
 const fresh=C.build(closes,meta,{now});
 assert.equal(fresh.quality.ok,true);
 assert.equal(fresh.quality.mesures.ageMin,120);
 assert.ok(!fresh.refus.some(x=>x.startsWith('Qualité des cotations')));
 const stale=C.build(closes.slice(0,-1),meta,{now});
 assert.equal(stale.ok,false);
 assert.ok(stale.refus.some(x=>x.includes('360 min depuis la clôture (limite 240 min)')));
 const invalid=C.build([...closes.slice(0,-1),{...closes.at(-1),closed:false}],meta,{now});
 assert.equal(invalid.ok,false);
 assert.ok(invalid.refus.includes('Bougie non clôturée ou horodatage invalide'));
 const gap=C.build(closes.filter((_,i)=>i<20||i>25),meta,{now});
 assert.equal(gap.ok,false);
 assert.ok(gap.refus.some(x=>x.includes("trou(s) dans l'historique")));
});
