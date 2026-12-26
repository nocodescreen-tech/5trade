'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../sources/market'),Q=require('../data-engine/quality'),S=require('../engine/signals');
const O=require('../strategy-engine/orchestrateur-tf'),WF=require('../engine/universal-walk-forward');
const P=require('../engine/strategy-timeframe-profile'),C=require('../strategy-engine/strategy-contract');
const MT=require('../strategy-engine/mtf-history'),Archive=require('../data-engine/provider-candles');
const {projectChartTpo}=require('../engine/chart-tpo'),{chartTpo}=require('../../frontend/src/features/chart-series');
const step=28800000,start=Date.UTC(2025,10,1);
const mk=t=>({t,o:100,h:102,l:99,c:101,v:0,closed:true});
test('H8 uses the same native duration across providers, replay, contracts, and chart',async()=>{
 assert.equal(M.TF_MS['8h'],step);
 assert.equal(M.TF_MS,Q.TF_MS);
 assert.equal(M.TF_MS,S.TF_MS);
 assert.ok(M.TIMEFRAMES.includes('8h'));
 assert.equal(O.tfCanonique('H8'),'8h');
 assert.equal(WF.normalizeTf('H8'),'8h');
 assert.deepEqual(P.extractTimeframesFromSource('Contexte H8 puis confirmation H4; entrée M15.').profile.required,['8h','4h','15m']);
 assert.deepEqual(C.normaliserUnites({context:['H8'],execution:['M15']}).timeframes.context,['8h']);
 assert.equal(C.checkProviderTfSupport('H8','yahoo').supported,false);
 const der=M.providerById('deriv'),bin=M.providerById('binance'),td=M.providerById('twelvedata');
 const oldAsk=der._ask,oldFetch=global.fetch,key=process.env.TWELVEDATA_API_KEY;
 try{
  der._ask=async p=>{assert.equal(p.granularity,28800);return{candles:[{open_time:start/1000,open:100,high:102,low:99,close:101}]};};
  assert.equal((await der.candles('R_75','8h',1))[0].t,start);
  global.fetch=async url=>{
   assert.equal(new URL(url).searchParams.get('interval'),'8h');
   return{ok:true,json:async()=>[[start,'100','102','99','101','0']]};
  };
  assert.equal((await bin.candles('BTCUSDT','8h',1))[0].t,start);
  process.env.TWELVEDATA_API_KEY='fixture-only';
  global.fetch=async url=>{
   const u=new URL(url);assert.equal(u.searchParams.get('interval'),'8h');assert.equal(u.searchParams.get('timezone'),'UTC');
   return{ok:true,json:async()=>({values:[{datetime:'2025-11-01 00:00:00',open:'100',high:'102',low:'99',close:'101'}]})};
  };
  assert.equal((await td.candles('EUR/USD','8h',1))[0].t,start);
 }finally{der._ask=oldAsk;global.fetch=oldFetch;if(key===undefined)delete process.env.TWELVEDATA_API_KEY;else process.env.TWELVEDATA_API_KEY=key;}
});
test('H8 open candle rejected until 8h elapsed and exact H8 history not replaced by H4',async()=>{
 const rows=Array.from({length:60},(_,i)=>mk(start+i*step)),end=start+60*step;
 const scope={symbol:'R_75',provider:'deriv',timeframe:'8h',source:'rest'};
 const now=end-step/2;
 assert.equal(M.marquerEnCours(rows,'8h',now).at(-1).closed,false);
 assert.equal(O.cloturesA(rows,'H8',now).length,59);
 assert.equal(Q.analyserClotures(rows,{timeframe:'8h',maintenant:now,historique:true}).ok,false);
 assert.throws(()=>Archive.prepare(rows,'8h','deriv',now),/non clôturée/);
 const p=projectChartTpo({...scope,candles:rows},end);
 assert.equal(p.available,true);
 assert.equal(chartTpo(p,rows,scope),p);
 assert.equal(chartTpo(p,rows,{...scope,timeframe:'4h'}),null);
 const base=Array.from({length:120},(_,i)=>mk(end-(120-i)*900000));
 const profile={id:'h8',regles:['R1'],timeframes:['8h','15m'],seuilAlignes:2};
 const calls=[];
 const h=await MT.prepare({candles:base,profiles:[profile],symbol:'R_75',tf:'15m',provider:'deriv',
  market:{TF_MS:M.TF_MS,getCandles:async(s,tf,n,p)=>{calls.push(tf);return{provider:p,candles:rows};}},quality:Q,
  signals:{detect:()=>({direction:'BUY',status:'confirme',trend:'bullish',confirmations:2})}});
 assert.deepEqual(calls,['8h']);
 assert.equal(h.dataMtf[0].timeframe,'8h');
 assert.ok(MT.closedWindow(h.series['8h'].candles,step,end-900000).every(b=>b.t+step<=end-900000));
});
