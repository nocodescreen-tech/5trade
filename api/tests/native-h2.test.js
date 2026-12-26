'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const M=require('../sources/market');
const Q=require('../data-engine/quality');
const S=require('../engine/signals');
const O=require('../strategy-engine/orchestrateur-tf');
const MT=require('../strategy-engine/mtf-history');
const Contract=require('../strategy-engine/strategy-contract');
const Profiles=require('../engine/strategy-timeframe-profile');
const WF=require('../engine/universal-walk-forward');
const Archive=require('../data-engine/provider-candles');
const { projectChartTpo }=require('../engine/chart-tpo');
const { chartTpo }=require('../../frontend/src/features/chart-series');
const step=7200000, start=Date.UTC(2025,10,1);
const row=(t)=>({t,o:100,h:102,l:99,c:101,v:0,closed:true});
test('H2 duration and normalisation are identical across source, quality, exact replay, strategy and archive',()=>{
 assert.equal(M.TF_MS,Q.TF_MS);
 assert.equal(M.TF_MS,S.TF_MS);
 assert.equal(M.TF_MS['2h'],step);
 assert.ok(M.TIMEFRAMES.includes('2h'));
 assert.equal(O.tfCanonique('H2'),'2h');
 assert.equal(WF.normalizeTf('H2'),'2h');
 assert.equal(Profiles.normalizeTf('H2'),'2h');
 assert.deepEqual(Profiles.extractTimeframesFromSource('Contexte H4; confirmation H2; entrée M15.').profile.required,['4h','2h','15m']);
 assert.deepEqual(Contract.normaliserUnites({context:['H4'],confirmation:['H2'],execution:['M15']}).timeframes.confirmation,['2h']);
 assert.equal(Contract.checkProviderTfSupport('2h','yahoo').supported,false);
 assert.equal(Contract.checkProviderTfSupport('H2','deriv').supported,true);
 assert.ok(!M.TIMEFRAMES.includes('1w')); // no false native Deriv claim
 assert.equal(Contract.checkProviderTfSupport('W1','deriv').supported,false);
 assert.ok(Archive.validKey('R_75','2h','deriv'));
});
test('Deriv uses granularity 7200 and Binance requests exact native interval 2h',async()=>{
 const d=M.providerById('deriv'),b=M.providerById('binance');
 const savedAsk=d._ask,savedFetch=global.fetch;
 try {
  d._ask=async(payload,want)=>{
   assert.equal(payload.ticks_history,'R_75');
   assert.equal(payload.granularity,7200);
   assert.equal(want,'candles');
   return {candles:[{open_time:start/1000,open:100,high:102,low:99,close:101}]};
  };
  assert.equal((await d.candles('R_75','2h',1))[0].t,start);
  global.fetch=async(url)=>{
   const u=new URL(url);
   assert.equal(u.searchParams.get('symbol'),'BTCUSDT');
   assert.equal(u.searchParams.get('interval'),'2h');
   return {ok:true,json:async()=>[[start,'100','102','99','101','0']]};
  };
  assert.equal((await b.candles('BTCUSDT','2h',1))[0].t,start);
 }finally{d._ask=savedAsk;global.fetch=savedFetch;}
});
test('closed boundary by 2h, not 1h, is used consistently; archive rejects future rows',()=>{
 const rows=[row(start),row(start+step)];
 const now=start+step+3600000;
 assert.deepEqual(M.marquerEnCours(rows,'2h',now).map(x=>x.closed),[true,false]);
 assert.deepEqual(O.cloturesA(rows,'H2',now),rows.slice(0,1));
 assert.equal(Q.analyserClotures(rows,{timeframe:'2h',maintenant:now,historique:true}).ok,false);
 assert.throws(()=>Archive.prepare(rows,'2h','deriv',now),/non clôturée/);
 assert.equal(Archive.prepare(rows.slice(0,1),'2h','deriv',now).length,1);
});
test('exact declared MTF history freezes H2 rows at a lower execution instant',async()=>{
 const m15=900000, n=120;
 const end=start+60*step;
 const candles=Array.from({length:n},(_,i)=>row(end-(n-i)*m15));
 const upper=Array.from({length:60},(_,i)=>row(start+i*step));
 const profile={id:'h2profile',regles:['R1'],timeframes:['15m','2h'],seuilAlignes:2};
 const calls=[];
 const got=await MT.prepare({candles,profiles:[profile],symbol:'R_75',tf:'15m',provider:'deriv',
   market:{TF_MS:M.TF_MS,getCandles:async(symbol,tf,count,provider)=>{calls.push({symbol,tf,count,provider});return{provider,candles:upper};}},quality:Q,
   signals:{detect:()=>({direction:'BUY',status:'confirme',trend:'bullish',confirmations:2})}});
 assert.deepEqual(calls.map(x=>x.tf),['2h']);
 assert.equal(got.dataMtf[0].timeframe,'2h');
 const decisionAt=end-m15;
 assert.ok(MT.closedWindow(got.series['2h'].candles,step,decisionAt).every(b=>b.t+step<=decisionAt));
});
test('chart TPO returns matching H2 geometry and rejects H1 substitutes',()=>{
 const rows=Array.from({length:12},(_,i)=>row(start+i*step));
 const scope={symbol:'R_75',provider:'deriv',timeframe:'2h',source:'rest'};
 const p=projectChartTpo({...scope,candles:rows},start+12*step);
 assert.equal(p.available,true);
 assert.equal(p.lastCloseAt,start+12*step);
 assert.equal(chartTpo(p,rows,scope),p);
 assert.equal(chartTpo(p,rows,{...scope,timeframe:'1h'}),null);
});
test('universal research refuses unsupported required weekly stages instead of silently replaying only M15',async()=>{
 const doc={id:'weekly-context',type:'strategy',actif:true,title:'EMA 9/21 W1 puis RSI M15',
  content:'Contexte EMA 9/21 W1, RSI M15, retest M15, stop structurel, objectif 2R.',
  timeframeProfile:{roles:{context:'1w',confirmation:'15m',trigger:'15m'},required:['1w','15m']}};
 for(const provider of ['binance','deriv']){
  const desc=WF.decrire(doc,{provider,symbol:'BTCUSDT',tf:'15m'});
  assert.equal(desc.eligible,false);
  assert.equal(desc.code,WF.TIMEFRAME_UNSUPPORTED);
  assert.match(desc.motif,/1w/);
  await assert.rejects(WF.executer({doc,provider,symbol:'BTCUSDT',tf:'15m',candles:[]}),
   {code:WF.TIMEFRAME_UNSUPPORTED,message:desc.motif});
 }
});
test('universal runner accepts native H2 and never substitutes missing H2 for M15',async()=>{
 const doc={id:'h2-context',type:'strategy',actif:true,title:'EMA 9/21 H2 puis RSI M15',
  content:'Contexte EMA 9/21 H2, RSI M15, retest M15, stop structurel, objectif 2R.',
  timeframeProfile:{roles:{context:'2h',confirmation:'15m',trigger:'15m'},required:['2h','15m']}};
 const desc=WF.decrire(doc,{provider:'deriv',symbol:'R_75',tf:'15m'});
 assert.equal(desc.eligible,true);
 assert.deepEqual(new Set(desc.requiredUnits),new Set(['2h','15m']));
 await assert.rejects(WF.executer({doc,provider:'deriv',symbol:'R_75',tf:'15m',candles:[row(start)]}),
  {code:'WALK_FORWARD_TIMEFRAME_DATA_REQUIRED'});
});

test('Twelve Data H2 requests native interval and UTC without renaming periods',async()=>{
 const savedFetch=global.fetch,env=process.env.TWELVEDATA_API_KEY;
 try {
  process.env.TWELVEDATA_API_KEY='fixture-only';
  global.fetch=async(url)=>{
   const u=new URL(url);
   assert.equal(u.searchParams.get('symbol'),'EUR/USD');
   assert.equal(u.searchParams.get('interval'),'2h');
   assert.equal(u.searchParams.get('timezone'),'UTC');
   return {ok:true,json:async()=>({values:[{datetime:'2025-11-01 00:00:00',open:'100',high:'102',low:'99',close:'101'}]})};
  };
  assert.equal((await M.providerById('twelvedata').candles('EUR/USD','2h',1))[0].t,start);
 }finally{
  global.fetch=savedFetch;
  if(env===undefined)delete process.env.TWELVEDATA_API_KEY;else process.env.TWELVEDATA_API_KEY=env;
 }
});
