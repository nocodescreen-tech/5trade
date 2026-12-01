'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createKnowledgeQueue,splitComplete}=require('../core/knowledge-queue');
function memory() {
  let data={};
  return {client:()=>null,kvLire:async()=>structuredClone(data),kvEcrire:async(_,v)=>{data=structuredClone(v);}};
}
const fixture=text=>({strategy:{id:'tmp',content:text},fiche:{titre:'Test'},moteur:{regles:['R1']}});
test('lossless chunking including short tails and long unbroken strings',()=>{
  for(const s of ['x'.repeat(12001),'abc\n'.repeat(4000)+'fin','🙂'.repeat(7001)]) {
    const parts=splitComplete(s);
    assert.equal(parts.join(''),s);
    assert.ok(parts.every(p=>p.length>0&&p.length<=12000));
  }
});
test('restart resumes only missing sections; publish only after all sections validate',async()=>{
  const db=memory(), saved=[],seen=[];
  const deps={db,analyze:async t=>{seen.push(t);return fixture(t)},save:async s=>saved.push(s.id)};
  let q=createKnowledgeQueue(deps);
  const job=await q.enqueue('alice','x'.repeat(12000)+'last rule',true);
  assert.equal(await q.get('bob',job.id),null);
  await q.tick(); assert.equal((await q.get('alice',job.id)).done,1); assert.equal(saved.length,0);
  q=createKnowledgeQueue(deps);
  await q.tick();assert.equal(saved.length,0);
  await q.tick();
  assert.equal((await q.get('alice',job.id)).status,'completed');
  assert.equal(seen.length,2);assert.equal(new Set(saved).size,2);
  assert.equal((await q.enqueue('alice','x'.repeat(12000)+'last rule',true)).id,job.id);
});
test('failed section is retained and resubmission resumes without redoing validated work',async()=>{
  const db=memory();let clock=1,fail=true,calls=0,saves=0;
  const q=createKnowledgeQueue({db,now:()=>clock,maxAttempts:2,
    analyze:async t=>{calls++;if(fail&&t==='tail')throw Error('offline');return fixture(t)},
    save:async()=>{saves++}});
  const text='x'.repeat(12000)+'tail';
  const j=await q.enqueue('a',text,true);
  await q.tick();await q.tick();clock+=60001;await q.tick();
  assert.equal((await q.get('a',j.id)).status,'failed');assert.equal(saves,0);
  fail=false;await q.enqueue('a',text,true);await q.tick();await q.tick();
  assert.equal((await q.get('a',j.id)).status,'completed');assert.equal(calls,4);assert.equal(saves,2);
});
