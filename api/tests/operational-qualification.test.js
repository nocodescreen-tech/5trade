'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const O=require('../strategy-engine/operational-qualification');
const Registry=require('../strategy-engine/registry');
const Signals=require('../engine/signals');
const Quality=require('../data-engine/quality');
const {registerQualificationV4Routes}=require('../routes/qualification-v4');
const {EventEmitter}=require('node:events');
const scope={id:'fixture',symbol:'R_75',provider:'deriv',tf:'5m'};
const market={TF_MS:{'5m':300_000,'1h':3_600_000}};
const now=Date.UTC(2026,11,17,12);
const doc={id:scope.id,title:'Fiche de test',content:'Contrat versionné de test',type:'strategy',actif:true,marches:['symbol:r_75:deriv'],
 moteur:{regles:['R2'],obligatoires:['R2'],seuilRegles:1,seuilForce:.4,timeframes:{context:['1h'],execution:['5m']}}};
const fees={parSymbole:{R_75:{spread:.8,commissionPct:0,glissement:.02}}},risk={capital:10000,risquePct:1};
const m={n:42,rTotal:15,profitFactor:1.7,maxDrawdownR:4};
const quote={ok:true,qualificationRecherche:{statut:'criteres_atteints'},outOfSample:m,
 bootstrap:{ok:true,returnPct:{p05:2}},folds:[1,2,3].map(n=>({selected:{id:scope.id},trainingIntegrity:true,validationIntegrity:true,validation:{n:14,rTotal:5},testFrom:n*100,testTo:n*100+10}))};

function fixture(options={}){
 let current=doc,record=null;
 const writes=[],evaluations=[];
 const registry={...Registry,derniere:async()=>record,enregistrer:async(fiche,{etat})=>{
  record={fiche,version:fiche.version,etat,hash:Registry.empreinte(fiche)};
  return {ok:true};
 }};
 const bars=Array.from({length:2400},(_,i)=>({t:now-(2400-i)*300_000,o:100+i/100,h:100.4+i/100,l:99.9+i/100,c:100.1+i/100,closed:true,provider:'deriv'}));
 const s=O.create({loadDocs:async()=>[current],registry,profileFor:Signals.profilDepuisStrategie,market,
  activeMarkets:async()=>[scope],archiveFor:async()=>({read:async(s,tf,p)=>{
   assert.deepEqual([s,tf,p],[scope.symbol,scope.tf,scope.provider]);return bars;
  }}),quality:Quality,signals:Signals,prepare:async()=>({series:{},dataMtf:options.noMtf?[]:[{timeframe:'1h',count:250}]}),
  run:async args=>{
    evaluations.push(args);const p=args.profiles[0];
    if(options.afterRun)current=options.afterRun(current);
    return {...quote,candidates:[{id:options.wrongId||p.id,version:p.version,sha256:O.digest(p)}],
      ...(options.stressFails&&evaluations.length===2?{outOfSample:{...m,rTotal:-3}}:{})};
  },feesFor:()=>fees,riskFor:()=>risk,repository:async()=>({save:async(id,proof)=>{writes.push({id,proof});return true;}}),clock:()=>now});
 return {s,writes,evaluations,edit:fn=>{current=fn(current);}};
}
test('exact imported strategy runs baseline and stressed profiles; verified proof enables scanner observation status only',async()=>{
 const {s,writes,evaluations}=fixture();
 const p=await s.evaluate(scope);
 assert.equal(p.qualified,true);assert.equal(p.publicationAuthorized,false);assert.equal(p.noRealOrders,true);
 assert.equal(evaluations.length,2);assert.equal(evaluations[1].fees.parSymbole.R_75.spread,1.5*fees.parSymbole.R_75.spread);
 assert.deepEqual(evaluations[0].profiles,evaluations[1].profiles);
 assert.equal(writes[0].id,O.digest(writes[0].proof));assert.equal(p.history.sha256,O.digest(evaluations[0].candles));
 const profile={id:scope.id,executable:true,monitoringEnabled:true,version:p.version,ficheHash:p.contractHash};
 const rows=[{proof_id:p.id,evidence:p}];
 assert.equal(O.evidenceScopes(rows,profile,fees,risk,now)[0].proofId,p.id);
 assert.deepEqual(O.evidenceScopes(rows,{...profile,monitoringEnabled:false},fees,risk,now),[]);
 assert.deepEqual(O.evidenceScopes(rows,{...profile,ficheHash:'verdict ancien'},fees,risk,now),[]);
 assert.deepEqual(O.evidenceScopes(rows,profile,fees,risk,now+25*3600_000),[]);
});
test('missing MTF, contract mismatch or stress failure never appear qualified',async()=>{
 const missing=fixture({noMtf:true});await assert.rejects(missing.s.evaluate(scope),/MTF/);assert.equal(missing.evaluations.length,0);
 const mismatch=fixture({wrongId:'modele-integre'});await assert.rejects(mismatch.s.evaluate(scope),/version sélectionnée/);assert.equal(mismatch.writes.length,0);
 const changed=fixture({afterRun:d=>({...d,moteur:{...d.moteur,seuilForce:.6}})});
 await assert.rejects(changed.s.evaluate(scope),/contrat actuel/);assert.equal(changed.writes.length,0);
 const failed=fixture({stressFails:true});
 assert.equal((await failed.s.evaluate(scope)).qualified,false);
 assert.equal(failed.writes[0].proof.criteria.costStressPassed,false);
});
test('scheduler selects compatible execution units and respects manual disable',()=>{
 assert.deepEqual(O.targets([doc,{...doc,id:'paused',actif:false,activationManuelle:true}],
  [scope,{symbol:'R_100',provider:'deriv'}],market.TF_MS),[scope]);
});
test('HTTP accepts a scope only; contract remains authenticated and read-only for monitoring settings',async()=>{
 const routes={},auth=()=>{},app={get:(p,...a)=>routes[p]=a,post:(p,...a)=>routes[p]=a};
 let calls=0;
 registerQualificationV4Routes(app,{requireAuth:auth,market,service:{evaluate:async s=>{calls++;assert.deepEqual(s,scope);return {qualified:false};}}});
 async function send(body){
  const res=Object.assign(new EventEmitter(),{code:200,status(x){this.code=x;return this;},json(x){this.body=x;}});
  assert.equal(routes['/api/v4/qualify'][0],auth);
  await routes['/api/v4/qualify'][1]({body},res);
  return res;
 }
 const req={strategyId:scope.id,symbol:scope.symbol,provider:scope.provider,tf:scope.tf};
 assert.equal((await send({...req,unexpected:'not part of the scope'})).code,400);
 assert.equal(calls,0);
 assert.equal((await send(req)).body.record.qualified,false);
 assert.equal(calls,1);
});

