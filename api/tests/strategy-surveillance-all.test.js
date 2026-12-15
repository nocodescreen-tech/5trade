'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../strategy-engine/surveillance');
const profile=(id,tf,etat='validee')=>({id,titre:id,actif:true,executable:true,regles:['R2'],marches:['forex'],versionEtat:etat,
  validationPublication:{publication:etat==='validee'},timeframesDeclares:{execution:[tf],context:['4h']}});
test('qualified versions share market candles but retain each execution timeframe and identity',()=>{
  const a={symbol:'frxEURUSD',provider:'deriv',tf:'5m'};
  const wrong={symbol:'frxGBPUSD',provider:'deriv',tf:'5m'};
  const synthetic={symbol:'R_75',provider:'deriv',tf:'15m'};
  const plan=S.planifier([a,wrong,synthetic],[a,synthetic],[
    profile('ema','15m'),profile('breakout','15m'),profile('slow','1h'),profile('draft','5m','brouillon')
  ],{'5m':1,'15m':1,'1h':1,'4h':1});
  assert.deepEqual(plan.map(x=>[x.symbol,x.tf,x.profils.map(p=>p.id)]),[
    ['frxEURUSD','15m',['ema','breakout']],['frxEURUSD','1h',['slow']]
  ]);
});
test('round-robin rotates all scopes, without polling a market twice per batch',()=>{
  const data=Array.from({length:25},(_,i)=>i);
  const a=S.lotCyclique(data,0,20),b=S.lotCyclique(data,a.suivant,20);
  assert.equal(a.lot.length,20);assert.equal(new Set(b.lot).size,20);
  assert.equal(new Set([...a.lot,...b.lot]).size,25);
});
test('catalogue monitoring includes all strategies by default, ignores legacy selection and respects explicit disable',async()=>{
  const mk=id=>({id,title:id,type:'strategy',actif:false});
  const seen=[];
  const dependencies={docs:[mk('a'),mk('b'),{...mk('read'),type:'concept'},{...mk('disabled'),activationManuelle:true}],
    registry:{dernieres:async ids=>{seen.push(ids);return new Map();}},
    profileFor:d=>({id:d.id,executable:false,regles:[]})};
  const all=await S.lire({...dependencies,config:{strategies:[]}});
  const one=await S.lire({...dependencies,config:{strategies:['b']}});
  assert.deepEqual(seen,[['a','b'],['a','b']]);assert.equal(all.length,2);assert.equal(one.length,2);
  assert.ok(all.every(x=>x.monitoringEnabled===true));
  assert.ok(all.every(x=>!S.publiable(x)));
});

test('the exact Deriv EUR/USD scope never schedules a draft or an alternate feed',()=>{
 const scope='symbol:frxeurusd:deriv';
 const markets=[
  {symbol:'frxEURUSD',provider:'deriv'},{symbol:'EURUSD',provider:'other'},
  {symbol:'frxGBPUSD',provider:'deriv'},{symbol:'frxEURUSD',provider:'other'}
 ];
 const draft={...profile('draft','15m','brouillon'),marches:[scope]};
 const accepted={...profile('qualified-fixture','15m'),marches:[scope]};
 assert.deepEqual(S.planifier(markets,markets,[draft],{'15m':1}),[]);
 assert.deepEqual(S.planifier(markets,markets,[draft,accepted],{'15m':1}),[
  {symbol:'frxEURUSD',provider:'deriv',tf:'15m',profils:[accepted]}
 ]);
});

test('planning diagnoses synthetic, inactive, incompatible and unsupported targets without creating signals',()=>{
 const a={symbol:'frxEURUSD',provider:'deriv'},b={symbol:'frxGBPUSD',provider:'deriv'},s={symbol:'R_75',provider:'deriv'},x={symbol:'frxUSDJPY',provider:'deriv'};
 const p={...profile('exact','15m'),marches:['symbol:frxeurusd:deriv']};
 const plan=S.diagnosticPlan([a,b,s,x,a],[a,b,s],[p],{'15m':1});
 assert.deepEqual(plan.cibles,S.planifier([a,b,s,x,a],[a,b,s],[p],{'15m':1}));
 assert.deepEqual(plan.details.map(d=>[d.symbol,d.cibles,d.raison]),[
 ['frxEURUSD',1,null],['frxGBPUSD',0,'aucune_fiche_compatible'],['R_75',0,'synthetique_recherche_uniquement'],['frxUSDJPY',0,'instrument_inactif']]);
 assert.equal(S.diagnosticPlan([a],[a],[],{'15m':1}).details[0].raison,'aucune_version_publiable');
 assert.equal(S.diagnosticPlan([a],[a],[p],{'1h':1}).details[0].raison,'aucune_unite_execution_supportee');
});
