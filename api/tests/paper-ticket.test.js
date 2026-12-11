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
 let source='deriv';const auth=()=>{};
 require('../routes/paper-ticket')(app,{requireAuth:auth,Market:{TF_MS:{'5m':step},getCandles:async()=>({
  provider:source,source:'rest',candles:[anchor,bar(1,105,110,104,109)]})},actifs:()=>[{symbol:'frxXAUUSD',provider:'deriv'}],clock:()=>T+2*step});
 const scope={symbol:'frxXAUUSD',provider:'deriv',tf:'5m'};
 const call=async(m,params)=>{
  const [guard,h]=rows.get(m+' /api/backtest/paper-ticket');assert.equal(guard,auth);
  const res={code:200,status(x){this.code=x;return this;},json(x){this.body=x;return this;}};
  await h({query:params,body:params},res);return res;
 };
 assert.deepEqual((await call('GET',scope)).body.clotures,[T+step]);
 assert.equal((await call('POST',{...scope,...order})).body.resultatNet,7);
 assert.equal((await call('POST',{...scope,...order,provider:'binance'})).code,422);
 source='cacheproxy';
 assert.equal((await call('POST',{...scope,...order})).code,503);
});