test('PostgreSQL persists proofs, prefers newest result and rotates durable claims',
 {skip:!process.env.TEST_DATABASE_URL}, async()=>{
 const sql=require('postgres')(process.env.TEST_DATABASE_URL,{max:1});
 const n=require('node:crypto').randomUUID();
 const a={...scope,id:n},b={...scope,id:n+'-2'},keyA=O.digest(a),keyB=O.digest(b);
 const repository=require('../data-engine/operational-qualifications').repository;
 try{
  const first=repository(sql);await first.init();
  assert.ok(await first.save(n+'-old',{scope:a,evaluatedAt:now,qualified:true,publicationAuthorized:false,noRealOrders:true}));
  assert.ok(await first.save(n+'-new',{scope:a,evaluatedAt:now+1,qualified:false,publicationAuthorized:false,noRealOrders:true}));
  const restored=repository(sql);assert.equal((await restored.latest(a)).qualified,false);
  assert.equal(await restored.latest(b),null);
  const queue=[{scope:a,key:keyA},{scope:b,key:keyB}];
  const one=await first.claim(queue,now);
  const two=await restored.claim(queue,now+1);
  assert.deepEqual(new Set([one.id,two.id]),new Set([a.id,b.id]));
  assert.equal(await restored.claim(queue,now+2),null);
 }finally{
  await sql`delete from operational_qualifications_v4 where strategy_id=${a.id}`.catch(()=>{});
  await sql`delete from operational_qualification_attempts_v4 where scope_hash in (${keyA},${keyB})`.catch(()=>{});
  await sql.end();
 }
});
