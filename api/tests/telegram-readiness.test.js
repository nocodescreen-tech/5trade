'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const mount=require('../routes/alerts');

async function inspect({strategies,profiles,mode='enabled'}){
  const get=new Map();
  const app={get:(path,...handlers)=>get.set(path,handlers.at(-1)),put(){},post(){},delete(){},patch(){}};
  mount(app,{requireAuth(){},Alerts:{diagnostic:()=>({pret:mode==='enabled',deliveryMode:mode,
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
