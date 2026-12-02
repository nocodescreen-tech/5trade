'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {validateUsername,validateEmail,passwordIssues,validateObject}=require('../http/validation');
const {create:strategies}=require('../repositories/strategies');
const {create:account}=require('../controllers/account');
const {requestContext}=require('../http/request-context');
const {create:lifecycle}=require('../core/lifecycle');
const spec=require('../http/openapi.json');
function response(){
 const r=new EventEmitter();r.headers={};r.statusCode=200;r.status=n=>{r.statusCode=n;return r;};r.json=body=>{r.body=body;return r;};r.setHeader=(k,v)=>{r.headers[k]=v;};return r;
}
test('central credentials validation rejects invalid and reserved names',()=>{
 for(const u of ['__proto__','constructor','prototype','xx','a b',null])assert.ok(validateUsername(u));
 assert.equal(validateUsername('valid_user'),null);assert.ok(validateEmail('wrong'));assert.equal(validateEmail('owner@example.invalid'),null);
 assert.deepEqual(passwordIssues('SecurePass123'),[]);assert.ok(passwordIssues({}).length);
});
test('body validation rejects arrays and primitive payloads',()=>{
 for(const body of [[],1,'x',true]){const r=response();validateObject({body},r,()=>assert.fail('accepted invalid body'));assert.equal(r.statusCode,400);}
 for(const body of [undefined,{},null]){let passed=false;validateObject({body},response(),()=>passed=true);assert.ok(passed);}
});
test('strategy repository does not mutate database results',async()=>{
 const rows=[{id:'a',createdAt:'2024-01-01'},{id:'b',createdAt:'2025-01-01'}];
 assert.deepEqual((await strategies({listStrategies:async()=>rows}).list()).map(x=>x.id),['b','a']);assert.equal(rows[0].id,'a');
});
test('account controller refuses missing, mismatched and unverified sessions',async()=>{
 const user={username:'owner',email:'owner@example.invalid',handle:'owner',verified:true,passwordHash:'secret'};
 for(const [session,stored] of [[null,user],[{username:'other'},user],[{username:'owner'},{...user,verified:false}]]){
  const r=response();await account({getAccount:async()=>stored},()=>session).me({},r);assert.equal(r.statusCode,401);
 }
 const r=response();await account({getAccount:async()=>user},()=>({username:'owner'})).me({},r);
 assert.deepEqual(r.body,{success:true,user:{username:user.username,email:user.email,handle:user.handle}});
 const e=response();await account({getAccount:async()=>user},()=>null).accountExists({},e);assert.deepEqual(e.body,{exists:true});
});
test('request trace ignores client-supplied ID and emits one record',()=>{
 const req={path:'/api/example',method:'GET',headers:{'x-request-id':'malicious'},route:{path:'/api/example'}},res=response();
 let passed=false;requestContext(req,res,()=>passed=true);assert.ok(passed);assert.match(res.headers['X-Request-ID'],/^[a-f0-9-]{36}$/);assert.equal(req.requestId,res.headers['X-Request-ID']);
 res.writableFinished=true;res.emit('finish');res.emit('close');
});
test('shutdown stops timers and orders producer shutdown before drain',async()=>{
 const events=[];const before={SIGTERM:process.listeners('SIGTERM'),SIGINT:process.listeners('SIGINT')};
 const lc=lifecycle({exit:n=>events.push('exit:'+n),log:()=>{},deadlineMs:1000});
 lc.timeout(()=>events.push('unexpected'),100);lc.interval(()=>events.push('unexpected'),100);
 const server={close:cb=>{events.push('close');cb();},closeIdleConnections:()=>events.push('idle')};
 try{const stop=lc.attach(server,{stop:[()=>events.push('stop')],drain:[()=>events.push('drain')]});await stop('test');await stop('duplicate');
 assert.deepEqual(events,['close','stop','idle','drain','exit:0']);assert.equal(lc.stopping(),true);
 }finally{for(const name of ['SIGTERM','SIGINT'])for(const listener of process.listeners(name))if(!before[name].includes(listener))process.removeListener(name,listener);}
});
test('initial OpenAPI documents public health and cookie-protected account',()=>{
 assert.equal(spec.openapi,'3.0.3');assert.equal(spec.components.securitySchemes.session.name,'s5_session');assert.deepEqual(spec.paths['/api/me'].get.security,[{session:[]}]);assert.deepEqual(spec.paths['/healthz'].get.security,[]);
});
