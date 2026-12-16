'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const Policy=require('../engine/pattern-policy');
const Patterns=require('../engine/patterns');
const Recognition=require('../engine/patternRecognition');
const Multi=require('../engine/signaux');
const {createAnalyticsRouter}=require('../routes/analytics');

const BAR=900000;
function series(at=Date.now()) {
  const end=Math.floor(at/BAR)*BAR;
  const candles=Array.from({length:35},(_,i)=>({t:end-(35-i)*BAR,o:100,h:102,l:98,c:101,v:20,closed:true}));
  candles.at(-2).o=101.2; candles.at(-2).c=100;
  Object.assign(candles.at(-1),{o:99.6,c:101.5});
  return candles;
}

test('one native catalog maps legacy runtime IDs and activates/deactivates the real detector', ()=>{
  const candles=series();
  const all=Patterns.analyse(candles);
  assert.ok(all.retenus.some(m=>m.id==='avalement' && m.catalogueId==='avalement-haussier'));
  assert.deepEqual(new Set(all.motifs.map(m=>m.catalogueId)),new Set(Policy.NATIVE_PATTERNS.filter(p=>p.scope==='partage').map(p=>p.id)));
  for (const aliases of [['avalement-haussier','compression-triangle','cassure-trendline'],['avalement','compression','trendline']]){
    const patternState=Policy.normalizePatternState({disabledNative:aliases,custom:[{id:'pat_free',name:'Fiche',rules:'Commencer un trade',enabled:true}]});
    const seen=Patterns.analyse(candles,{patternState});
    assert.ok(seen.motifs.every(m=>!['avalement','compression','trendline','pat_free'].includes(m.id)));
    assert.ok(Recognition.detecterPatterns(candles,{patternState}).every(m=>!['avalement','compression','trendline','pat_free'].includes(m.type)));
    assert.equal(Policy.presentCatalog(patternState).custom[0].supportsDetection,false);
    assert.ok(Multi.detecterTout(candles,{symbol:'BTCUSDT',timeframe:'15m'},{patternState,evidenceOnly:true,verifierFrais:false,verifierModele:false})
      .signaux.every(s=>!['motif:avalement','motif:compression','motif:trendline'].includes(s.id)));
  }
});

test('motifs and structure stay observational with live policy, never executable or confirmed',()=>{
  const candles=series();
  const r=Multi.detecterTout(candles,{symbol:'BTCUSDT',timeframe:'15m'},{evidenceOnly:true,verifierFrais:false,verifierModele:false});
  assert.ok(r.signaux.length>0);
  for(const signal of r.signaux){
    assert.equal(signal.diagnosticOnly,true);
    assert.equal(signal.autorisationExecution,false);
    assert.notEqual(signal.status,'confirme');
  }
  assert.equal(r.synthese.confirmes,0);
});

test('open or malformed candles cannot create the latest pattern',()=>{
  const candles=series();
  const forming={...candles.at(-1),t:candles.at(-1).t+BAR,o:20,h:900,l:12,c:80,closed:false};
  assert.deepEqual(Patterns.analyse([...candles,forming]),Patterns.analyse(candles));
  assert.deepEqual(Recognition.detecterPatterns([...candles,forming]),Recognition.detecterPatterns(candles));
  const bad={...forming,closed:true,c:900.1};
  assert.match(Patterns.analyse([...candles,bad]).raison,/OHLC invalide/);
  assert.match(Patterns.analyse([...candles,candles.at(-1)]).raison,/dupliquées/);
});

test('analytics route keeps symbol/provider, requires genuinely closed bars and consumes toggles', async ()=>{
  let rawState={disabledNative:['avalement-haussier']};
  let provider='deriv', queried, failClosed=false;
  const cand=series();
  const app=express();
  app.use(createAnalyticsRouter({
    requireAuth:(_req,_res,next)=>next(),
    market:{getCandles:async(...args)=>{queried=args;return {
      provider,source:'api',candles:[...cand,{...cand.at(-1),t:cand.at(-1).t+BAR,closed:true}]
    };}},
    db:{kvLire:async()=>{if(failClosed)throw Error('offline'); return rawState;}},
    detecterPatterns:Recognition.detecterPatterns
  }));
  const srv=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  const url='http://127.0.0.1:'+srv.address().port+'/api/patterns?symbol=R_25&tf=15m&provider=deriv';
  try {
    let r=await fetch(url);
    assert.equal(r.status,200);
    let body=await r.json();
    assert.deepEqual(queried,['R_25','15m',200,'deriv']);
    assert.equal(body.at,cand.at(-1).t+BAR);
    assert.equal(body.autorisationExecution,false);
    assert.equal(body.dataStatus,'observé');
    assert.equal(body.patterns.some(m=>m.type==='avalement'),false);
    rawState=null;
    body=await (await fetch(url)).json();
    assert.equal(body.patterns.some(m=>m.type==='avalement'),true);
    provider='binance';
    assert.equal((await fetch(url)).status,503);
    provider='deriv'; failClosed=true;
    r=await fetch(url);
    assert.equal(r.status,503);
    assert.match((await r.json()).error,/Configuration/);
  } finally {await new Promise(resolve=>srv.close(resolve));}
});

