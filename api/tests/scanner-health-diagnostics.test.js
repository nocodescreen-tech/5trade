'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const Scan=require('../delivery/scan'),H=require('../delivery/scanner-health'),Q=require('../data-engine/quality');
const {radarSessionQuality}=require('../data-engine/radar-session-quality');
const {scannerDiagnostics,readScanSnapshot}=require('../../frontend/src/pages/market-radar-page');
const now=Date.parse('2026-12-26T13:04:00Z'),date='2026-12-26',symbol='frxEURUSD',week=['Mon','Tue','Wed','Thu','Fri'];
const exact=(id=symbol,times={open:['--'],close:['--']},days=week)=>({underlying_symbol:id,times,trading_days:days});
const receipt=(entries=[exact()],echo=date)=>({echo_req:{trading_times:echo},trading_times:{markets:[{submarkets:[{symbols:entries}]}]}});
const stale={ok:false,problemes:[{gravite:'critique',type:'peremption',detail:'Dernière bougie ancienne'}],mesures:{manquantes:0}};
const makeMarket=reply=>{let calls=0;return {market:{providerById:()=>({id:'deriv',_askOnce:async()=>{calls++;if(reply instanceof Error)throw reply;return reply;}})},calls:()=>calls}};
const verify=(market,tf,baseline=stale,opts={})=>radarSessionQuality({market,symbol,requestedProvider:'deriv',feed:{provider:'deriv',source:'rest',candles:[{t:now-2*86400000,closed:true,provider:'deriv'}]},tf,closes:[],now,clock:()=>now,mode:'1',baseline,qualityOptions:{timeframe:tf},...opts});
test('exact dated Deriv closure across every native timeframe classifies stale feed only; no admission or gap proof',async()=>{
 const provider=makeMarket(receipt());
 for(const tf of Object.keys(Q.TF_MS)){
  const r=await verify(provider.market,tf);
  assert.equal(r.quality,stale);assert.equal(r.quality.ok,false);assert.equal(r.closedSession,true);assert.equal(r.proof,undefined);
  assert.deepEqual([r.closedSessionEvidence.symbol,r.closedSessionEvidence.provider,r.closedSessionEvidence.day,r.closedSessionEvidence.tf],[symbol,'deriv',date,tf]);
  assert.match(r.closedSessionEvidence.calendarSha256,/^[a-f0-9]{64}$/);
  assert.equal(r.closedSessionEvidence.qualificationAutorisee,false);
 }
 assert.equal(provider.calls(),1);
 const gaps={ok:false,problemes:[{gravite:'critique',type:'trous',detail:'gap'}],mesures:{manquantes:1}};
 const result=await verify(provider.market,'1m',gaps,{closes:Array.from({length:30},(_,i)=>({t:now-(30-i)*60000,closed:true}))});
 assert.equal(result.quality,gaps);assert.equal(result.closedSession,undefined);assert.equal(result.proof,undefined);
});
test('unknown, contradictory, open, wrong-scope and additional faults never get a closure label',async()=>{
 const bad=[receipt([exact()], '2026-12-25'),receipt([exact('frxGBPUSD')]),receipt([exact(),exact()]),receipt([exact(symbol,{open:['--'],close:['--']},[...week,'Sat'])]),receipt([exact(symbol,{open:['00:00:00'],close:['23:59:59']},['Sat'])]),Error('calendar unavailable')];
 for(const reply of bad){const r=await verify(makeMarket(reply).market,'1m');assert.equal(r.quality,stale);assert.equal(r.closedSession,undefined);}
 const extra={...stale,problemes:[...stale.problemes,{gravite:'critique',type:'trous',detail:'gap'}]};
 const p=makeMarket(receipt());for(const args of [[extra,{}],[stale,{requestedProvider:'yahoo'}],[stale,{mode:'shadow'}],[stale,{feed:{provider:'deriv',source:'cache',candles:[]}}],[stale,{feed:{provider:'deriv',source:'rest',candles:[{provider:'yahoo'}]}}]]){
  const r=await verify(p.market,'1m',...args);assert.equal(r.closedSession,undefined);
 }
 assert.equal(p.calls(),0);
});
test('M1 automatic scan refuses stale closed market exactly as M5, zero decisions, unknown closure degrades',async()=>{
 let decisions=0;
 const tfms={'1m':60000,'5m':300000,'15m':900000};
 function market(reply){
  const p=makeMarket(reply);
  return {...p.market,TF_MS:tfms,listSymbols:()=>[{symbol,provider:'deriv'}],getCandles:async(_,tf)=>{const step=tfms[tf],end=Math.floor((now-2*86400000)/step)*step;return {source:'rest',provider:'deriv',candles:Array.from({length:40},(_,i)=>({t:end-(39-i)*step,o:100+i*.01,h:101+i*.01,l:99+i*.01,c:100+i*.01,v:14,closed:true,provider:'deriv'}))};}};
 }
 const run=reply=>Scan.scanComplet({market:market(reply),signals:{decider(){decisions++;return {decision:'ACHAT'};}},mode:Scan.MODES_SCAN.SURVEILLANCE,symbolesAutorises:[{symbol,provider:'deriv'}],tfsPour:()=>['1m','5m','15m'],strategies:[],clock:()=>now,radarSessionMode:'1'});
 const closed=await run(receipt()),unknown=await run(receipt([exact('frxGBPUSD')]));
 assert.equal(closed.diagnosticsScan.parType.fermeture_confirmee,3);assert.equal(closed.diagnosticsScan.parType.non_fiable,0);
 assert.equal(unknown.diagnosticsScan.parType.fermeture_confirmee,0);assert.equal(unknown.diagnosticsScan.parType.non_fiable,3);
 for(const tf of Object.keys(tfms)){assert.equal(closed.couverture[tf].cotationsValides,0);assert.equal(closed.couverture[tf].evaluations,0);assert.equal(closed.couverture[tf].fermeturesActuellesDeriv[symbol].day,date);}
 assert.equal(decisions,0);assert.equal(closed.signaux,0);assert.equal(unknown.signaux,0);
});
test('total counts are exact beyond capped legacy samples with no market/strategy fallback',async()=>{
 let engineCalls=0;
 const symbols=Array.from({length:30},(_,i)=>({symbol:'R_TEST_'+i,provider:'deriv'}));
 const market={TF_MS:{'15m':900000},listSymbols:()=>symbols,getCandles:async()=>({provider:'deriv',source:'cache',offline:true,candles:[]})};
 const r=await Scan.scanComplet({market,signals:{detect(){engineCalls++;}},mode:Scan.MODES_SCAN.SURVEILLANCE,symbolesAutorises:symbols,strategies:[],clock:()=>now});
 assert.equal(r.diagnosticsScan.total,31);assert.equal(r.diagnosticsScan.parType.non_fiable,30);assert.equal(r.diagnosticsScan.parType.configuration,1);
 assert.equal(r.erreurs.length,20);assert.equal(r.diagnosticsScan.omisLegacy,11);assert.equal(r.diagnosticsScan.echantillons.non_fiable.length,4);assert.equal(r.diagnosticsScan.omis.non_fiable,26);assert.equal(engineCalls,0);assert.equal(r.signaux,0);
});
test('health reads only automatic generation, real and configuration incidents degrade, confirmed closure has its own status',()=>{
 const count=H.createDiagnostics();for(let i=0;i<18;i++)count.add('fermeture_confirmee','MARCHE_FERME_ATTESTE','fermé');
 for(let i=0;i<2;i++)count.add('strategie_incompatible','STRATEGIE_INCOMPATIBLE','incompatible');
 const auto={source:'planificateur',actif:true,intervalleMin:15,dernier:{at:new Date(now-1000).toISOString(),couverture:{'1m':{demandes:8},'5m':{demandes:10}}},erreurs:count.errors,diagnosticsScan:count.summary()};
 const mixed=H.scannerStatus(auto,now);assert.equal(mixed.state,'degraded');assert.equal(mixed.diagnosticsScan.total,20);assert.equal(mixed.diagnosticsScan.incidentsTechniques,0);assert.equal(mixed.diagnosticsScan.blocagesStrategie,2);
 const closures=H.createDiagnostics();for(let i=0;i<18;i++)closures.add('fermeture_confirmee','FERME','fermé');
 assert.equal(H.scannerStatus({...auto,erreurs:closures.errors,diagnosticsScan:closures.summary()},now).state,'market_closed');
 assert.equal(H.scannerStatus({...auto,source:'manuel'},now).state,'not_checked');
 assert.equal(H.scannerStatus({...auto,dernier:null,derniereErreurCycle:now},now).state,'degraded');
 const legacy=H.scannerStatus({...auto,diagnosticsScan:null},now);assert.equal(legacy.state,'degraded');assert.match(legacy.error,/total non établi/);
});
test('UI accepts only reconciled structured counts, preserves auto failure not stale cycle diagnostics',()=>{
 const d=H.createDiagnostics();d.add('non_fiable','QUALITY','bad');
 const grouped=scannerDiagnostics(d.summary());assert.equal(grouped.total,1);assert.equal(grouped.groups.find(g=>g.key==='non_fiable').count,1);
 assert.equal(scannerDiagnostics({...d.summary(),total:99}),null);assert.equal(scannerDiagnostics({...d.summary(),publicationAutorisee:true}),null);
 const old=H.createDiagnostics();old.add('fermeture_confirmee','FERME','fermé');
 const current=readScanSnapshot({source:'planificateur',dernier:{at:new Date(now).toISOString(),diagnosticsScan:old.summary(),erreurs:old.errors},diagnosticsScan:d.summary(),erreurs:d.errors});
 assert.equal(current.source,'planificateur');assert.equal(current.diagnosticsScan.parType.non_fiable,1);
 const rejected=readScanSnapshot({dernier:{diagnosticsScan:old.summary()},diagnosticsScan:{total:999},erreurs:['Erreur actuelle']});assert.equal(rejected.diagnosticsScan,undefined);
});
test('manual completion cannot replace the last automatic diagnostic; first automatic exception remains degraded',async()=>{
 const make=n=>({listSymbols:()=>Array.from({length:n},(_,i)=>({symbol:'R_TEST_'+i,provider:'deriv'})),TF_MS:{'15m':900000},getCandles:async()=>({provider:'deriv',source:'cache',offline:true,candles:[]})});
 const autoMarket=make(1),symbols=autoMarket.listSymbols();
 Scan.stop();
 const wait=async()=>{for(let i=0;i<100;i++){const s=Scan.dernierScan({automatique:true});if(!s.enCours)return s;await new Promise(r=>setTimeout(r,5));}throw Error('fixture scan did not finish');};
 try{
  Scan.start({market:autoMarket,signals:{},mode:Scan.MODES_SCAN.SURVEILLANCE,symbolesAutorises:symbols,strategies:[],intervalleMin:123,clock:()=>now});
  const auto=await wait();assert.equal(auto.source,'planificateur');assert.equal(auto.intervalleMin,123);assert.equal(auto.diagnosticsScan.total,2);
  await Scan.scanComplet({market:make(4),signals:{},mode:Scan.MODES_SCAN.EXPLORATION,clock:()=>now});
  assert.equal(Scan.dernierScan().diagnosticsScan.total,4);
  assert.equal(Scan.dernierScan({automatique:true}).diagnosticsScan.total,2);
  assert.equal(H.scannerStatus(Scan.dernierScan({automatique:true}),now).diagnosticsScan.total,2);
  Scan.stop();
  Scan.start({market:{listSymbols:()=>{throw Error('fixture provider exception');}},signals:{},intervalleMin:123});
  const failed=await wait();
  assert.equal(failed.dernier,null);assert.equal(failed.diagnosticsScan.parType.erreur,1);assert.equal(H.scannerStatus(failed).state,'degraded');
 }finally{Scan.stop();}
});
test('calendar observation crossing a UTC day cannot classify a new day as closed',async()=>{
 const last=Date.parse('2026-12-26T23:59:59Z'),m=makeMarket(receipt());
 const r=await verify(m.market,'1m',stale,{now:last,clock:()=>last+2000});
 assert.equal(r.quality,stale);assert.equal(r.closedSession,undefined);assert.equal(r.closedSessionEvidence,undefined);
});
