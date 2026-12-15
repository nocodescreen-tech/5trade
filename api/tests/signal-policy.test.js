'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Policy=require('../engine/signal-policy');
const {niveauConfirmation,niveauExecution}=require('../engine/DecisionEngine');
const {createCanonicalSignal}=require('../engine/signal-lifecycle');
const {repository}=require('../delivery/signal-publications');

function fixture(){
 const winner={id:'strat:test',source:'strategie',sens:'long',executable:true,entree:100,stop:95,objectifs:[110,115]};
 return {decision:{decision:'ACHAT',risque:{ok:true},signal:winner,signauxRetenus:[winner]},
  profile:{id:'test',version:'2.0.0',versionEtat:'validee'},symbol:'EURUSD',provider:'deriv',tf:'5m',at:12345,context:{ok:true},confluence:{aligne:true,direction:'BUY'}};
}
test('publication is informative only, validates levels and is bound to version, provider and close',()=>{
 const r=Policy.publication(fixture());
 assert.equal(r.ok,true);assert.equal(r.rr,2);
 assert.equal(r.ordersEnabled,false);assert.equal(r.levels.target2,115);
 assert.notEqual(r.dedupKey,Policy.publication({...fixture(),at:12346}).dedupKey);
 assert.notEqual(r.dedupKey,Policy.publication({...fixture(),provider:'test-feed'}).dedupKey);
});
test('no alert from synthetic, unvalidated version, contradictory MTF, account refusal or invalid levels',()=>{
 for(const change of [
  {symbol:'R_75'},{profile:{id:'test',version:'2.0.0',versionEtat:'testee'}},{confluence:{aligne:true,direction:'SELL'}},
  {context:{ok:false}},{decision:{...fixture().decision,risque:{ok:false}}}
 ])assert.equal(Policy.publication({...fixture(),...change}).ok,false);
 const o=fixture();o.decision.signal.stop=105;assert.equal(Policy.publication(o).ok,false);
});
test('structure evidence cannot advance at confirmation or execution even with a high score',()=>{
 const s={source:'motif',status:'surveiller',force:.98,diagnosticOnly:true,confirmation:10,sens:'long',
  entree:100,stop:95,objectifs:[110],confluence:{aligne:true}};
 assert.equal(niveauConfirmation([s]).details[0].ok,false);
 assert.equal(niveauExecution([s],{},{}).details[0].ok,false);
});
test('missing bar and version stay unknown instead of zero and invented version',()=>{
 const r=createCanonicalSignal({barTimestamp:null,timestamp:555,strategyVersion:null});
 assert.match(r.dedupKey,/non-versionnee.*:555$/);assert.equal(r.executionPermission,false);
});
test('one durable alert claim and observable uncertainty for a failed acknowledgement',async()=>{
 const keys=new Set(),updates=[];
 const sql=async (sqlParts,...params)=>{
  const text=sqlParts.join('?');
  if(text.includes('insert into')){if(keys.has(params[0]))return [];keys.add(params[0]);return [{}];}
  if(text.includes('update signal_publications')){updates.push(params);return keys.has(params[2])?[{publication_key:params[2],state:params[0]}]:[];}
  return [];
 };
 sql.json=x=>x;
 const store=repository(sql);await store.init();
 assert.equal(await store.claim('same',42,{symbol:'EURUSD',provider:'deriv'}),true);
 assert.equal(await store.claim('same',42,{symbol:'EURUSD',provider:'deriv'}),false);
 assert.equal(await store.finish('same',{telegram:false}),'uncertain');
 assert.equal(updates[0][0],'uncertain');
});
