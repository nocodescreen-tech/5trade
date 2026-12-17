'use strict';
// Isolated opt-in rehearsal. Never point at a production or existing database.
// Usage: QUAL_FIXTURE_DATABASE_URL=postgres://...@127.0.0.1:.../empty node api/tools/check-qualification-fixture.cjs
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const url=new URL(process.env.QUAL_FIXTURE_DATABASE_URL||'');
assert.equal(url.protocol,'postgres:');
assert.equal(url.hostname,'127.0.0.1');
assert.ok(url.port);
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'5trade-qualification-fixture-'));
Object.assign(process.env, {DATABASE_URL:url.href, DATA_DIR:path.join(tmp,'data'), KNOWLEDGE_BASE_DIR:path.join(tmp,'knowledge'),
 UPLOADS_DIR:path.join(tmp,'uploads')});
const DB=require('../core/db'), Registry=require('../strategy-engine/registry');
const O=require('../strategy-engine/operational-qualification');
const Archive=require('../data-engine/provider-candles'), Proofs=require('../data-engine/operational-qualifications');
const Signals=require('../engine/signals'), Market=require('../sources/market'), Quality=require('../data-engine/quality');
const MTF=require('../strategy-engine/mtf-history'), Surveillance=require('../strategy-engine/surveillance');
const Scan=require('../delivery/scan'), Risk=require('../risk/risque');
const {runIsolated}=require('../engine/walk-forward-worker');
const fixture=require('../tests/fixtures/qualification-positive');
const scope=fixture.scope,fees=fixture.fees,risk=Risk.configuration();
const now=Math.floor(Date.now()/300_000)*300_000, candles=fixture.bars(2403, now), active=[scope];
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const status=()=>Scan.dernierScan().dernier?.diagnosticsStrategies?.find(row=>row.id===scope.id);
async function until(accept){
 for(let i=0;i<60;i++){if(accept())return;await delay(100);}
 assert.fail('Etat attendu non observé sur le véritable timer Scan.start');
}

(async()=>{
 const guard=require('postgres')(url.href,{max:1});
 try {
  const [tables]=await guard`select count(*)::int as n from pg_tables where schemaname not in ('pg_catalog','information_schema')`;
  assert.equal(tables.n,0,'Une base totalement vide et dédiée à la recette est requise');
 } finally {await guard.end();}
 await DB.init();
 assert.equal(DB.isPg(),true);
 const sql=DB.client();
 await sql.unsafe(fs.readFileSync(path.resolve(__dirname,'../db/schema-phase2.sql'),'utf8'));
 await DB.saveStrategyRecord(fixture.doc);
 const archive=Archive.repository(sql);await archive.init();
 const proofs=Proofs.repository(sql);await proofs.init();
 const uploaded=await archive.write(scope.symbol,scope.tf,scope.provider,candles,now);
 assert.equal(uploaded.ecrites,candles.length);
 const readProfiles=async()=>O.withEvidence(await Surveillance.lire({docs:await DB.listStrategies(),registry:Registry,
  profileFor:Signals.profilDepuisStrategie}),await Proofs.repository(DB.client()).listLatest(),fees,risk,active,Market,now);
 const feed={TF_MS:Market.TF_MS,listSymbols:()=>active,getCandles:async(symbol,tf,n,provider)=>{
  assert.deepEqual([symbol,tf,provider],[scope.symbol,scope.tf,scope.provider]);
  return {provider,source:'rest',candles:candles.slice(-n)};
 }};
 Scan.start({market:feed,signals:Signals,decisionEngine:require('../engine/DecisionEngine'),mode:Scan.MODES_SCAN.SURVEILLANCE,
  strategies:readProfiles,symbolesAutorises:active,tf:scope.tf,intervalleMin:.02,clock:()=>now,
  confluencesLive:args=>require('../strategy-engine/orchestrateur-tf').confluencesLive({...args,market:feed,signals:Signals,quality:Quality})});
 await until(()=>Boolean(status()));
 assert.equal(Scan.dernierScan().actif,true);
 assert.deepEqual(status().qualificationParMarche,[]);
 const workerInputs=[];
 const service=O.create({loadDocs:DB.listStrategies,registry:Registry,profileFor:Signals.profilDepuisStrategie,market:Market,
  activeMarkets:async()=>active,archiveFor:async()=>archive,quality:Quality,signals:Signals,prepare:MTF.prepare,
  run:(args,opts)=>{workerInputs.push(args.fees.parSymbole[scope.symbol]);return runIsolated(args,opts);},
  feesFor:()=>fees,riskFor:()=>risk,repository:async()=>proofs,clock:()=>now});
 const proof=await service.evaluate(scope);
 assert.equal(workerInputs.length,2);
 assert.deepEqual(workerInputs[0],fees.parSymbole[scope.symbol]);
 assert.equal(workerInputs[1].spread,1.5*workerInputs[0].spread);
 assert.equal(workerInputs[1].glissement,1.5*workerInputs[0].glissement);
 assert.equal(proof.qualified,true,proof.reasons.join(' · '));
 assert.equal(proof.base.n,40);assert.equal(proof.stress.n,40);
 assert.ok(proof.stress.rTotal<proof.base.rTotal);
 assert.equal(proof.criteria.positiveWindows,4);
 assert.deepEqual(await Proofs.repository(DB.client()).latest(scope),proof);
 assert.equal(proof.publicationAuthorized,false);assert.equal(proof.noRealOrders,true);
 await until(()=>status()?.qualificationParMarche.some(row=>row.proofId===proof.id));
 const scan=Scan.dernierScan(), scanStatus=status();
 assert.equal(scan.actif,true);assert.ok(scan.dernier.couverture[scope.tf].evaluations>0);
 assert.equal(scanStatus.publicationAutorisee,false);
 assert.equal((await Registry.derniere(scope.id)).etat,'brouillon');
 for(const row of scan.dernier.resultats){assert.equal(row.autorisationExecution,false);assert.equal(row.ordersEnabled,false);}
 await DB.saveStrategyRecord({...fixture.doc,actif:false,activationManuelle:true});
 await until(()=>!status());
 console.log(JSON.stringify({fixture:true,source:'Bougies fabriquées, pas de données de marché',postgresReread:true,
  manualDisableRespected:true,workerInputs,proof,scan:{actif:scan.actif,coverage:scan.dernier.couverture,status:scanStatus,
  signals:scan.dernier.resultats.map(({autorisationExecution,ordersEnabled,surveillanceQualification})=>
   ({autorisationExecution,ordersEnabled,surveillanceQualification}))}},null,2));
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{
 Scan.stop();
 try {await DB.close();} finally {fs.rmSync(tmp,{recursive:true,force:true});}
});
