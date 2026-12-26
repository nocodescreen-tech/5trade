'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const B=require('../data-engine/session-boundary-diagnostic'),UI=require('../../frontend/src/pages/session-boundary-panel');
const t=1798149600000,scope={provider:'deriv',symbol:'frxEURUSD',tf:'1m',from:'2026-12-23',to:'2026-12-26'};
const day={date:'2026-12-24',etat:'archive',sha256:'a'.repeat(64),windows:[{from:Date.UTC(2026,11,24),to:t}]};
const c=B.describe({...scope,step:60000,day,candle:{t,o:1.07034,h:1.07034,l:1.07034,c:1.07034,v:0,provider:'deriv',closed:true}});
const result={...scope,perDay:[{...day,presentsHorsSeanceDetails:[c]}]};
const q=B.requestFor(c);
const observed=B.checkTicks(c,{msg_type:'history',req_id:q.req_id,echo_req:q,history:{times:[q.start],prices:[1.07034]}},t+86400000);
const response={success:true,mode:'observation_impression_borne',candidate:c,proof:observed,coverage:{couvertureVerifiee:false,anomalieConservee:true},conventionAttested:false,qualification:false,publication:false,ordres:false};
test('builds exact one-day read-only boundary scope only for valid archived candidate',()=>{
 assert.deepEqual(UI.candidates(result),[c]);
 assert.deepEqual(Object.fromEntries(UI.queryFor(c,result)),{provider:'deriv',symbol:'frxEURUSD',tf:'1m',from:'2026-12-24',to:'2026-12-25',boundaryT:String(t)});
 assert.deepEqual(UI.candidates({...result,perDay:[{...day,etat:'perime',presentsHorsSeanceDetails:[c]}]}),[]);
 assert.throws(()=>UI.queryFor({...c,tickReviewEligible:false},result));
 assert.throws(()=>UI.queryFor({...c,candleSha256:'bad'},result));
 assert.throws(()=>UI.queryFor(c,{...result,symbol:'frxXAUUSD'}));
});
test('only exact observed proof may be rendered, never a coverage exemption',async()=>{
 const calls=[];const api=async(...args)=>{calls.push(args);return {ok:true,json:async()=>response};};
 assert.deepEqual(await UI.read(api,c,result),observed);
 assert.match(calls[0][0],/boundary-evidence\?/);assert.equal(calls[0][1].method,undefined);
 for(const patch of [{qualification:true},{conventionAttested:true},{coverage:{couvertureVerifiee:true,anomalieConservee:true}},{proof:{...observed,returnedAfterBoundaryCount:1}},{proof:{...observed,candleSha256:'f'.repeat(64)}},{proof:{...observed,scope:{...observed.scope,symbol:'frxXAUUSD'}}}])
  await assert.rejects(UI.read(async()=>({ok:true,json:async()=>({...response,...patch})}),c,result));
 const denied={...observed,status:'NON_PROUVE',reason:'Délai fournisseur'};
 const p=await UI.read(async()=>({ok:true,json:async()=>({...response,proof:denied})}),c,result);
 assert.equal(p.status,'NON_PROUVE');
 await assert.rejects(UI.read(async()=>({ok:false,json:async()=>({success:false,error:'Quota atteint'})}),c,result),/Quota/);
});
