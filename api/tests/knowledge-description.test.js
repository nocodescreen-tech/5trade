'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { validerFicheDescription } = require('../core/knowledge-description');
const valid = {titre:'Sweep Deriv',resume:'Balayage puis retour',regles:['R1'],filtres:['volatilite'],style:'scalping',timeframes:['1m','5m'],seuilAlignes:1,seuilForce:0.5,entree:'Clôture de reprise',invalidation:'Derrière la mèche',objectif:'POC puis borne opposée',contexte:null,concepts:['Sweep'],motsCles:['Deriv']};
const raw = JSON.stringify(valid);
test('accepts complete strategy, including fenced JSON', () => {
  assert.deepEqual(JSON.parse(validerFicheDescription(raw)), valid);
  assert.deepEqual(JSON.parse(validerFicheDescription('\x60\x60\x60json\n'+raw+'\n\x60\x60\x60')), valid);
});
test('rejects incomplete, truncated or unsupported trading rules', () => {
  for(const input of ['<!DOCTYPE html>',raw.slice(0,-1),'null','[]',JSON.stringify({...valid,regles:[]}),JSON.stringify({...valid,regles:['R5']}),JSON.stringify({...valid,objectif:undefined}),JSON.stringify({...valid,seuilForce:10})]) {
    assert.throws(()=>validerFicheDescription(input));
  }
});
const server = fs.readFileSync(require.resolve('../server.js'),'utf8').replace(/\r\n/g,'\n');
const code = server.slice(server.indexOf("let dernierFournisseur ="),server.indexOf('// ─────────────────────────────────────────────────────────────\n// Sessions'));
function cascade({nvidia,gemini,models=['a','b']}) {
  const context={process:{env:{NVIDIA_API_KEY:'test',GEMINI_API_KEY:'test'}},NVIDIA_MODELS:models,NVIDIA_BUDGET_TOTAL_MS:50000,AbortSignal,console:{log(){},warn(){}},Couts:{enregistrer(){}},appelNvidia:nvidia,appelGeminiTexte:gemini};
  return vm.runInNewContext(code+'\nanalyserIA',context);
}
test('invalid JSON from first provider triggers fallback',async()=>{
  const calls=[];
  const run=cascade({nvidia:async(m)=>{calls.push(m);return {contenu:m==='a'?'not json':raw,modele:m,usage:{}}},gemini:async()=>{throw Error('unexpected')}});
  assert.deepEqual(JSON.parse(await run([],{json:true,valider:validerFicheDescription,deadline:Date.now()+20000})),valid);
  assert.deepEqual(calls,['a','b']);
});
test('reserve remaining deadline for Gemini and validate its response',async()=>{
  let called=0;
  const run=cascade({nvidia:async()=>{throw Error('unexpected')},gemini:async(_messages,opts)=>{called++;assert.ok(opts.signal);return raw;}});
  assert.deepEqual(JSON.parse(await run([],{json:true,valider:validerFicheDescription,deadline:Date.now()+6000})),valid);
  assert.equal(called,1);
});
test('expired deadline does not call either provider',async()=>{
  let called=0;const f=async()=>{called++;return raw;};
  const run=cascade({nvidia:f,gemini:f});
  await assert.rejects(run([],{json:true,valider:validerFicheDescription,deadline:Date.now()-1}),e=>e.status===503);
  assert.equal(called,0);
});

test('knowledge uses chat NVIDIA model chain and never calls Gemini',async()=>{
  for (const route of ['description-strategie','structuration-web']) {
    const calls=[];
    const run=cascade({nvidia:async(m)=>{calls.push(m);throw Error('unavailable')},gemini:async()=>{calls.push('gemini');return raw;}});
    await assert.rejects(run([],{route,json:true,valider:validerFicheDescription,deadline:Date.now()+20000}),e=>e.status===503);
    assert.deepEqual(calls,['a','b']);
  }
});
test('knowledge has full NVIDIA budget even if Gemini key is configured',async()=>{
  const calls=[];
  const run=cascade({nvidia:async(m)=>{calls.push(m);return {contenu:raw,modele:m,usage:{}}},gemini:async()=>{throw Error('unexpected Gemini')}});
  assert.deepEqual(JSON.parse(await run([],{route:'description-strategie',json:true,valider:validerFicheDescription,deadline:Date.now()+6000})),valid);
  assert.deepEqual(calls,['a']);
});

