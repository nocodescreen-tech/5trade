'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const mount=require('../routes/alerts'),Rollout=require('../delivery/rollout-mode');
const {CONFIRMATION}=require('../delivery/test-delivery-ledger');
const testId='ce60d557-c59f-46b8-9c68-5585043162cd';
function fixture(opts={}){
 const routes=new Map(),events=[],mail=[],telegram=[];
 let row,ownerClaim;
 const app=Object.fromEntries(['get','post','put','patch','delete'].map(method=>
  [method,(route,...handlers)=>routes.set(method+route,handlers)]));
 mount(app,{
  requireAuth(req,res,next){if(!req.session)return res.status(401).json({success:false});return next();},
  Alerts:{get:()=>({email:opts.noEmail?null:'owner@example.invalid',telegramChat:'999',telegramToken:'test-token'})},
  DB:{getAccount:async()=>({id:'owner',username:'account',role:opts.role||'owner',email:'fallback@example.invalid'})},
  testDeliveryLedger:{
   async init(){if(opts.failInit)throw Error('db');},
   async claim(owner){if(row)return null;events.push('claim');ownerClaim=owner;row={id:testId,created_at:new Date(),outcomes:{}};return row;},
   async finish(id,owner,outcomes){
    if(opts.failFinish)throw Error('db');
    assert.equal(id,testId);assert.equal(owner,ownerClaim);
    row={...row,outcomes,finished_at:new Date()};events.push('finish');return row;
   },
   async get(id,owner){return id===testId&&owner===ownerClaim?row:null;},
   async latest(owner){return owner===ownerClaim?row:null;}
  },
  async sendMail(payload){events.push('email');mail.push(payload);return {ok:!opts.failEmail};},
  async fetcher(_url,o){
   events.push('telegram');telegram.push(JSON.parse(o.body));
   return {ok:true,status:200,json:async()=>({ok:true,result:{message_id:42}})};
  }
 });
 async function run(method='post',suffix='',req={}){
  let status=200,result;
  const path='/api/alerts/test-chain'+suffix;
  const handlers=routes.get(method+path);
  const res={status(n){status=n;return this;},json(data){result=data;return this;}};
  let i=0;
  const request={session:{username:'account'},body:{confirmation:CONFIRMATION},params:{},...req};
  await handlers[0](request,res,function next(){return handlers[++i](request,res,next);});
  return {status,result};
 }
 return {run,events,mail,telegram};
}

test('owner executes one coordinated [TEST] after durable reserve; both services share one identifier',async t=>{
 t.mock.method(Rollout,'allowed',()=>true);
 const f=fixture();
 const calls=await Promise.all([f.run(),f.run()]);
 assert.deepEqual(calls.map(x=>x.status).sort(),[200,429]);
 const {result}=calls.find(x=>x.status===200);
 assert.equal(result.testId,testId);
 assert.equal(result.state,'completed');
 assert.equal(result.testOnly,true);
 assert.equal(result.signalRecorded,false);
 assert.equal(result.ordersExecuted,false);
 assert.equal(result.receiptConfirmed,false);
 assert.deepEqual(result.channels,{email:{providerAccepted:true},telegram:{providerAccepted:true,providerMessageId:42}});
 assert.deepEqual(f.events,['claim','telegram','email','finish']);
 assert.equal(f.mail[0].singleAttempt,true);
 assert.equal(f.mail[0].to,'owner@example.invalid');
 assert.equal(f.telegram[0].chat_id,'999');
 for(const text of [f.mail[0].subject,f.mail[0].html,f.telegram[0].text]){
  assert.match(text,/\[TEST\]/); assert.ok(text.includes(testId));
 }
 assert.equal(f.telegram[0].reply_markup,undefined);
 assert.deepEqual((await f.run('get','/:id',{params:{id:testId}})).result,result);
 assert.deepEqual((await f.run('get')).result,result);
});

