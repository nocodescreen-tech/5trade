'use strict';
const test=require('node:test'),A=require('node:assert/strict');
const SR=require('../engine/sr-retest-research');
const SD=require('../engine/supply-demand-walk-forward');
const {UT}=require('../engine/supply-demand-research');
const doc={id:'sr',title:'S/R Retest Indices Synthétiques Deriv',content:'H4 H1 M15 M5 : rebond ou retest, ATR 0,25.'};
const fees={parSymbole:{R_75:{spread:.8,glissement:.15}}};
const candles=(tf,n)=>Array.from({length:n},(_,i)=>({t:i*UT[tf],o:100,h:101,l:99,c:100,closed:true}));
test('catalogue S/R checks the saved source and offers only actually covered symbols and M5',()=>{
 const F=require('../core/frais');
 const markets=[{symbol:'R_75',provider:'deriv'},{symbol:'R_50',provider:'other'},{symbol:'R_25',provider:'deriv',actif:false}];
 const catalogue=(symbol,tf)=>SR.candidats([doc,{...doc,id:'ref',actif:false},{...doc,id:'empty',content:''}],{symbol,tf,provider:'deriv'},markets,fees,F);
 A.equal(catalogue('R_75','5m').length,1);
 A.equal(catalogue('R_75','5m')[0].eligible,true);
 A.equal(catalogue('R_75','15m')[0].eligible,false);
 A.equal(catalogue('R_75','15m')[0].instrument,'R_75');
 A.equal(catalogue('R_25','5m')[0].eligible,false);
 A.equal(SR.scope.test('JD75'),false);
});
test('zone H1 needs two separate confirmed reactions within 0.25 ATR',()=>{
 const h=candles('H1',28);
 h[6].l=98;h[25].l=97.9;
 A.deepEqual(SR.zonesH1(h.slice(0,-1)),[]);
 const [z]=SR.zonesH1(h);
 A.equal(z.reactions,2);
 A.equal(z.verifiedAt,28*UT.H1);
 h[25].l=96;
 A.deepEqual(SR.zonesH1(h),[]);
});
test('rebond and first retest are distinguished; no entry on an unconfirmed poke or a later touch',()=>{
 const support={lo:99.9,hi:100.1,type:'support',verifiedAt:UT.M15};
 const prev={o:100.3,c:100.2,h:100.4,l:100.1,t:0};
 const rejet={o:100,c:100.4,h:100.5,l:99.5,t:UT.M15};
 A.equal(SR.declenchements([prev,rejet],support,'BUY')[0].type,'rebond');
 A.deepEqual(SR.declenchements([prev,{...rejet,c:99.95}],support,'BUY'),[]);
 const res={...support,type:'resistance'};
 const breakBar={o:99.7,c:100.5,h:100.6,l:99.5,t:UT.M15};
 const retest={o:100.2,c:100.3,h:100.4,l:100.01,t:UT.M15*2};
 A.deepEqual(SR.declenchements([{...prev,c:100.05},breakBar],res,'BUY'),[]);
 A.equal(SR.declenchements([{...prev,c:100.05},breakBar,retest],res,'BUY')[0].type,'cassure_retest');
 const repeated={...retest,t:UT.M15*3};
 A.equal(SR.declenchements([{...prev,c:100.05},breakBar,retest,repeated],res,'BUY').length,1);
 const sellRes={...res,lo:99.9,hi:100.1};
 const sell={o:100,c:99.6,h:100.5,l:99.5,t:UT.M15};
 A.equal(SR.declenchements([prev,sell],sellRes,'SELL')[0].type,'rebond');
});
test('0.25 ATR risk margin and opposing structure preserve 2R and optional TP3',()=>{
 const z={type:'support',lo:99,hi:100};
 const lowRes={type:'resistance',lo:104.49,hi:105};
 A.equal(SR.niveaux(z,'BUY',101,1,[lowRes]),null);
 const v=SR.niveaux(z,'BUY',101,1,[{...lowRes,lo:106,hi:107}]);
 A.equal(v.stop,98.75);
 A.equal(v.tp2,105.5);
 A.equal(v.tp3,null);
 A.equal(v.plafondRisquePct,.5);
});
test('gaps, future bars, and active candles cannot complete a historical signal',()=>{
 const asOf=24*UT.H4;
 const series=Object.fromEntries(Object.keys(UT).map(tf=>[tf,candles(tf,asOf/UT[tf])]));
 const original=SR.inspecter({series,asOf});
 A.equal(original.statut,'evalue');
 A.equal(original.candidat,null);
 for(const tf of Object.keys(UT)){
   const withFuture={...series,[tf]:[...series[tf],{t:asOf,o:999,h:1000,c:999,l:998,closed:false}]};
   A.deepEqual(SR.inspecter({series:withFuture,asOf}),original);
 }
 const gappy={...series,M15:series.M15.filter((_,i)=>i!==20)};
 A.equal(SR.inspecter({series:gappy,asOf}).statut,'non_evalue');
});
test('the shared HTTP route runs the original S/R fiche on four clocks without alerts or writes',async()=>{
 const routes={},app={get(){},post(path,_,handler){routes[path]=handler;}};
 const asOf=60*UT.H4,reads=[];
 require('../routes/supply-demand-research')(app,{
  requireAuth(){},listStrategies:async()=>[doc],clock:()=>asOf,feeConfig:()=>fees,
  actifs:()=>[{symbol:'R_75',provider:'deriv',actif:true}],
  Market:{getCandles:async(symbol,tf,n)=>{
    reads.push(tf);
    const k=Object.keys(SD.units).find(u=>SD.units[u]===tf);
    return {provider:'deriv',source:'live',candles:candles(k,asOf/UT[k]).slice(-n)};
  }}
 });
 const response=(body)=>new Promise((resolve,reject)=>{
   let status=200;
   routes['/api/backtest/walk-forward/sr-retest']({body},{status(n){status=n;return this;},json(data){resolve({status,...data});}}).catch(reject);
 });
 const base={symbol:'R_75',provider:'deriv',tf:'5m',source:'live',strategyId:'sr'};
 A.equal((await response({...base,tf:'15m'})).status,422);
 A.equal((await response({...base,reglages:{}})).status,422);
 A.equal(reads.length,0);
 const r=await response(base);
 A.equal(r.status,200,r.error);
 A.deepEqual(new Set(reads),new Set(['5m','15m','1h','4h']));
 A.equal(r.preparation.origine,'sr-reference-v2');
 A.equal(r.publicationAutorisee,false);
 A.equal(r.selectionAppliedToLive,false);
 A.equal(r.qualificationRecherche.statut,'non_etablie');
 A.equal(r.data.ohlcvProof.status,'available');
 A.equal(r.data.ohlcvProof.scope.symbol,'R_75');
 A.equal(r.dataMtf.length,4);
 A.ok(r.dataMtf.every(x=>x.ohlcvProof.status==='available'&&x.segmentsRepares===null));
 A.equal(r.evidence.ohlcvManifest.status,'available');
 A.equal(r.outOfSample.n,0);
});

