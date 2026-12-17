'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {preparer,reference,repository}=require('../delivery/signal-publications');

const key='deriv:EURUSD:15m:strategy:1.0.0:BUY:1700000000000';
const evaluationId='42';
function fixture({linked=true,flush=true,stockage=true}={}){
 const rows=new Map(),steps=[];
 const sql=async(parts,...args)=>{
  const q=parts.join('?');
  if(q.includes('insert into signal_publications')){
   const [k,id,signal]=args;
   if(rows.has(k))return [];
   steps.push('claim');rows.set(k,{publication_key:k,evaluation_id:id,signal,state:'sending'});return [{}];
  }
  if(q.includes('update signal_publications')){
   const [state,channels,k]=args,row=rows.get(k);
   if(!row||row.state!=='sending')return [];
   steps.push(state);Object.assign(row,{state,channels});return [{publication_key:k,state}];
  }
  return [];
 };sql.json=x=>x;
 const publications=repository(sql);
 const journal={
  stockage:()=>({synchronise:stockage}),
  enregistrer(plans){
   steps.push('journal');
   assert.equal(plans[0].publicationKey,key);assert.equal(plans[0].evaluationId,evaluationId);
   return {publicationsConfirmees:linked?[{key,evaluationId}]:[]};
  },
  async viderStockage(){steps.push('flush');return flush;}
 };
 return {rows,steps,prepare:()=>preparer({publications,journal,key,evaluationId,snapshot:{symbol:'EURUSD',provider:'deriv'},plan:{sens:'long'},meta:{symbol:'EURUSD'}}),publications};
}

test('only one concurrent delivery is allowed, after durable Journal, sharing a reference with both transports',async()=>{
 const f=fixture();
 const run=async()=>{
  const result=await f.prepare();
  if(!result.ok)return false;
  const email=ref=>{assert.equal(ref,reference(key));f.steps.push('email:'+ref);return true;};
  const telegram=ref=>{assert.equal(ref,reference(key));f.steps.push('telegram:'+ref);return true;};
  await f.publications.finish(key,{email:email(result.reference),telegram:telegram(result.reference)});
  return true;
 };
 assert.deepEqual((await Promise.all([run(),run()])).sort(),[false,true]);
 assert.deepEqual(f.steps,['claim','journal','flush','email:'+reference(key),'telegram:'+reference(key),'sent']);
 assert.deepEqual(f.rows.get(key).channels,{email:true,push:false,telegram:true});
 assert.equal(f.rows.get(key).evaluation_id,evaluationId);
});

test('no durable Journal, no outbound send, and no automatic replay after an ambiguous write',async()=>{
 for(const opts of [{linked:false},{flush:false},{stockage:false}]){
  const f=fixture(opts);
  assert.equal((await f.prepare()).ok,false);
  assert.equal((await f.prepare()).ok,false);
  assert.equal(f.steps.filter(x=>x==='journal').length,opts.stockage===false?0:1);
  if(opts.stockage!==false)assert.deepEqual([f.rows.get(key).state,f.rows.get(key).channels],['blocked',{email:false,push:false,telegram:false}]);
 }
});

test('acceptance by neither service remains uncertain, never retrying the same publication',async()=>{
 const f=fixture();
 assert.equal((await f.prepare()).ok,true);
 assert.equal(await f.publications.finish(key,{email:false,telegram:false}),'uncertain');
 assert.equal((await f.prepare()).ok,false);
 assert.equal(f.rows.get(key).state,'uncertain');
});

test('Journal merge preserves both publication proofs even when a terminal remote outcome wins',()=>{
 const {fusionLigne}=require('../engine/journal-signal-storage');
 const p=[{key:'older',evaluationId:'13'},{key,evaluationId}];
 for(const localOutcome of ['ouvert','stop']){
  const row=fusionLigne({resultat:'objectif',publications:[p[0]]},{resultat:localOutcome,publications:[p[1]]});
  assert.equal(row.resultat,'objectif');
  assert.deepEqual(row.publications,p);
 }
});
