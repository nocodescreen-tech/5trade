'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Radar=require('../delivery/synthetic-imported-radar');
const Scan=require('../delivery/scan');
const symbol='R_75',provider='deriv',now=Date.UTC(2026,11,14,10,5,5);
const marketId={symbol,provider};
const steps={'5m':300000,'15m':900000,'1h':3600000,'4h':14400000};
const profiles=[
 {id:'fr',titre:'Fractal Trend Strategy - Scalping Intraday',executable:false},
 {id:'ob',titre:'Retournement et continuation sur OB 5 étoiles',executable:false},
];
function fixture(fault){
 const calls=[];
 const market={TF_MS:steps,listSymbols:()=>[marketId],getCandles:async(s,tf,n,p)=>{
  assert.deepEqual([s,n,p],[symbol,300,provider]); calls.push(tf);
  const dt=steps[tf],at=Math.floor(now/dt)*dt;
  return {provider,source:tf===fault?'cache':'rest',candles:Array.from({length:250},(_,i)=>{
   const c=100+Math.sin(i/3)+i*.001;
   return {t:at-(250-i)*dt,o:c,h:c+.4,l:c-.4,c,closed:true};
  })};
 }};
 return {market,calls};
}
test('Radar executes both imported engines on only four shared requests, without an alert or order',async()=>{
 const {market,calls}=fixture();
 const r=await Scan.scanComplet({market,mode:Scan.MODES_SCAN.SURVEILLANCE,radarRecherche:true,clock:()=>now,
   symbolesAutorises:[marketId],strategies:profiles,signals:{decider(){assert.fail('wrong engine');}},observer(){assert.fail('not paper');}});
 assert.deepEqual(calls.sort(),Object.keys(steps).sort());
 assert.equal(r.signaux,0);
 const obs=r.recherche.pilotesSynthetiques;
 assert.deepEqual(obs.map(d=>d.statut),['evalue','evalue']);
 assert.equal(obs[0].versionDiagnostic,'fractal-m5-m15-v1');
 assert.equal(obs[1].versionDiagnostic,'ob5-h4-h1-m15-m5-v1.1.0');
 assert.deepEqual(obs.map(d=>[d.publication,d.ordres]),[[false,false],[false,false]]);
});
test('an unavailable H4 only blocks OB and an inactive market does not trigger a read',async()=>{
 const {market,calls}=fixture('4h');
 const input={market,clock:()=>now,profils:profiles};
 assert.deepEqual(await Radar.lire({...input,symboles:[{symbol,provider:'other'}]}),[]);
 assert.equal(calls.length,0);
 const r=await Radar.lire({...input,symboles:[marketId]});
 assert.deepEqual(r.map(x=>x.statut),['evalue','non_evalue']);
 assert.match(r[1].raison,/4h/);
});

test('Fractal does not claim evaluation when M15 is valid but M5 ATR is zero',async()=>{
 const {market}=fixture();
 const fetch=market.getCandles;
 market.getCandles=async(...args)=>{
  const r=await fetch(...args);
  if(args[1]==='5m')r.candles=r.candles.map(b=>({...b,o:100,c:100,h:100,l:100}));
  return r;
 };
 const cycle=await Scan.scanComplet({market,mode:Scan.MODES_SCAN.SURVEILLANCE,radarRecherche:true,clock:()=>now,
  symbolesAutorises:[marketId],strategies:[profiles[0]],signals:{decider(){assert.fail('wrong engine');}}});
 const f=cycle.recherche.pilotesSynthetiques[0];
 assert.equal(f.statut,'non_evalue');
 assert.equal(f.versionDiagnostic,'fractal-m5-m15-v1');
 assert.match(f.raison,/EMA\/ATR insuffisant/);
 assert.equal(f.publication,false);
 assert.equal(f.ordres,false);
 assert.equal(cycle.signaux,0);
});
