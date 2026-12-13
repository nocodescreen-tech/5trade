'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {libraryState}=require('../strategy-engine/library-state');
const M=require('../strategy-engine/monitoring-profile');
const S=require('../strategy-engine/surveillance');

test('library defaults include existing and new strategies; system drafts stay out of live publication',()=>{
  for(const doc of [{id:'existing',type:'strategy'},{id:'new',type:'strategy',source:'manual'}])
    assert.equal(libraryState(doc),'active');
  const draft=Object.freeze({id:'legacy',type:'strategy',source:'decrite',actif:false});
  assert.equal(libraryState(draft),'active_a_verifier');
  const p=M.profilDeclare(draft,()=>({id:draft.id,regles:['R1'],actif:true}));
  assert.equal(S.publiable(p),false);
  assert.equal(draft.actif,false);
});
test('explicit disable and reference imports stay distinct',()=>{
  assert.equal(libraryState({type:'strategy',source:'decrite',actif:false,activationManuelle:true}),'desactivee');
  assert.equal(libraryState({type:'strategy',source:'manual',actif:false}),'active_a_verifier');
  assert.equal(libraryState({type:'strategy',source:'manual',actif:false,activationManuelle:true}),'desactivee');
  assert.equal(libraryState({type:'file.pdf',source:'upload'}),'reference');
});
