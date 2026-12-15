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
 A.equal(r.preparation.origine,'sr-reference-v1');
 A.equal(r.publicationAutorisee,false);
 A.equal(r.selectionAppliedToLive,false);
 A.equal(r.qualificationRecherche.statut,'non_etablie');
});
