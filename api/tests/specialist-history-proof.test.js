'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const P=require('../data-engine/specialist-history-proof'),OHLCV=require('../data-engine/ohlcv-proof');
const W=require('../engine/supply-demand-walk-forward'),S=require('../engine/supply-demand-research'),Proofs=require('../data-engine/research-proofs');
// Timestamp scope from production export, synthetic OHLC fixtures only.
const {UT}=S,asOf=1798290300000;
const bar=t=>({t,o:100,h:101,l:99,c:100,closed:true,provider:'deriv',v:0});
function fixture(){
 const n=10000,M5=Array.from({length:n+90},(_,i)=>bar(asOf-(n+90-i)*UT.M5)),fenetre=M5.slice(-n);
 const series={M5,fenetre},requestedByUnit={M5:n+90};
 for(const k of ['H4','H1','M15']){
  const requested=Math.ceil((asOf-fenetre[0].t)/UT[k])+100;
  requestedByUnit[k]=requested;
  const lastClose=Math.floor(asOf/UT[k])*UT[k];
  series[k]=Array.from({length:requested},(_,i)=>bar(lastClose-(requested-i)*UT[k]));
 }
 return {series,units:W.units,symbol:'R_75',provider:'deriv',source:'archive',requested:n,requestedByUnit,asOf};
}
test('exact specialist 10k execution window and 10090 warmup are separate canonical proofs',()=>{
 const input=fixture(),r=P.build(input),m5=r.dataMtf.find(d=>d.timeframe==='5m');
 assert.equal(r.data.count,10000);assert.equal(r.data.requested,10000);assert.equal(m5.count,10090);assert.equal(m5.requested,10090);
 assert.equal(r.data.ohlcvProof.window.from,input.series.fenetre[0].t);assert.equal(m5.ohlcvProof.window.from,input.series.M5[0].t);
 assert.equal(r.data.ohlcvProof.window.to,asOf);assert.equal(m5.ohlcvProof.window.to,asOf);
 assert.notEqual(r.data.ohlcvProof.sha256,m5.ohlcvProof.sha256);
 assert.equal(r.data.sha256,W.hash(input.series.fenetre));assert.equal(m5.sha256,W.hash(input.series.M5));
 assert.deepEqual(r.dataMtf.map(x=>[x.timeframe,x.count,x.from,x.to]),[['4h',309,1793836800000,1798286400000],['1h',934,1794927600000,1798290000000],['15m',3434,1795199400000,1798290000000],['5m',10090,1795263300000,1798290300000]]);
 assert.equal(r.ohlcvManifest.entries.length,5);assert.equal(r.ohlcvManifest.status,'available');
 assert.equal(r.ohlcvManifest.publicationAutorisee,false);assert.match(r.ohlcvManifest.sha256,/^[a-f0-9]{64}$/);
 for(const row of [r.data,...r.dataMtf]){
  assert.equal(row.ohlcvProof.version,OHLCV.VERSION);assert.equal(row.ohlcvProof.scope.symbol,'R_75');
  assert.equal(row.etatSynchronisation,'continuite_interne_verifiee');assert.equal(row.continuity,true);
  assert.deepEqual(row.trousReels,[]);assert.equal(row.trousNonVerifies,null);assert.equal(row.fermeturesConfirmees,null);assert.equal(row.segmentsRepares,null);
  assert.equal(row.observedWindow.scope,'interieur_de_la_serie_fournie');assert.equal(row.tailAligned,true);
  const key=Object.keys(W.units).find(k=>W.units[k]===row.timeframe);
  const bars=row.role==='fenetre_rejeu'?input.series.fenetre:input.series[key];
  assert.equal(row.ohlcvProof.sha256,OHLCV.fingerprint(bars,{symbol:'R_75',provider:'deriv',tf:row.timeframe,asOf}).sha256);
 }
});
test('canonical parity ignores property ordering, while different warmup, provider or timeframe cannot masquerade as identical',()=>{
 const input=fixture(),a=P.build(input),ordered=fixture();
 ordered.series.H1=ordered.series.H1.map(b=>({provider:b.provider,closed:b.closed,v:b.v,c:b.c,l:b.l,h:b.h,o:b.o,t:b.t}));
 const b=P.build(ordered);
 assert.equal(a.ohlcvManifest.sha256,b.ohlcvManifest.sha256);
 assert.notEqual(a.dataMtf.find(d=>d.timeframe==='1h').sha256,b.dataMtf.find(d=>d.timeframe==='1h').sha256);
 assert.equal(OHLCV.compare(input.series.fenetre,input.series.M5,{symbol:'R_75',provider:'deriv',tf:'5m',asOf}).status,'different_window');
 ordered.series.H1[0].provider='binance';
 const bad=P.build(ordered),row=bad.dataMtf.find(d=>d.timeframe==='1h');
 assert.equal(row.ohlcvProof.status,'unavailable');assert.equal(row.etatSynchronisation,'non_verifie');assert.equal(row.trousReels,null);
 assert.equal(bad.ohlcvManifest.status,'partial');assert.equal(bad.ohlcvManifest.sha256,undefined);
});
test('gaps, off-grid, incomplete actual depth and unverified repairs are not presented as synchronized',()=>{
 const input=fixture();input.series.H1=input.series.H1.filter((_,i)=>i!==3);
 let row=P.build(input).dataMtf.find(d=>d.timeframe==='1h');
 assert.equal(row.continuity,false);assert.equal(row.requestedComplete,false);assert.equal(row.trousNonVerifies.length,1);
 assert.equal(row.trousReels,null);assert.equal(row.fermeturesConfirmees,null);assert.equal(row.segmentsRepares,null);
 assert.equal(row.etatSynchronisation,'non_verifie');
 input.series.H1=input.series.H1.map(b=>({...b,t:b.t-1}));row=P.build(input).dataMtf.find(d=>d.timeframe==='1h');
 assert.equal(row.continuity,null);assert.equal(row.etatSynchronisation,'non_verifie');assert.equal(row.trousNonVerifies,null);
 assert.match(row.raisonSynchronisation,/hors grille/);
});
test('persisted variant preserves canonical manifest and the original zero-trade nonqualification',()=>{
 const result=P.build(fixture()),report={success:true,mode:'variante_recherche',publicationAutorisee:false,data:result.data,dataMtf:result.dataMtf,
  evidence:{ficheId:'fixture',publicationAutorisee:false,ohlcvManifest:result.ohlcvManifest},instrument:{symbol:'R_75',provider:'deriv',timeframe:'5m'},
  candidates:[{id:'fixture',version:'v1'}],folds:[],outOfSample:{n:0,rTotal:0,maxDrawdownR:0},qualificationRecherche:{statut:'non_etablie'}};
 const saved=Proofs.prepare('owner',report).payload;
 assert.deepEqual(saved.data,report.data);assert.deepEqual(saved.dataMtf,report.dataMtf);assert.deepEqual(saved.evidence,report.evidence);
 assert.equal(saved.outOfSample.n,0);assert.equal(saved.qualificationRecherche.statut,'non_etablie');assert.equal(saved.publicationAutorisee,false);
});