test('a bullish rebound requires a confirmed reversal, while a flip requires a new M5 break',()=>{
 const bars=candles('M5',25);
 // Confirmed lower highs and lows before a bullish close through the last high.
 Object.assign(bars[4],{h:108});Object.assign(bars[8],{l:96});
 Object.assign(bars[13],{h:105});Object.assign(bars[17],{l:94});
 const candidate={...bars.at(-1),c:106,h:107};
 const pre=bars.slice(0,-1);
 A.equal(SR.confirmationStructure(pre,candidate,'BUY','rebond').price,105);
 A.equal(SR.confirmationStructure(pre,{...candidate,c:104},'BUY','rebond'),null);
 const mixed=pre.map(x=>({...x}));mixed[17].l=97;
 A.equal(SR.confirmationStructure(mixed,candidate,'BUY','rebond'),null);
 A.equal(SR.confirmationStructure(mixed,candidate,'BUY','cassure_retest').price,105);
 const mirror=x=>({...x,o:200-x.o,l:200-x.h,h:200-x.l,c:200-x.c});
 A.equal(SR.confirmationStructure(pre.map(mirror),mirror(candidate),'SELL','rebond').price,95);
});
test('profile variant really accepts M30 and D1 data without inventing a close',()=>{
 const steps={D1:86400000,M30:1800000};
 const asOf=24*steps.D1;
 const series=Object.fromEntries(Object.entries(steps).map(([tf,ms])=>[tf,Array.from({length:asOf/ms},(_,i)=>({t:i*ms,o:100,c:100,h:101,l:99,closed:true}))]));
 const profile={contextTf:'1d',zoneTf:'D1',confirmTf:'30m',execTf:'M30'};
 const r=SR.inspecterVariante({series,profile,asOf});
 A.equal(r.statut,'evalue');A.equal(r.candidat,null);
 const missing={...series,M30:series.M30.slice(0,-1)};
 A.equal(SR.inspecterVariante({series:missing,profile,asOf}).statut,'non_evalue');
});
test('a rebound on the last close of a same-timeframe variant cannot confirm itself',()=>{
 const steps={H1:3600000,M15:900000};
 const asOf=30*steps.H1+2*steps.M15;
 const series={H1:candles('H1',30),M15:candles('M15',asOf/steps.M15)};
 // Two confirmed level reactions in H1 and a bullish rejection on final M15.
 series.H1[6].l=98;series.H1[24].l=97.9;
 Object.assign(series.M15.at(-2),{o:100.2,c:100,h:100.4,l:99});
 Object.assign(series.M15.at(-1),{o:98,c:99.2,h:101,l:96});
 const profile={contextTf:'H1',zoneTf:'H1',confirmTf:'M15',execTf:'M15'};
 const r=SR.inspecterVariante({series,profile,asOf});
 A.equal(r.statut,'evalue');A.equal(r.candidat,null);
});