test('knowledge gives slow reasoning a separate budget instead of the chat 10s cap',async()=>{
  const calls=[];
  const run=cascade({nvidia:async(m,_,opts)=>{calls.push(opts.timeoutMs);return {contenu:raw,modele:m,usage:{}}},gemini:async()=>{throw Error('unexpected Gemini')}});
  await run([],{route:'description-strategie',json:true,valider:validerFicheDescription,deadline:Date.now()+300000});
  assert.ok(calls[0]>=70000);
});
test('knowledge can retry the same NVIDIA chain when a long deadline remains',async()=>{
  let calls=0;
  const run=cascade({nvidia:async(m)=>{if(++calls<=2)throw Error('temporary');return {contenu:raw,modele:m,usage:{}}},gemini:async()=>{throw Error('unexpected Gemini')}});
  await run([],{route:'description-strategie',json:true,valider:validerFicheDescription,deadline:Date.now()+300000});
  assert.equal(calls,3);
});

test('deep analysis requires source evidence and auto-validates when no technical blockers exist',()=>{
  const source='Balayage puis retour. TP au POC.';
  const deep={...valid,seuilAlignes:null,regles:[],obligatoires:[],marches:['Deriv'],objectifs:['POC'],risques:[],conditionsNonImplementees:['POC'],incertitudes:[],preuves:[{extrait:'TP au POC.',condition:'Objectif POC'}]};
  assert.deepEqual(JSON.parse(validerFicheDescription(JSON.stringify(deep),source)),deep);
  assert.throws(()=>validerFicheDescription(JSON.stringify({...deep,preuves:[{extrait:'TP fictif',condition:'fake'}]}),source));
  assert.throws(()=>validerFicheDescription(raw,source));
  const {bilanExecutabilite, normaliserMarchesDeclares}=require('../core/knowledge-description');
  assert.equal(bilanExecutabilite(deep,{}).statut,'a_verifier');

  const complet={...valid,regles:['R1'],timeframes:['1m','5m'],invalidation:'Derrière la mèche',objectif:'2R',conditionsNonImplementees:[],incertitudes:[]};
  const bilanOk=bilanExecutabilite(complet,{});
  assert.equal(bilanOk.statut,'valide');
  assert.equal(bilanOk.autoValide,true);
  assert.equal(bilanOk.blocages.length,0);
  assert.ok(bilanOk.avertissements.length>=2);

  const signals=require('../engine/signals');
  const pBlocked=signals.profilDepuisStrategie({id:'review',actif:true,knowledgeReview:{statut:'a_verifier'},moteur:{regles:['R1'],seuilRegles:1,timeframes:['1m']}});
  assert.equal(pBlocked.executable,false);

  const mNorm=signals.normaliserMoteur({regles:['R1'],timeframes:['1m','5m']});
  assert.equal(mNorm.seuilRegles,1);
  const pOk=signals.profilDepuisStrategie({id:'auto-ok',actif:true,knowledgeReview:bilanOk,moteur:mNorm});
  assert.equal(pOk.executable,true);

  assert.deepEqual(normaliserMarchesDeclares(['XAUUSD','Deriv']),['metaux','synthetique']);
  assert.deepEqual(normaliserMarchesDeclares(['Indices synthétiques Deriv','V75','R_100']),['synthetique:deriv','synthetique']);
  assert.deepEqual(normaliserMarchesDeclares(['MarcheInconnu']),[]);
  assert.deepEqual(normaliserMarchesDeclares([]),[]);

  const sansSl=bilanExecutabilite({...complet,invalidation:null},{});
  assert.equal(sansSl.statut,'a_verifier');
  assert.equal(sansSl.autoValide,false);
});
