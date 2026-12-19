'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),express=require('express');
const {readNimStream}=require('../chat-crud/provider-stream');
const {register}=require('../routes/chat-conversations');
const wire=(value)=>'data: '+(typeof value==='string'?value:JSON.stringify(value))+'\r\n\r\n';
const frame=(delta,finish_reason=null)=>({choices:[{index:0,delta,finish_reason}]});
function body(wireText){
 const data=Buffer.from(wireText);let pos=0;
 return new ReadableStream({pull(c){if(pos===data.length)c.close();else{c.enqueue(data.subarray(pos,pos+1));pos++;}}});
}
test('provider yields real UTF-8 deltas, ignores reasoning and requires stop plus DONE',async()=>{
 const actual=[];
 const stream=body(wire(frame({reasoning_content:'privé'}))+wire(frame({content:'Été '}))+wire(frame({content:'🍐'}))+wire(frame({},'stop'))+wire('[DONE]'));
 const data=await readNimStream(stream,t=>actual.push(t));
 assert.deepEqual(actual,['Été ','🍐']); assert.equal(data.choices[0].message.content,'Été 🍐');
 for(const tail of ['',wire(frame({},'stop')),wire(frame({},'length'))+wire('[DONE]'),wire('[DONE]')]){
  await assert.rejects(readNimStream(body(wire(frame({content:'début'}))+tail),()=>{}),{code:'AI_CHAT_INCOMPLETE'});
 }
});
test('authenticated SSE emits real delta before commit, then done only after save; failed generation never mutates a fil',async t=>{
 const app=express();app.use(express.json());
 const id='11111111-1111-1111-1111-111111111111';
 let writes=0, release; const waiting=new Promise(r=>{release=r});
 register(app,{requireAuth:(req,_res,next)=>{req.session={username:'fixture'};next();},repo:{
  get:async()=>({revision:0,messages:[]}),replace:async()=>{writes++;}
 },history:{},answer:async(message,ctx)=>{
  ctx.stream.delta('Début'); if(message==='Succès')await waiting;
  else return {erreurIA:'fixture',texte:'début'};
  ctx.stream.delta(' terminé.');return {texte:'Début terminé.'};
 }});
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 t.after(()=>{server.closeAllConnections();server.close();});
 const post=message=>fetch('http://127.0.0.1:'+server.address().port+'/api/chat/conversations/'+id+'/messages',{
   method:'POST',headers:{'content-type':'application/json','accept':'text/event-stream'},body:JSON.stringify({message,revision:0})
 });
 const resp=await post('Succès');assert.match(resp.headers.get('content-type'),/text\/event-stream/);
 const r=resp.body.getReader(),d=new TextDecoder();let output='';
 while(!output.includes('event: delta')){const x=await r.read();assert.equal(x.done,false);output+=d.decode(x.value,{stream:true});}
 assert.equal(writes,0);assert.doesNotMatch(output,/event: done/);release();
 for(;;){const x=await r.read();if(x.done)break;output+=d.decode(x.value,{stream:true});}
 assert.equal(writes,1);assert.match(output,/event: done\ndata: {"success":true,"texte":"Début terminé\.","revision":1}/);
 const failure=await (await post('Échec')).text();assert.match(failure,/event: error/);
 assert.doesNotMatch(failure,/event: done/);assert.equal(writes,1);
});
test('a disconnected streaming client cancels generation before any write',async t=>{
 const app=express();app.use(express.json());let cancelled,writes=0;
 const cancelledP=new Promise(r=>{cancelled=r;});
 register(app,{requireAuth:(req,_res,next)=>{req.session={username:'fixture'};next();},repo:{
  get:async()=>({revision:0,messages:[]}),replace:async()=>{writes++;}
 },history:{},answer:async(_message,ctx)=>{
  ctx.stream.delta('provisoire');await new Promise(resolve=>ctx.signal.addEventListener('abort',()=>{cancelled();resolve();},{once:true}));
  return {texte:'Trop tard'};
 }});
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 t.after(()=>{server.closeAllConnections();server.close();});
 const ac=new AbortController();
 const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/chat/conversations/11111111-1111-1111-1111-111111111111/messages',{
  method:'POST',headers:{'content-type':'application/json','accept':'text/event-stream'},body:JSON.stringify({message:'Test',revision:0}),signal:ac.signal
 });
 const reader=response.body.getReader(),decoder=new TextDecoder();let received='';
 while(!received.includes('provisoire')){const part=await reader.read();assert.equal(part.done,false);received+=decoder.decode(part.value);}
 ac.abort();await Promise.race([cancelledP,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('Annulation non signalée')),1500);timer.unref();})]);
 await new Promise(resolve=>setImmediate(resolve));assert.equal(writes,0);
});
