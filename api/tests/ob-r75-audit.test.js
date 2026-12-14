'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {replay}=require('../tools/audit-ob5-r75.cjs');
const {UT}=require('../engine/ob-five-research');
const base=Date.UTC(2026,11,7);
const data=Object.fromEntries(Object.entries(UT).map(([tf,s])=>[tf,Array.from({length:320},(_,i)=>({t:base+i*s,closed:true}))]));
test('the replay never passes a future close and uses the same 300-bar cap as Radar',()=>{
 const t=base+300*UT.M5;
 const result=replay(data,t,t+UT.M5,(s,{at})=>{
  for(const [k,dt] of Object.entries(UT)){
   assert(s[k].length<=300);
   assert(s[k].every(c=>c.t+dt<=at));
  }
  assert.equal(s.M5.at(-1).t,t);
  return {statut:'configuration_recherche_confirmee',etape:'M5'};
 });
 assert.equal(result.evaluees,1);
 assert.equal(result.confirmations,1);
});
test('research truncates history at a gap rather than inserting a fake candle',()=>{
 const t=base+300*UT.M5, missing=t-UT.M5;
 const result=replay({...data,M5:data.M5.filter(b=>b.t!==missing)},t,t+UT.M5,(s)=>{
  assert.equal(s.M5.length,1);
  return {etape:'donnees',raison:'Historique incomplet'};
 });
 assert.equal(result.evaluees,0);
 assert.equal(result.nonEvaluees,1);
});