test('owner authorization, rollout and exact confirmation are checked before touching transports',async t=>{
 const mode=t.mock.method(Rollout,'allowed',()=>false);
 const f=fixture();
 assert.equal((await f.run('post','',{session:null})).status,401);
 assert.equal((await f.run('post','',{session:{username:'other'}})).status,403);
 assert.equal((await fixture({role:'viewer'}).run()).status,403);
 assert.equal((await f.run()).status,409);
 mode.mock.mockImplementation(()=>true);
 assert.equal((await f.run('post','',{body:{confirmation:CONFIRMATION,to:'unexpected@example.invalid'}})).status,400);
 assert.equal((await f.run('post','',{body:{}})).status,400);
 const incomplete=fixture({noEmail:true});
 assert.equal((await incomplete.run()).status,409);
 assert.deepEqual(incomplete.events,[]);
 const down=fixture({failInit:true});
 assert.equal((await down.run()).status,503);
 assert.deepEqual(down.events,[]);
 assert.deepEqual(f.events,[]);
});

test('partial acceptance is recorded separately; write failure is uncertain and never auto-replayed',async t=>{
 t.mock.method(Rollout,'allowed',()=>true);
 const partial=fixture({failEmail:true});
 assert.deepEqual((await partial.run()).result.channels,{email:{providerAccepted:false},telegram:{providerAccepted:true,providerMessageId:42}});
 const uncertain=fixture({failFinish:true});
 const first=await uncertain.run();
 assert.equal(first.status,503);
 assert.equal(first.result.state,'uncertain');
 assert.equal(first.result.receiptConfirmed,false);
 assert.equal((await uncertain.run()).status,429);
 assert.deepEqual(uncertain.events,['claim','telegram','email']);
});

test('Recette Alerts shows the exact [TEST] message and requires explicit confirmation before calling POST',async()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
 const ledger=require('../delivery/test-delivery-ledger');
 const source=fs.readFileSync(path.join(__dirname,'../../frontend/src/pages/delivery-recipe-panel.js'),'utf8');
 let cursor=0;const state=[],calls=[];
 const cx={React:{
  createElement:(tag,props,...children)=>({tag,props,children}),
  useState(initial){const i=cursor++;if(!(i in state))state[i]=initial;return [state[i],next=>state[i]=next];},
  useRef(initial){const i=cursor++;if(!(i in state))state[i]={current:initial};return state[i];}
 }};
 vm.runInNewContext(source,cx);
 function render(configured){
  cursor=0;
  const tree=cx.DeliveryRecipePanel({configured,api:async(...args)=>{
   calls.push(args);return {ok:true,json:async()=>({success:true,testId,testOnly:true,signalRecorded:false,
    ordersExecuted:false,state:'completed',channels:{telegram:{providerAccepted:true},email:{providerAccepted:false}}})};
  }});
  function find(n,tag){return !n?.tag?[]:n.tag===tag?[n]:n.children.flatMap(c=>find(c,tag));}
  return {tree,send:find(tree,'button')[0],read:find(tree,'button')[1],check:find(tree,'input')[0]};
 }
 const disabled=render(false);
 assert.equal(disabled.check.props.disabled,true);
 await disabled.send.props.onClick();
 assert.equal(calls.length,0);
 const needsApproval=render(true);
 assert.ok(JSON.stringify(needsApproval.tree).includes(ledger.TITLE));
 assert.ok(JSON.stringify(needsApproval.tree).includes(ledger.TEXT));
 assert.equal(needsApproval.send.props.disabled,true);
 await needsApproval.send.props.onClick();
 assert.equal(calls.length,0);
 needsApproval.check.props.onChange({target:{checked:true}});
 const confirmed=render(true);
 assert.equal(confirmed.send.props.disabled,false);
 await Promise.all([confirmed.send.props.onClick(),confirmed.send.props.onClick()]);
 assert.equal(calls.length,1);
 assert.equal(calls[0][1].method,'POST');
 assert.deepEqual(JSON.parse(calls[0][1].body),{confirmation:ledger.CONFIRMATION});
 const done=render(true);
 assert.match(JSON.stringify(done.tree),/Accepté par le service, réception non confirmée/);
 assert.match(JSON.stringify(done.tree),/Email : Acceptation non confirmée/);
 assert.equal(done.send.props.disabled,true);
 await done.read.props.onClick();
 assert.equal(calls[1][1].method,'GET');
});
