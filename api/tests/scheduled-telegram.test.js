'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create}=require('../delivery/scheduled-telegram');
function fixture(){
 let cfg={telegramToken:'private-token',telegramChat:'123'},sent=[],finished=[],jobs=[],ids=new Set(),clock=1000;
 const repo={init:async()=>{},enqueue:async(id,payload,expires)=>{if(ids.has(id))return false;ids.add(id);jobs.push({id,payload,expires_at:new Date(expires)});return true;},claim:async()=>jobs.shift(),finish:async(job,result)=>finished.push(result),status:async()=>({summary:[],recent:[]})};
 const svc=create({repo,config:()=>cfg,clock:()=>clock,send:async(...args)=>{sent.push(args);return {ok:true,messageId:1};}});
 return {svc,sent,finished,jobs,change:()=>cfg={...cfg,telegramChat:'456'},advance:()=>clock=6000};
}
test('scheduled deliveries deduplicate before sending, without persisting credentials',async()=>{
 const f=fixture();await f.svc.init();assert.equal(await f.svc.enqueue('event','message',5000),true);
 assert.equal(await f.svc.enqueue('event','message',5000),false);
 assert.doesNotMatch(JSON.stringify(f.jobs),/private-token/);
 await f.svc.drain();assert.equal(f.sent.length,1);assert.equal(f.finished[0].ok,true);
});
test('changed recipients and expired jobs fail closed',async()=>{
 for(const change of ['change','advance']){
  const f=fixture();await f.svc.init();await f.svc.enqueue('event','message',5000);f[change]();await f.svc.drain();assert.equal(f.sent.length,0);assert.equal(f.finished[0].kind,'rejected');
 }
 const m=create({config:()=>({})});assert.equal(await m.init(),false);assert.equal(await m.enqueue('a','b',Date.now()+5000),false);
});
