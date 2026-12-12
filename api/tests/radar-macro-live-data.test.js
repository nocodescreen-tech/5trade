'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {scanCandidates}=require('../../frontend/src/pages/market-radar-page');
const {rankOpportunities}=require('../engine/market-radar');
const {loadMacroEvents,evaluateMacroPolicy}=require('../market-intelligence/macro-policy');

test('radar reads resultats and the real closure, with exact provider and requested timeframe',()=>{
  const now=Date.parse('2026-12-11T17:52:00Z');
  const box={symbole:'frxEURUSD',provider:'deriv',tf:'15m',direction:'BUY',clotureAt:now-2*60_000};
  const result=scanCandidates([{symbol:'frxEURUSD',provider:'deriv'}],{
    signaux:6,resultats:[box,{...box,tf:'5m'},{...box,provider:'twelvedata'},
      {...box,clotureAt:null},{...box,direction:'NEUTRAL'}]
  },'15m');
  assert.equal(result.length,1);
  assert.equal(result[0].timestamp,box.clotureAt);
  assert.equal(result[0].mtfAligned,false);
  assert.equal(result[0].regimeCompatible,false);
  const ranked=rankOpportunities({nowMs:now,allowedInstruments:['EURUSD'],allowedTimeframes:['15m'],candidates:result});
  assert.equal(ranked[0].provider,'deriv');
  assert.equal(ranked[0].isStale,false);
  assert.equal(ranked[0].ageMs,120000);
  assert.equal(rankOpportunities({nowMs:now,allowedInstruments:['EURUSD'],allowedTimeframes:['15m'],candidates:[{...result[0],timestamp:now+1} ]})[0].isStale,true);
});
test('macro server uses the exported provider method and degraded snapshots do not certify a free window',async()=>{
  const source=fs.readFileSync(path.join(__dirname,'../server.js'),'utf8');
  assert.match(source,/news: \{ chargerCalendrier: force => News\.chargerCalendrier\(force\) \}/);
  const sample={titre:'Exemple de test',devise:'USD',date:Date.UTC(2026,11,11,15),impactNiveau:3,source:'fixture'};
  const events=await loadMacroEvents({chargerCalendrier:async force=>{assert.equal(force,true);return {evenements:[sample]};}},true);
  assert.equal(events[0].currency,'USD');
  assert.equal(events[0].impact,'high');
  const degraded=await loadMacroEvents({chargerCalendrier:async()=>({degrade:true,evenements:[sample]})});
  assert.equal(degraded,null);
  assert.equal(evaluateMacroPolicy({events:degraded,instrument:'XAUUSD'}).dataAvailable,false);
});