test('validated immutable specialist suffix is exactly equal to the original full-prefix inspector across chronological and reversed closes',()=>{
 const final=180*UT.H4,series=Object.fromEntries(Object.entries(UT).map(([k,step])=>[k,Array.from({length:final/step},(_,i)=>{
  // Deterministic adversarial structural fixture, not provider candles.
  const p=200+Math.sin(i/11)*2+Math.sin(i/83)*4+Math.sin(i/197)*8,o=p+.18*Math.sin(i),c=p+.15*Math.cos(i/3);
  return {t:i*step,o,c,h:Math.max(o,c)+.24,l:Math.min(o,c)-.24,closed:true};
 })]));
 const prepared=SR.prepareReplayInspector(series,{asOf:final});
 const times=Array.from({length:520},(_,i)=>final-i*UT.M5).concat([20*UT.H4,20*UT.H4-UT.M5,20*UT.H4+UT.M5,
  final-UT.M15,final-UT.M15-1,final-UT.H1,final-UT.H4]);
 for(const at of times){
  A.deepEqual(prepared.inspect({asOf:at}),SR.inspecter({series,asOf:at}),'causal prefix mismatch '+at);
 }
 A.ok(Object.isFrozen(prepared.series)&&Object.isFrozen(prepared.series.M5)&&Object.isFrozen(prepared.series.M5[0]));
 const expected=prepared.inspect({asOf:final-10*UT.M5});
 series.M5.at(-11).c=999999; // source mutation cannot reach frozen copy
 A.deepEqual(prepared.inspect({asOf:final-10*UT.M5}),expected);
 A.equal(prepared.inspect({asOf:final+UT.M5}).statut,'non_evalue');
 A.equal(prepared.inspect({asOf:NaN}).statut,'non_evalue');
});
test('prepared specialist rejects gaps, duplicate, unsorted, invalid OHLC and open eligible candle; future data has no influence',()=>{
 const asOf=24*UT.H4,series=Object.fromEntries(Object.keys(UT).map(k=>[k,candles(k,asOf/UT[k])]));
 const original=SR.prepareReplayInspector(series,{asOf});
 for(const k of Object.keys(UT)){
  const rows=series[k],bad=[
   [...rows.slice(0,5),rows[4],...rows.slice(5)],
   [...rows.slice(0,5),rows[6],rows[5],...rows.slice(7)],
   rows.filter((_,i)=>i!==5),
   [...rows.slice(0,5),{...rows[5],closed:false},...rows.slice(6)],
   [...rows.slice(0,5),{...rows[5],h:1},...rows.slice(6)],
   [...rows.slice(0,5),{...rows[5],t:NaN},...rows.slice(6)]];
  for(const invalid of bad)A.throws(()=>SR.prepareReplayInspector({...series,[k]:invalid},{asOf}),/Historique non continu|Bougie clôturée invalide|Horodatage/);
  const future={...series,[k]:[...rows,{t:asOf,o:99999,h:100000,l:1,c:99999,closed:false}]};
  const prepared=SR.prepareReplayInspector(future,{asOf});
  for(const at of [asOf,asOf-UT.M5,asOf-UT.H1])
   A.deepEqual(prepared.inspect({asOf:at}),original.inspect({asOf:at}));
 }
});

