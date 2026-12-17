'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Scan = require('../delivery/scan');
const modes = Scan.MODES_SCAN;
const makeCandles = () => Array.from({length:40},(_,i)=>({t:Date.now()-(40-i)*900000,o:100,h:101,l:99,c:100.5,v:10,closed:true}));
test('explicit empty selection clears previous scan results and makes no network requests',async()=>{
  const market={listSymbols:()=>[{symbol:'frxXAUUSD',provider:'deriv'}],getCandles:async()=>{throw Error('must not fetch');}};
  const r=await Scan.scanComplet({market,signals:{},mode:modes.SURVEILLANCE,symbolesAutorises:[]});
  assert.equal(r.marches,0);
  assert.deepEqual(r.resultats,[]);
  assert.equal(Scan.dernierScan().dernier.marches,0);
});
test('provider selection is exact and offline data cannot produce a candidate',async()=>{
  const calls=[];
  const market={listSymbols:()=>[{symbol:'XAUUSD',provider:'deriv'},{symbol:'XAUUSD',provider:'yahoo'}],getCandles:async(s,tf,n,p)=>{calls.push(p);return {offline:true,candles:makeCandles()};}};
  const r=await Scan.scanComplet({market,signals:{decider:()=>{throw Error('must not evaluate offline data');}},mode:modes.SURVEILLANCE,symbolesAutorises:[{symbol:'XAUUSD',provider:'yahoo'}]});
  assert.deepEqual(calls,['yahoo']);
  assert.equal(r.signaux,0);
  assert.match(r.erreurs[0],/hors ligne/);
});
test('selected profile is passed intact to DecisionEngine, without generic fallback',async()=>{
  const profil={id:'test',regles:['R1'],obligatoires:['R1'],marches:['forex'],timeframes:['15m']};
  const market={listSymbols:()=>[{symbol:'EURUSD',provider:'forex'}],getCandles:async()=>({provider:'forex',candles:makeCandles()})};
  let seen;
  const r=await Scan.scanComplet({market,signals:{decider:(c,m,o)=>{seen=o;return {decision:'NO_TRADE',raison:'fixture'};}},mode:modes.SURVEILLANCE,symbolesAutorises:['EURUSD'],strategies:[profil]});
  assert.deepEqual(seen?.profils,[profil]);
  assert.equal(seen.strategieStricte,true);
  assert.equal(r.signaux,0);
});

test('scanner does not run strategies outside their declared timeframe or regime',async()=>{
 const market={TF_MS:{'15m':900000},listSymbols:()=>[{symbol:'EURUSD',provider:'forex'}],getCandles:async()=>({provider:'forex',candles:makeCandles()})};
 for(const profil of [{id:'tf',regles:['R1'],marches:['forex'],timeframes:['1h']},{id:'regime',regles:['R1'],marches:['forex'],regimes:['impossible']}]){
  let called=false;const r=await Scan.scanComplet({market,signals:{decider:()=>{called=true;return {decision:'NO_TRADE'};}},mode:modes.SURVEILLANCE,symbolesAutorises:['EURUSD'],strategies:[profil],tfsPour:()=>['15m']});
  assert.equal(called,false);assert.equal(r.signaux,0);assert.ok(r.erreurs.some(x=>/unité hors exécution déclarée|régime incompatible/.test(x)));
 }
});

test('automatic scan combines execution frames and user configured frames',()=>{
 const p={id:'role',regles:['R1'],marches:['forex'],timeframesDeclares:{context:['4h'],setup:['1h'],execution:['5m'],refinement:['1m']}};
 const base={symbole:'EURUSD',provider:'forex',tf:'15m',profils:[p],TF_MS:{'5m':300000,'15m':900000,'1m':60000}};
 assert.deepEqual(Scan.unitesScan(base),['5m']);
 assert.deepEqual(Scan.unitesScan({...base,tfsPour:(s,p)=>s==='EURUSD'&&p==='forex'?['15m']:[]}),['15m','5m']);
 assert.deepEqual(Scan.unitesScan({...base,symbole:'BTCUSDT',provider:'binance'}),[]);
});

