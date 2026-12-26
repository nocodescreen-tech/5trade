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

test('research H1 admits only exact confirmed Deriv closures, including in replay windows',async()=>{
 const day=Date.parse('2024-01-06T00:00:00Z'),hour=3600000,step=300000;
 const mk=(t)=>({t,o:100,h:102,l:99,c:101,closed:true});
 const series=[...Array.from({length:100},(_,i)=>mk(day-(100-i)*hour)),
   ...Array.from({length:60},(_,i)=>mk(day+48*hour+i*hour))];
 const e=series.at(-1).t+hour;
 const base=Array.from({length:120},(_,i)=>mk(e-(120-i)*step));
 const seen=[];
 const make=(mode='closed')=>({
   id:'deriv',symbols:[{symbol:'frxEURUSD',kind:'forex'}],
   _askOnce:async req=>{
     seen.push(req.trading_times);
     const open=mode==='open'?['00:00:00']:['--'];
     const close=mode==='open'?['23:59:59']:['--'];
     return {msg_type:'trading_times',echo_req:{trading_times:mode==='wrong-day'?'2024-01-09':req.trading_times},
       trading_times:{markets:[{name:'forex',submarkets:[{symbols:[{underlying_symbol:'frxEURUSD',times:{open,close}}]}]}]}};
   }});
 const args=(mode)=>({...input({provider:'deriv',candles:series}),candles:base,symbol:'frxEURUSD',provider:'deriv',
    market:{TF_MS:Q.TF_MS,getCandles:async()=>({provider:'deriv',candles:series}),providerById:()=>make(mode)}});
 await assert.rejects(H.prepare(args('closed')),/Historique MTF non fiable : 1h.*trou/);
 assert.equal(seen.length,0); // no exception for operational/default preparation
 const ready=await H.prepare({...args('closed'),allowVerifiedClosures:true});
 assert.deepEqual(seen,['2024-01-06','2024-01-07']);
 const receipt=ready.dataMtf[0].fermeturesConfirmees[0];
 assert.ok(receipt.ok);assert.equal(receipt.to-receipt.from,48*hour);
 assert.equal(ready.confluenceHistorique(base.slice(0,60),base[59].t+step,[p]).manquantes.length,0);
 const plain=H.createConfluence({...args('closed'),series:{'1h':{provider:'deriv',candles:series}}});
 assert.ok(plain(base.slice(0,60),base[59].t+step,[p]).manquantes.includes('strat:p:1h'));
 const wrong=H.createConfluence({...args('closed'),series:ready.series,symbol:'frxGBPUSD'});
 assert.ok(wrong(base.slice(0,60),base[59].t+step,[p]).manquantes.includes('strat:p:1h'));
 await assert.rejects(H.prepare({...args('open'),allowVerifiedClosures:true}),/bougies absentes pendant une séance ouverte/);
 await assert.rejects(H.prepare({...args('wrong-day'),allowVerifiedClosures:true}),/séances Deriv exactes indisponibles/);
 const m=args('closed');
 m.market.getCandles=async()=>({provider:'deriv',candles:series.map((r,i)=>i===4?{...r,h:98}:r)});
 const calls=seen.length;
 await assert.rejects(H.prepare({...m,allowVerifiedClosures:true}),/haut inférieur au bas/);
 assert.equal(seen.length,calls);
});

test('an integrity-attested research range spike remains NO_TRADE, while ordinary replay still fails closed',()=>{
 const step=60000,first=Date.UTC(2024,1,1),base=Array.from({length:62},(_,i)=>({t:first+i*step,o:100,h:i>=10&&i<14?130:102,l:99,c:101,closed:true}));
 const profile={id:'vol',regles:['R1'],timeframes:['1m'],version:'1.0.0'};
 const signals={detect:()=>{throw Error('detector must not run on quality blocked data');}};
 const common={tf:'1m',provider:'fixture',symbol:'test',series:{},quality:Q,signals};
 const at=base[59].t+step,window=base.slice(0,60);
 const research=H.createConfluence({...common,baseReceipts:[]})(window,at,[profile]);
 assert.equal(research.manquantes.length,0);assert.equal(research.qualityBlocks.length,1);assert.match(research.qualityBlocks[0].reason,/amplitude/);
 const ordinary=H.createConfluence(common)(window,at,[profile]);
 assert.equal(ordinary.qualityBlocks.length,0);assert.equal(ordinary.manquantes.length,1);
 const corrupted=window.map((b,i)=>i===0?{...b,l:110}:b);
 const invalid=H.createConfluence({...common,baseReceipts:[]})(corrupted,at,[profile]);
 assert.equal(invalid.qualityBlocks.length,0);assert.equal(invalid.manquantes.length,1);
 const Replay=require('../engine/rejeu-direct'),Decision=require('../engine/DecisionEngine'),original=Decision.decider;
 try{Decision.decider=()=>{throw Error('Decision must not run for a blocked range');};
 const replay=Replay.rejouer(base,{symbol:'test',provider:'fixture',timeframe:'1m'},{profils:[profile],strategieStricte:true},{fenetre:60,pas:1,maxEtapes:1,confluenceHistorique:H.createConfluence({...common,baseReceipts:[]}),initialCapital:1000,riskPct:1});
 assert.equal(replay.trades.length,0);assert.equal(replay.etapes[0].decision,'NO_TRADE');assert.equal(replay.etapes[0].qualityBlocked,true);assert.equal(replay.diagnostic.qualityBlocked,1);assert.equal(replay.etapes[0].erreur,undefined);
 }finally{Decision.decider=original;}
});
