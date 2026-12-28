'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),vm=require('node:vm');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const source=readFileSync(join(__dirname,'../../frontend/src/pages/quant-lab-page.js'),'utf8');
function scenario(choice,{symbol='frxXAUUSD',provider='deriv',tf='5m',blocage=null}={}){
 let i=0;
 const scope=new URLSearchParams({symbol,provider,tf}).toString();
 const state={6:symbol,7:provider,8:tf,9:'archive',13:true,16:{scope,list:[choice],blocage}};
 const changes={};
 const ctx={URLSearchParams,React:{
  useState(fallback){const n=i++;return [Object.hasOwn(state,n)?state[n]:fallback,v=>{changes[n]=v;}];},
  useEffect(){},useCallback(f){return f;},createElement(type,props,...children){return {type,props,children};}
 }};
 vm.runInNewContext(source,ctx);
 const find=(node,id)=>node&&typeof node==='object'&&(node.props?.id===id?node:node.children?.map(x=>find(x,id)).find(Boolean));
 const select=find(ctx.QuantLabPage({api:()=>assert.fail('Rendering cannot write')}),'wf-strategy');
 assert.ok(select);
 select.props.onChange({target:{value:choice.id}});
 return changes;
}
test('choosing a saved Supply/Demand fiche switches an incompatible scope and clears manual research options',()=>{
 const c=scenario({id:'saved-supply',supplyDemand:true,eligible:false,instrument:'R_75'});
 assert.equal(c[6],'R_75');
 assert.equal(c[7],'deriv');
 assert.equal(c[8],'5m');
 assert.equal(c[9],'archive');
 assert.equal(c[21],'25920');
 assert.equal(c[10],'saved-supply');
 assert.equal(c[13],false);
});
test('compatible specialist selects the MTF archive; unrelated fiches never switch instrument',()=>{
 for(const selection of [{id:'saved-supply',supplyDemand:true,eligible:true,instrument:'R_75'},{id:'ordinary',eligible:false,instrument:'R_75'}]){
  const c=scenario(selection,{symbol:'R_50'});
  assert.equal(c[6],undefined);
  assert.equal(c[9],selection.supplyDemand?'archive':undefined);
  assert.equal(c[21],selection.supplyDemand?'25920':undefined);
  assert.equal(c[10],selection.id);
 }
});
test('specialist outside the attested 90-day universe defaults to the bounded archive only',()=>{
 const c=scenario({id:'saved-supply',supplyDemand:true,eligible:true,instrument:'BOOM500'},{symbol:'BOOM500'});
 assert.equal(c[9],'archive');
 assert.equal(c[21],'10000');
});
test('choosing a compatible ordinary or universal fiche switches only to a declared trigger',()=>{
 for(const universal of [false,true]){
  const c=scenario({id:'saved',eligible:false,universal,suggestedTriggerTf:'1m'},{symbol:'frxEURUSD',tf:'15m'});
  assert.equal(c[8],'1m');assert.equal(c[6],undefined);assert.equal(c[7],undefined);assert.equal(c[10],'saved');
 }
 const c=scenario({id:'unknown',eligible:false,suggestedTriggerTf:'1w'},{tf:'15m'});
 assert.equal(c[8],undefined);
});