test('Radar accepts a current H4 feed even without a forming candle and still rejects stale feeds',async()=>{
 const step=4*3600000;
 const currentOpen=Math.floor(Date.now()/step)*step;
 const closes=Array.from({length:40},(_,i)=>({
  t:currentOpen-(40-i)*step,o:100,h:103,l:97,c:100+Math.sin(i*i),v:0,closed:true
 }));
 const symbol='R_75';
 let candles=closes;
 const market={
  TF_MS:{'4h':step},listSymbols:()=>[{symbol,provider:'deriv'}],
  getCandles:async()=>({provider:'deriv',candles})
 };
 const run=()=>Scan.scanComplet({market,signals:{decider:()=>({decision:'NO_TRADE'})},
  mode:modes.SURVEILLANCE,tf:'4h',symbolesAutorises:[{symbol,provider:'deriv'}],calendar:async()=>{throw Error('macro not used');}});
 for (const withOpen of [false,true]) {
  candles=withOpen?[...closes,{...closes.at(-1),t:currentOpen,closed:false}]:closes;
  const r=await run();
  assert.ok(!r.erreurs.some(x=>/données non fiables|Qualité des cotations/.test(x)),r.erreurs.join('; '));
  assert.equal(r.signaux,0);
 }
 candles=closes.slice(0,-2);
 const stale=await run();
 assert.ok(stale.erreurs.some(x=>x.includes('depuis la clôture') && x.includes('limite 240 min')));
 assert.equal(stale.signaux,0);
});

test('Radar distinguishes available candles from actual strategy evaluations', async () => {
 const symbol='EURUSD', provider='forex';
 const market={listSymbols:()=>[{symbol,provider}],getCandles:async()=>({provider,candles:makeCandles()})};
 let calls=0;
 const scan=strategies=>Scan.scanComplet({market,signals:{decider:()=>{calls++;return {decision:'NO_TRADE',raison:'fixture'};}},
  mode:modes.SURVEILLANCE,symbolesAutorises:[{symbol,provider}],strategies,tfsPour:()=>['15m']});
 const blocked=await scan([{id:'broken',executable:false,regles:['R1']}]);
 assert.deepEqual(blocked.couverture['15m'],{demandes:1,cotationsValides:1,evaluations:0});
 assert.equal(blocked.profilsDemandes,1);
 assert.equal(blocked.profilsAdmissibles,0);
 assert.equal(calls,0);
 const checked=await scan([{id:'working',regles:['R1'],marches:['forex'],timeframes:['15m']}]);
 assert.deepEqual(checked.couverture['15m'],{demandes:1,cotationsValides:1,evaluations:1});
 assert.equal(checked.profilsAdmissibles,1);
 assert.equal(calls,1);
 assert.equal(checked.signaux,0);
});

test('periodic scan includes more than eight executable profiles and reports incomplete contracts',async()=>{
 const market={listSymbols:()=>[{symbol:'EURUSD',provider:'forex'}],getCandles:async()=>({provider:'forex',candles:makeCandles()})};
 const profiles=Array.from({length:10},(_,i)=>({id:'s'+i,regles:['R1'],marches:['forex'],timeframes:['15m'],monitoringEnabled:true}));
 const seen=[];
 const r=await Scan.scanComplet({market,signals:{decider:(_c,_m,o)=>{seen.push(o.profils[0].id);return {decision:'NO_TRADE',raison:'fixture'};}},mode:modes.SURVEILLANCE,symbolesAutorises:['EURUSD'],strategies:[...profiles,{id:'draft',executable:false,monitoringEnabled:true,manquants:['règle absente']},{id:'paused',actif:false,monitoringEnabled:false}]});
 assert.deepEqual(seen,profiles.map(p=>p.id));
 assert.equal(r.profilsDemandes,11);
 assert.equal(r.diagnosticsStrategies.find(p=>p.id==='draft').etat,'diagnostic_contrat');
 assert.equal(r.diagnosticsStrategies.find(p=>p.id==='draft').publicationAutorisee,false);
 assert.equal(r.signaux,0);
});
test('exact XAUUSD and synthetic provider scopes select their declared execution frames',()=>{
 const base={tf:'15m',TF_MS:{'5m':300000,'1h':3600000},profils:[{marches:['symbol:xauusd'],timeframes:['5m']},{marches:['synthetique:deriv'],timeframes:['1h']}]};
 assert.deepEqual(Scan.unitesScan({...base,symbole:'frxXAUUSD',provider:'deriv'}),['5m']);
 assert.deepEqual(Scan.unitesScan({...base,symbole:'R_75',provider:'deriv'}),['1h']);
});