test('S/R diagnostic localizes the deepest observed stage without changing entry or confirmation rules',()=>{
 const base=24*UT.H4;
 const series=Object.fromEntries(Object.entries(UT).map(([tf,step])=>[tf,candles(tf,Math.floor((base+2*UT.H1)/step))]));
 const read=(at)=>SR.inspecter({series,asOf:at});
 const mi=base/UT.M15,idx=base/UT.M5;
 A.equal(read(base).stage,'sr_h1_zone');
 series.H1[60].l=98;series.H1[85].l=97.9;
 A.equal(read(base).stage,'sr_m15_setup');
 Object.assign(series.M15[mi-2],{o:100.2,c:100,h:100.4,l:99});
 Object.assign(series.M15[mi-1],{o:98,c:99.2,h:101,l:96});
 A.equal(read(base).stage,'sr_m5_waiting');
 A.equal(read(base+UT.M5).stage,'sr_m5_confirmation');
 A.equal(read(base+7*UT.M5).stage,'sr_m5_expired');
 Object.assign(series.M5[idx],{o:100,c:97,l:96});
 A.equal(read(base+UT.M5).stage,'sr_m5_invalidated');
 Object.assign(series.M5[idx-20],{h:108});Object.assign(series.M5[idx-16],{l:96});
 Object.assign(series.M5[idx-11],{h:105});Object.assign(series.M5[idx-7],{l:94});
 Object.assign(series.M5[idx],{o:100,c:106,h:107,l:99});
 const confirmed=read(base+UT.M5);
 A.equal(confirmed.stage,'ready');A.equal(confirmed.candidat.direction,'BUY');
 A.equal(confirmed.candidat.entreeAt,base+UT.M5);
 A.equal(confirmed.candidat.niveaux.rrPrincipal,2);
 A.equal(read(base+2*UT.M5).stage,'sr_m5_already_confirmed');
 const prepared=SR.prepareReplayInspector(series,{asOf:base+8*UT.M5});
 for(let i=0;i<=8;i++) A.deepEqual(prepared.inspect({asOf:base+i*UT.M5}),read(base+i*UT.M5));
 const replay=SD.rejouer(series.M5.slice(idx-2,idx+9),series,{params:{},sorties:[0,100,0]},{symbol:'R_75',fees,inspect:prepared.inspect});
 A.ok(replay.diagnostic.byStage['S/R M5 : attente de la première clôture après le setup M15']>=1);
 A.equal(Object.values(replay.diagnostic.byReason).reduce((a,b)=>a+b,0)+replay.diagnostic.candidates,replay.diagnostic.evaluated);
 A.equal(Object.values(replay.diagnostic.byStage).reduce((a,b)=>a+b,0),Object.values(replay.diagnostic.byReason).reduce((a,b)=>a+b,0));
 A.equal(replay.coverage.unprocessed,0);
 A.equal(replay.diagnostic.candidates,1);
});
