'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const express=require('express');
const {create}=require('../chat-crud/conversations');
const {register}=require('../routes/chat-conversations');

async function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'5trade-conversations-test-'));
  const file=path.join(dir,'store.json');
  const archived=new Map([['alice',[{id:99,role:'user',texte:'Vieux message',creeAt:'2026-01-01T00:00:00.000Z'}]]]);
  const history={lister:async({utilisateur})=>archived.get(utilisateur)||[],effacer:async({utilisateur})=>({ok:archived.delete(utilisateur)})};
  const repo=create({sqlFor:()=>null,file,requireDatabase:false});
  const calls=[];
  const app=express();app.use(express.json());
  let block=null,signal;
  register(app,{repo,history,requireAuth:(req,res,next)=>{
    const username=req.get('X-Fixture-User');if(!username)return res.status(401).end();
    req.session={username};next();
  },answer:async(message,ctx)=>{
    calls.push({message,...ctx});
    if(message==='Défaillance')return {texte:'Incomplet',erreurIA:'AI_CHAT_INCOMPLETE'};
    if(message==='Attendre'){signal();await block;}
    return {texte:'Réponse : '+message,action:{verbe:'injection de contrôle à ne jamais appliquer'}};
  }});
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  t.after(()=>{server.closeAllConnections();server.close();fs.rmSync(dir,{recursive:true,force:true});});
  const prefix='/api/chat/conversations';
  async function request(p='',method='GET',body=null,user='alice'){
    const headers={'content-type':'application/json',...(user?{'X-Fixture-User':user}:{})};
    const response=await fetch('http://127.0.0.1:'+server.address().port+prefix+p,{method,headers,...(body?{body:JSON.stringify(body)}:{})});
    return {status:response.status,body:response.headers.get('content-type')?.includes('json')?await response.json():null};
  }
  function pause(){let release;const reached=new Promise(r=>{signal=r;});block=new Promise(r=>{release=r;});return {reached,release};}
  return {request,calls,archived,pause,file};
}

test('modern chat lists separate persistent threads, isolates account history, and deletes one thread only',async t=>{
  const f=await fixture(t), q=f.request;
  assert.equal((await q('','GET',null,null)).status,401);
  assert.deepEqual((await q()).body.conversations.map(x=>x.id),['legacy']);
  const a=(await q('','POST')).body.conversation;
  const b=(await q('','POST')).body.conversation;
  assert.equal(a.commandes,false);
  assert.equal((await q('/'+a.id,'GET',null,'bob')).status,404);
  assert.equal((await q('/'+a.id,'DELETE',null,'bob')).status,404);
  assert.equal((await q('/legacy','GET',null,'bob')).status,404);
  const old=(await q('/legacy')).body;
  assert.equal(old.conversation.readOnly,true);
  assert.equal(old.messages[0].texte,'Vieux message');
  assert.equal((await q('/legacy/messages','POST',{message:'Refus'})).status,409);
  assert.equal(await q('/'+a.id+'/messages','POST',{message:'Premier sujet',revision:0}).then(x=>x.status),200);
  assert.equal((await create({sqlFor:()=>null,file:f.file,requireDatabase:false}).get('alice',a.id)).messages.length,2);
  assert.equal((await q('/'+a.id,'DELETE')).status,200);
  assert.equal((await q('/'+a.id)).status,404);
  assert.ok((await q()).body.conversations.some(x=>x.id===b.id));
  assert.equal((await q('/legacy','DELETE')).status,200);
  assert.deepEqual((await q()).body.conversations.map(x=>x.id),[b.id]);
  assert.equal(f.calls.length,1);
});

test('editing regenerates from the selected turn without duplicate, new command or later context',async t=>{
  const {request:q,calls}=await fixture(t);
  const {id}=(await q('','POST')).body.conversation, endpoint='/'+id+'/messages';
  for(const message of ['Début','Erreur','Suite'])assert.equal((await q(endpoint,'POST',{message})).status,200);
  const before=(await q('/'+id)).body;
  const i=before.messages[2].id, p=endpoint+'/'+i;
  const failed=await q(p,'PATCH',{message:'Défaillance',revision:3});
  assert.equal(failed.status,503);
  assert.deepEqual((await q('/'+id)).body,before);
  const edit=await q(p,'PATCH',{message:'Correction',revision:3});
  assert.equal(edit.status,200);
  assert.equal(edit.body.revision,4);
  const next=(await q('/'+id)).body;
  assert.deepEqual(next.messages.map(x=>x.texte),['Début','Réponse : Début','Correction','Réponse : Correction']);
  assert.equal(next.messages[2].id,i);
  assert.equal(next.messages[2].editable,true);
  assert.equal(next.messages[3].action,undefined);
  assert.deepEqual(calls.at(-1).historique.map(x=>x.texte),['Début','Réponse : Début']);
  assert.ok(calls.every(c=>c.historique.every(m=>m.texte!=='Vieux message')));
  assert.equal((await q(p,'PATCH',{message:'Obsolète',revision:3})).status,409);
  assert.equal((await q(p,'PATCH',{message:'Sans révision'})).status,400);
  assert.equal((await q(endpoint+'/'+next.messages[3].id,'PATCH',{message:'Pas utilisateur',revision:4})).status,404);
  assert.ok(calls.every(c=>c.sansContexteGlobal===true));
});

test('a slow reply cannot overwrite another tab’s accepted conversation',async t=>{
  const f=await fixture(t), q=f.request;
  const {id}=(await q('','POST')).body.conversation, endpoint='/'+id+'/messages';
  const {reached,release}=f.pause();
  const first=q(endpoint,'POST',{message:'Attendre',revision:0});
  await reached;
  try{assert.equal((await q(endpoint,'POST',{message:'Version enregistrée',revision:0})).status,200);}
  finally{release();}
  assert.equal((await first).status,409);
  assert.deepEqual((await q('/'+id)).body.messages.map(x=>x.texte),['Version enregistrée','Réponse : Version enregistrée']);
});

test('does not fall back to a file when the service requires PostgreSQL',async()=>{
  const repo=create({sqlFor:()=>null,requireDatabase:true,file:'/not-used'});
  await assert.rejects(repo.list('fixture'),e=>e.status===503);
});

test('new conversational generation includes only its own previous messages, not global account context',async()=>{
  const vm=require('node:vm');
  const src=fs.readFileSync(require.resolve('../chat-crud/index.js'),'utf8');
  let contextCalls=0,historyCalls=0;
  const respond=vm.runInNewContext(src.slice(src.indexOf('async function repondreLibre('),src.indexOf('// Confirmations en attente'))+'\nrepondreLibre',{
    prompt:'',PROMPT_SYSTEME:'Réponse de test',
    contexteTempsReel:async()=>{contextCalls++;return '';},
    require:()=>({lister:async()=>{historyCalls++;return [];}})
  });
  const calls=[],ia=async messages=>{calls.push(...messages);return 'Fin';};
  await respond('Question du fil',{ia,sansContexteGlobal:true,historique:[{role:'user',texte:'Seulement ce fil'}]});
  assert.equal(contextCalls,0);
  assert.equal(historyCalls,0);
  assert.equal(calls.map(x=>x.content).join('|'),'Réponse de test|Seulement ce fil|Question du fil');
  await respond('Question historique',{ia,utilisateur:'fixture'});
  assert.equal(contextCalls,1);
  assert.equal(historyCalls,1);
});
