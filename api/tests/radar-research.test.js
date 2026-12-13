'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Scan=require('../delivery/scan');
const Research=require('../engine/strategies-research');
const {readResearchRows,scanCandidates,readScanSnapshot}=require('../../frontend/src/pages/market-radar-page');
const step=300000, now=Date.UTC(2026,11,13,8,0,1);
const marketId={symbol:'R_75',provider:'deriv'};
const closes=Array.from({length:150},(_,i)=>{
 const c=i===149?102:100+Math.sin(i)*0.7;
 return {t:now-1000-(150-i)*step,o:c,h:c+0.5,l:c-0.5,c,v:10,closed:true};
});
async function run(feed,{radarRecherche=true,active=[marketId],mode=Scan.MODES_SCAN.SURVEILLANCE}={}){
 let calls=0;
 const market={listSymbols:()=>[marketId],TF_MS:{'5m':step},getCandles:async(...args)=>{
  assert.deepEqual(args,['R_75','5m',300,'deriv']);calls++;return feed;
 }};
 let engine=0,paper=0;
 const scan=await Scan.scanComplet({market,signals:{decider(){engine++;}},
  symbolesAutorises:active,mode,tf:'5m',tfsPour:()=>['5m'],
  observer:()=>{paper++;},strategies:[{id:'fiche-incomplete',executable:false}],
  radarRecherche,clock:()=>now});
 return {scan,calls,engine,paper};
}
test('Radar runs all six methods on one exact feed even without an executable imported profile',async()=>{
 for(const mode of [Scan.MODES_SCAN.SURVEILLANCE,Scan.MODES_SCAN.TRADING_AUTORISE]){
  const {scan,calls,engine,paper}=await run({provider:'deriv',candles:closes},{mode});
  assert.deepEqual([calls,engine,paper],[1,0,0]);
  assert.equal(scan.profilsAdmissibles,0);
  assert.deepEqual(scan.resultats,[]);
  assert.equal(scan.signaux,0);
  assert.deepEqual([scan.recherche.publication,scan.recherche.ordres],[false,false]);
  const row=scan.recherche.lectures[0];
  assert.deepEqual(row.methodes.map(m=>m.id),Research.strategies.map(m=>m.id));
  assert.equal(row.methodes.find(m=>m.id==='donchian-20').lecture,'detection_haussiere');
  assert.equal(row.clotureAt,now-1000);
  const data=readScanSnapshot({dernier:{...scan,at:new Date(now+1).toISOString()}});
  assert.equal(readResearchRows(data,[marketId]).length,1);
  assert.deepEqual(scanCandidates([marketId],data,'5m'),[]);
  assert.deepEqual(readResearchRows(data,[{...marketId,actif:false}]),[]);
  assert.deepEqual(readResearchRows({...data,recherche:{...data.recherche,ordres:true}},[marketId]),[]);
 }
});
test('Radar never runs research on stale, future, substituted, offline, cached or unauthorized feeds',async()=>{
 for(const feed of [
  {provider:'deriv',candles:closes.slice(0,-1)},
  {provider:'deriv',candles:closes.slice(0,99)},
  {provider:'deriv',candles:closes.map(x=>({...x,t:x.t+151*step}))},
  {provider:'deriv',candles:closes.map(x=>({...x,provider:'other'}))},
  {provider:'deriv',candles:closes,source:'cache'},
  {provider:'other',candles:closes},
  {provider:'deriv',candles:closes,offline:true}
 ]){
  const {scan}=await run(feed);
  assert.deepEqual(scan.recherche.lectures,[]);
  assert.equal(scan.signaux,0);
 }
 const disabled=await run({provider:'deriv',candles:closes},{active:[]});
 assert.equal(disabled.calls,0);
 assert.deepEqual(disabled.scan.recherche.lectures,[]);
 assert.equal((await run({provider:'deriv',candles:closes},{radarRecherche:false})).scan.recherche,undefined);
});
