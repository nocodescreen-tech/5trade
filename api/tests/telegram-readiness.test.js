'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const mount=require('../routes/alerts');

async function inspect({strategies,profiles,mode='enabled',ciblesPublication=()=>1,diagnosticPlanification}){
  const get=new Map();
  const app={get:(path,...handlers)=>get.set(path,handlers.at(-1)),put(){},post(){},delete(){},patch(){}};
  mount(app,{requireAuth(){},Alerts:{ciblesPublication,diagnosticPlanification,diagnostic:()=>({pret:mode==='enabled',deliveryMode:mode,
    strategies,manques:mode==='enabled'?[]:['mode observation : envois externes bloqués']})},profilsSurveillance:profiles});
  let result;
  const res={set:(key,value)=>{assert.equal(key,'Cache-Control');assert.equal(value,'no-store');return res;},json:x=>{result=x;}};
  await get.get('/api/alerts/diagnostic')({},res);
  return result;
}
test('no selected strategy means all validated only, and none yields not ready',async()=>{
  const x=await inspect({strategies:0,profiles:async()=>[]});
  assert.equal(x.pret,false);
  assert.equal(x.strategiesPubliables,0);
  assert.match(x.manques[0],/aucune version de stratégie validée/);
});
test('only complete, publication-validated versions count',async()=>{
  const regles=['R2'];
  const x=await inspect({strategies:4,profiles:async()=>[
    {regles,versionEtat:'validee',validationPublication:{publication:true}},
    {regles,validationPublication:{publication:true},actif:false},
    {regles,validationPublication:{publication:false}},
    {regles,validationPublication:{publication:true},partiel:true}
  ]});
  assert.equal(x.pret,true);
  assert.equal(x.strategiesPubliables,1);
  const missing=await inspect({strategies:1,profiles:async()=>[{regles,validationPublication:{publication:false}}]});
  assert.equal(missing.pret,false);
});
test('rollout veto and registry failure remain blockers',async()=>{
  const x=await inspect({strategies:1,mode:'observation',profiles:async()=>{throw Error('DB unavailable');}});
  assert.equal(x.pret,false);
  assert.deepEqual(x.manques,['mode observation : envois externes bloqués','registre des stratégies non vérifiable']);
});

test('validated strategy without a compatible active market cannot be ready', async()=>{
  const profile={regles:['R2'],versionEtat:'validee',validationPublication:{publication:true}};
  const x=await inspect({strategies:1,profiles:async()=>[profile],
    ciblesPublication:profils=>{assert.deepEqual(profils,[profile]);return 0;}});
  assert.equal(x.strategiesPubliables,1);
  assert.equal(x.ciblesPlanifiees,0);
  assert.equal(x.pret,false);
  assert.match(x.manques[0],/aucun marché actif compatible/);
});
test('planner unavailable is distinct from zero planned targets', async()=>{
  const x=await inspect({strategies:1,
    profiles:async()=>[{regles:['R2'],versionEtat:'validee',validationPublication:{publication:true}}],
    ciblesPublication:()=>{throw Error('internal detail');}});
  assert.equal(x.ciblesPlanifiees,null);
  assert.equal(x.pret,false);
  assert.deepEqual(x.manques,['cibles de surveillance non vérifiables']);
});

test('readiness uses exactly one planning snapshot including when no fiche qualifies',async()=>{
 const profile={regles:['R2'],versionEtat:'validee',validationPublication:{publication:true}};
 for(const profils of [[profile],[]]){
  let calls=0;
  const plan={ciblesPlanifiees:profils.length,marches:[{symbol:'frxXAUUSD',provider:'deriv',cibles:profils.length,raison:profils.length?null:'aucune_version_publiable'}]};
  const x=await inspect({strategies:3,profiles:async()=>profils,ciblesPublication:()=>{throw Error('legacy planner must not run');},
    diagnosticPlanification:p=>{calls++;assert.deepEqual(p,profils);return plan;}});
  assert.equal(calls,1);
  assert.equal(x.ciblesPlanifiees,plan.ciblesPlanifiees);
  assert.deepEqual(x.planification,plan);
  assert.equal(x.pret,profils.length>0);
 }
});
test('inconsistent or unavailable detailed plans cannot report readiness',async()=>{
 const profile={regles:['R2'],versionEtat:'validee',validationPublication:{publication:true}};
 for(const planner of [()=>{throw Error('unavailable');},()=>({ciblesPlanifiees:1,marches:null}),()=>({ciblesPlanifiees:-1,marches:[]})]){
  const x=await inspect({strategies:1,profiles:async()=>[profile],diagnosticPlanification:planner});
  assert.equal(x.pret,false);assert.equal(x.ciblesPlanifiees,null);assert.equal(x.planification,null);
  assert.ok(x.manques.includes('cibles de surveillance non vérifiables'));
 }
});
