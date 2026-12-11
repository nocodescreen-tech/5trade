'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const Paper=require('../engine/paper-ticket');
const step=300000,T=Date.UTC(2026,8,1),bar=(i,o,h,l,c)=>({t:T+i*step,o,h,l,c,closed:true});
const anchor=bar(0,100,102,95,101);
const order={side:'BUY',decisionAt:T+step,size:2,stopDistance:2,targetDistance:4,cost:.5};
test('entrée à la prochaine ouverture, deux directions et coût explicite',()=>{
 const x=Paper.replay([anchor,bar(1,105,110,104,109)],order,{step});
 assert.equal(x.entree,105);assert.equal(x.ordreCourtier,false);assert.equal(x.livraison,false);
 assert.equal(x.resultatNet,7);
 const y=Paper.replay([anchor,bar(1,98,99,93,95)],{...order,side:'SELL'},{step});
 assert.equal(y.resultatNet,7);
 assert.throws(()=>Paper.replay([anchor],{...order,cost:undefined},{step}));
});
test('ne compte pas une issue sans données ; double touche, stop et gap correctement séparés',()=>{
 assert.equal(Paper.replay([anchor],order,{step}).statut,'non_execute');
 assert.equal(Paper.replay([anchor,bar(1,105,106,104,105),bar(3,105,115,102,108)],order,{step}).statut,'indetermine');
 assert.equal(Paper.replay([anchor,bar(1,105,111,101,107)],order,{step}).resultatNet,-5);
 assert.equal(Paper.replay([anchor,bar(1,105,106,104,105),bar(2,101,111,98,105)],order,{step}).sortie,101);
});
test('routes authentifiées et sans repli : aucun client broker ni écriture',async()=>{
 const rows=new Map(),app={get:(p,a,h)=>rows.set('GET '+p,[a,h]),post:(p,a,h)=>rows.set('POST '+p,[a,h])};
 let source='rest',now=T+5*step,calls=0,archiveCalls=0,archiveRows=[];const auth=()=>{};
 require('../routes/paper-ticket')(app,{requireAuth:auth,Market:{TF_MS:{'5m':step},getCandles:async()=>{calls++;return {
  provider:'deriv',source,offline:source==='cache',candles:[anchor,bar(1,105,110,104,109)]};}},actifs:()=>[{symbol:'frxXAUUSD',provider:'deriv'},{symbol:'frxEURUSD',provider:'deriv'}],clock:()=>now,archive:()=>({read:async(symbol,tf,provider,opts)=>{
  archiveCalls++;assert.deepEqual([symbol,tf,provider,opts.limite],['frxXAUUSD','5m','deriv',200]); return archiveRows;
 }})});
 const scope={symbol:'frxXAUUSD',provider:'deriv',tf:'5m'};
 const call=async(m,params,token='sessionA')=>{
  const [guard,h]=rows.get(m+' /api/backtest/paper-ticket');assert.equal(guard,auth);
  const res={set(k,v){assert.equal(k,'Cache-Control');assert.equal(v,'no-store');},code:200,status(x){this.code=x;return this;},json(x){this.body=x;return this;}};
  await h({query:params,body:params,session:{token}},res);return res;
 };
 const opened=await call('GET',scope);
 assert.deepEqual(opened.body.clotures,[T+step]);
 const request={...scope,...order,windowId:opened.body.windowId};
 assert.equal((await call('POST',request)).body.resultatNet,7);
 assert.equal((await call('POST',{...request,provider:'binance'})).code,422);
 assert.equal((await call('POST',{...request,symbol:'frxEURUSD'})).code,409);
 assert.equal((await call('POST',request,'sessionB')).code,409);
 assert.equal((await call('POST',{...request,decisionAt:T+2*step})).code,422);
 assert.equal((await call('POST',{...request,windowId:undefined})).code,409);
 source='cache'; // the provider fails after opening the verified window
 assert.equal((await call('POST',request)).body.resultatNet,7);
 assert.equal(calls,1);
 assert.equal((await call('GET',scope)).code,503);
 now+=600000;
 const expired=await call('POST',request);
 assert.equal(expired.code,409);
 assert.equal(expired.body.code,'PAPER_WINDOW_UNAVAILABLE');
 assert.equal(calls,2);
 assert.equal(archiveCalls,0);
 const archived={...scope,source:'archive'};
 assert.equal((await call('GET',archived)).body.code,'PAPER_HISTORY_EMPTY');
 archiveRows=[anchor,bar(1,105,110,104,109),bar(3,105,106,104,105)].map(x=>({...x,provider:'deriv'}));
 const fromArchive=await call('GET',archived);
 assert.deepEqual(fromArchive.body.clotures,[T+step]);
 assert.deepEqual(fromArchive.body.historique,{source:'archive',du:T,au:T+4*step,bougies:3});
 const archiveTicket={...archived,...order,windowId:fromArchive.body.windowId};
 assert.equal((await call('POST',archiveTicket)).body.resultatNet,7);
 assert.equal((await call('POST',{...archiveTicket,source:'direct'})).code,409);
 assert.equal(calls,2);assert.equal(archiveCalls,2);
 archiveRows[0].provider='yahoo';
 assert.equal((await call('GET',archived)).body.code,'PAPER_HISTORY_INVALID');
 archiveRows[0].provider='deriv';archiveRows[0].l=200;
 assert.equal((await call('GET',archived)).body.code,'PAPER_HISTORY_INVALID');
 assert.equal(calls,2);
});