test('a manual scan cannot impersonate or overwrite a finished scheduler cycle',async()=>{
 const fixture={market:{listSymbols:()=>[]},signals:{},symbolesAutorises:[]};
 await Scan.scanComplet({...fixture,mode:modes.TRADING_AUTORISE,tf:'1h'});
 assert.equal(Scan.dernierScan({automatique:true}).dernier,null);
 Scan.start({...fixture,mode:modes.SURVEILLANCE,tf:'15m',intervalleMin:3});
 try{
  await new Promise(resolve=>setImmediate(resolve));
  const before=Scan.dernierScan({automatique:true});
  assert.equal(before.source,'planificateur');
  assert.equal(before.actif,true);
  assert.equal(before.intervalleMin,3);
  assert.equal(before.dernier.mode,modes.SURVEILLANCE);
  assert.equal(before.dernier.tf,'15m');
  await Scan.scanComplet({...fixture,mode:modes.TRADING_AUTORISE,tf:'5m'});
  assert.equal(Scan.dernierScan().dernier.tf,'5m');
  assert.deepEqual(Scan.dernierScan({automatique:true}),before);
 }finally{Scan.stop();}
 assert.equal(Scan.dernierScan({automatique:true}).actif,false);
});

test('scheduler records its own failure instead of promoting a manual result',async()=>{
 Scan.start({market:{listSymbols:()=>{throw Error('fixture: scanner failed');}},signals:{},mode:modes.SURVEILLANCE});
 try{
  await new Promise(resolve=>setImmediate(resolve));
  const out=Scan.dernierScan({automatique:true});
  assert.equal(out.dernier,null);
  assert.equal(out.enCours,false);
  assert.deepEqual(out.erreurs,['fixture: scanner failed']);
 }finally{Scan.stop();}
});

test('explicit empty, disabled or unavailable strategy selections never invoke a generic decision',async()=>{
 const symbol='EURUSD',provider='forex';
 const market={TF_MS:{'15m':900000},listSymbols:()=>[{symbol,provider}],getCandles:async()=>({provider,candles:makeCandles()})};
 for(const mode of [modes.SURVEILLANCE,modes.TRADING_AUTORISE,modes.EXPLORATION]){
  for(const strategies of [[],[{id:'disabled',actif:false,monitoringEnabled:false,regles:['R1']}],async()=>[],async()=>null,async()=>({invalid:true})]){
   let called=0;
   const result=await Scan.scanComplet({market,signals:{decider:()=>{called++;return {decision:'NO_TRADE'};},detect:()=>{called++;return null;}},mode,strategies,tf:'15m',symbolesAutorises:[{symbol,provider}],tfsPour:()=>['15m']});
   assert.equal(called,0);
   assert.equal(result.signaux,0);
   assert.deepEqual(result.resultats,[]);
   assert.match(result.erreurs.join(' '),/aucune évaluation générique/);
  }
 }
});
test('omitted strategy selection still permits an explicitly generic market diagnostic',async()=>{
 const symbol='EURUSD',provider='forex';
 const market={listSymbols:()=>[{symbol,provider}],getCandles:async()=>({provider,candles:makeCandles()})};
 let called=0;
 const result=await Scan.scanComplet({market,signals:{decider:()=>{called++;return {decision:'NO_TRADE',raison:'diagnostic'};}},mode:modes.EXPLORATION,tf:'15m'});
 assert.equal(called,1);
 assert.equal(result.signaux,0);
});
