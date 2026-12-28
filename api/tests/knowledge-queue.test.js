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

test('automatic recovery rotates attempts and keeps previously validated sections',async()=>{
  const db=memory();let clock=1000;const seen=[],saved=[];
  const deps={db,now:()=>clock,maxAttempts:8,analyze:async(t,attempt)=>{
    seen.push([t.length,attempt]);if(t==='tail'&&attempt<3)throw Error('temporary provider outage');
    return fixture(t);
  },save:async s=>saved.push(s.id)};
  let q=createKnowledgeQueue(deps);
  const j=await q.enqueue('a','x'.repeat(12000)+'tail',true);
  await q.tick();
  for(let attempt=1;attempt<=3;attempt++){
    await q.tick();
    const state=await q.get('a',j.id);
    assert.equal(state.status,'queued');assert.equal(state.done,1);
    assert.equal(state.attempts,attempt);assert.ok(state.nextRetryAt>clock);
    assert.equal(saved.length,0);
    clock=state.nextRetryAt;q=createKnowledgeQueue(deps);
  }
  await q.tick();await q.tick();
  assert.equal((await q.get('a',j.id)).status,'completed');
  assert.deepEqual(seen,[[12000,0],[4,0],[4,1],[4,2],[4,3]]);
  assert.equal(new Set(saved).size,2);
});

test('preview yields the research plan without adding strategy records',async()=>{
  const saved=[];
  const q=createKnowledgeQueue({db:memory(),analyze:async text=>{
    const r=fixture(text);
    r.strategy.actif=false;
    r.strategy.researchPlan={configTest:{unite:'15m',publication:false}};
    return r;
  },save:async strategy=>saved.push(strategy)});
  const source='Observer les croisements EMA 9 et 21 à la clôture.';
  const j=await q.enqueue('alice',source,false);
  await q.tick();
  await q.tick();
  const state=await q.get('alice',j.id);
  assert.equal(state.status,'completed');
  assert.equal(state.resultat.enregistree,false);
  assert.equal(state.resultat.strategy.researchPlan.configTest.unite,'15m');
  assert.equal(state.resultat.strategy.actif,false);
  assert.deepEqual(saved,[]);
  const saveJob=await q.enqueue('alice',source,true);
  assert.notEqual(j.id,saveJob.id);
});

test('saving a described strategy defaults to active without granting publication',async()=>{
  const {libraryState,monitoringEnabled}=require('../strategy-engine/library-state');
  for(const activationManuelle of [undefined,true]){
    const saved=[];
    const q=createKnowledgeQueue({db:memory(),analyze:async text=>{
      const r=fixture(text);
      r.strategy={...r.strategy,type:'strategy',source:'decrite',actif:false,
        activationManuelle,knowledgeReview:{publication:false}};
      return r;
    },save:async strategy=>saved.push(strategy)});
    const j=await q.enqueue('owner','Description précise de la stratégie de vérification.',true);
    await q.tick();await q.tick();
    const state=await q.get('owner',j.id);
    assert.equal(state.resultat.enregistree,true);
    assert.equal(saved.length,1);
    assert.equal(state.resultat.strategy.actif,saved[0].actif);
    assert.equal(libraryState(saved[0]),activationManuelle?'desactivee':'active');
    assert.equal(monitoringEnabled(saved[0]),!activationManuelle);
    assert.equal(saved[0].knowledgeReview.publication,false);
  }
});

test('failed imports expose a safe classified reason without exposing source or provider details',async()=>{
 for(const [code,expected] of [['KNOWLEDGE_FICHE_INVALID','pas conforme'],['KNOWLEDGE_AI_UNAVAILABLE','indisponible']]){
  const q=createKnowledgeQueue({db:memory(),maxAttempts:1,analyze:async()=>{throw Object.assign(Error('secret-provider-data'),{code})},save:async()=>assert.fail('must not write')});
  const j=await q.enqueue('owner','Description privée suffisamment longue.',true);
  await q.tick();const s=await q.get('owner',j.id);
  assert.equal(s.status,'failed');assert.match(s.erreur,new RegExp(expected));
  assert.doesNotMatch(s.erreur,/secret-provider-data|Description privée/);
 }
});
test('only an uncompiled preview can resume after provider recovery; saved records remain untouched',async()=>{
 const db=memory(),saved=[];let fallback=true,calls=0;
 const q=createKnowledgeQueue({db,analyze:async text=>{
  calls++;const r=fixture(text);
  if(fallback)r.fiche.extractionMode='sections_source_non_compilees';
  return r;
 },save:async s=>saved.push(s)});
 const text='Une fiche structurée de recherche suffisamment longue.';
 const preview=await q.enqueue('a',text,false);
 await q.tick();await q.tick();assert.equal((await q.get('a',preview.id)).status,'completed');
 const stored=await q.enqueue('a',text,true);
 await q.tick();await q.tick();assert.equal(saved.length,1);
 fallback=false;
 assert.equal((await q.enqueue('a',text,true)).status,'completed');
 const retry=await q.enqueue('a',text,false);assert.equal(retry.id,preview.id);assert.equal(retry.status,'queued');
 await q.tick();await q.tick();
 assert.equal((await q.get('a',preview.id)).resultat.fiche.extractionMode,undefined);
 assert.equal(saved.length,1);assert.equal(calls,3);
});
