'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {scanCandidates,readScanSnapshot}=require('../../frontend/src/pages/market-radar-page');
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
test('GET du scanner conserve le cycle et ses motifs, POST accepte le cycle direct',()=>{
  const at='2026-12-12T11:33:41.000Z';
  const market={symbol:'frxEURUSD',provider:'deriv'};
  const cycle={at,tfs:['15m'],resultats:[{symbole:market.symbol,provider:market.provider,
    direction:'BUY',tf:'15m',clotureAt:Date.parse(at)-60_000}],erreurs:['Marché B : données non fiables']};
  assert.deepEqual(readScanSnapshot(cycle),cycle);
  assert.deepEqual(readScanSnapshot({actif:true,dernier:cycle,erreurs:cycle.erreurs}),cycle);
  assert.deepEqual(readScanSnapshot({dernier:cycle,erreurs:[]}),cycle);
  assert.equal(scanCandidates([market],readScanSnapshot({dernier:cycle}), '15m').length,1);
});
test('un échec de planification reste visible, même sans cycle',()=>{
  assert.equal(readScanSnapshot({dernier:null,erreurs:[]}),null);
  assert.deepEqual(readScanSnapshot({dernier:null,erreurs:['Fournisseur indisponible',5]}),
    {erreurs:['Fournisseur indisponible']});
  const cycle={at:'2026-12-12T11:00:00Z',resultats:[],erreurs:['Ancien refus']};
  assert.deepEqual(readScanSnapshot({dernier:cycle,erreurs:['Dernier cycle interrompu']}),
    {...cycle,erreurs:['Dernier cycle interrompu']});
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

test('Radar empty-state tells apart missing quotes, unavailable profiles and no opportunities', () => {
 const {emptyRadarMessage}=require('../../frontend/src/pages/market-radar-page');
 const base={at:'2026-12-12T15:00:00Z',tfs:['5m'],couverture:{'5m':{demandes:3,cotationsValides:0,evaluations:0}}};
 assert.match(emptyRadarMessage(null,'5m'),/Aucun cycle/);
 assert.match(emptyRadarMessage({...base,profilsDemandes:1,profilsAdmissibles:0},'5m'),/aucun des profils/);
 assert.match(emptyRadarMessage(base,'5m'),/Aucune cotation/);
 assert.match(emptyRadarMessage(base,'15m'),/ne couvre pas/);
 base.couverture['5m'].cotationsValides=1;
 assert.match(emptyRadarMessage(base,'5m'),/n’a pu être évaluée/);
 base.couverture['5m'].evaluations=1;
 assert.match(emptyRadarMessage(base,'5m'),/Aucune opportunité fraîche/);
});