test('a custom diagnostic runs only a valid bounded spec, never free text or a direction',()=>{
 const candles=series();
 const doc={id:'pat_custom',name:'Petit corps',rules:'Texte documentaire',direction:'BUY',enabled:true,
  declarative:{version:1,conditions:[{metric:'bodyPct',op:'lte',value:50},{metric:'upperWickPct',op:'gt',value:0}]}};
 const state=Policy.normalizePatternState({custom:[doc,{...doc,id:'pat_text',declarative:null},
  {...doc,id:'pat_invalid',declarative:{version:1,conditions:[{metric:'constructor',op:'gte',value:0}]}},
  {...doc,id:'pat_disabled',enabled:false}]});
 const catalogue=Policy.presentCatalog(state).custom;
 assert.equal(catalogue[0].supportsDetection,true);
 assert.equal(catalogue[1].rules,'Texte documentaire');
 assert.equal(catalogue[1].supportsDetection,false);
 assert.equal(catalogue[2].supportsDetection,false);
 const pattern=Patterns.analyse(candles,{patternState:state}).retenus.find(p=>p.id===doc.id);
 assert.ok(pattern);
 assert.equal(pattern.sens,'neutre');
 assert.equal(pattern.directionDeclaree,'BUY');
 assert.equal(pattern.force,0);
 const matches=Recognition.detecterPatterns(candles,{patternState:state}).filter(p=>p.type.startsWith('pat_'));
 assert.deepEqual(matches.map(p=>p.type),['pat_custom']);
 assert.ok(matches[0].conditions.every(c=>c.ok));
 const signal=Multi.detecterTout(candles,{symbol:'BTCUSDT',timeframe:'15m'},{patternState:state}).signaux.find(s=>s.id==='motif:pat_custom');
 assert.equal(signal.diagnosticOnly,true);
 assert.equal(signal.entree,null);
 assert.deepEqual(signal.objectifs,[]);
 assert.equal(signal.autorisationExecution,false);
});

test('Motifs resolves the default legacy XAUUSD label on the real configured Deriv provider',async()=>{
 const market=require('../sources/market');
 const fixtures=series();
 const requests=[];
 const app=express();
 app.use(createAnalyticsRouter({
  requireAuth:(_req,_res,next)=>next(),
  db:{kvLire:async()=>null},
  market:{getCandles:async(symbol,tf,count,hint)=>{
   requests.push({symbol,tf,count,hint});
   const provider=hint||market.providerFor(symbol);
   market.verifierSymbole(market.providerById(provider),symbol);
   return {provider,source:'rest',candles:fixtures};
  }},
  detecterPatterns:Recognition.detecterPatterns
 }));
 const srv=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 const root='http://127.0.0.1:'+srv.address().port+'/api/patterns';
 try {
  for(const [query,symbol,provider] of [
   ['?symbol=XAUUSD&tf=15m','frxXAUUSD','deriv'],
   ['?symbol=xauusd&tf=15m&provider=deriv','frxXAUUSD','deriv'],
   ['?symbol=XAUUSD&tf=15m&provider=twelvedata','XAU/USD','twelvedata']
  ]){
   const res=await fetch(root+query), body=await res.json();
   assert.equal(res.status,200,JSON.stringify(body));
   assert.equal(body.symbol,symbol);
   assert.equal(body.provider,provider);
   assert.equal(body.dataStatus,'observé');
   assert.equal(body.autorisationExecution,false);
  }
  assert.equal(requests[2].hint,'twelvedata');
 }finally{await new Promise(resolve=>srv.close(resolve));}
});
