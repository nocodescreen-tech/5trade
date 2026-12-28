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

const {extraireSectionsSource,bilanExecutabilite}=require('../core/knowledge-description');
const ficheSource=`# Supply & Demand MTF — Exemple
## 1. Marchés compatibles
Indices synthétiques Deriv : Volatility 75.
## 2. Architecture multi-timeframe
H4 : zones. H1 : biais. M15 : rejet. M5 : entrée.
## 3. Conditions d'achat
Rejet haussier M15 clôturé et BOS M5.
## 4. Conditions de vente
Rejet baissier M15 clôturé et BOS M5.
## 5. Stop Loss
Marge 0,2 ATR H1 au-delà de la zone.
## 6. Take Profit
TP1 30 % à 1R ; TP2 70 % à 2R ; TP3 0 %.
## 7. Invalidation
Clôture H4 au-delà de la zone ou inversion H1.`;
test('fallback preserves exact sections and units without claiming an executable contract',()=>{
 for(const source of [ficheSource,ficheSource.replace(/^#+ /gm,'')]){
  const f=extraireSectionsSource(source);
  assert.ok(f);
  assert.deepEqual(f.timeframes,['4h','1h','15m','5m']);
  assert.match(f.entree,/Rejet haussier/);assert.match(f.entree,/Rejet baissier/);
  assert.match(f.objectif,/TP2 70 %/);assert.match(f.invalidation,/0,2 ATR/);
  assert.deepEqual(f.regles,[]);assert.equal(f.extractionMode,'sections_source_non_compilees');
  assert.ok(f.preuves.every(p=>source.includes(p.extrait)));
  assert.equal(bilanExecutabilite(f,{}).autoValide,false);
  const doc={id:'source-only',title:f.titre,content:source,actif:true,type:'strategy',source:'decrite',sourceAnalysis:f,knowledgeReview:bilanExecutabilite(f,{}),moteur:{regles:[],timeframes:f.timeframes}};
  const auto=require('../strategy-engine/auto-completer').autoCompleteStrategy(doc);
  assert.equal(auto.changed,false);assert.deepEqual(auto.strategy,doc);
  assert.equal(require('../engine/universal-walk-forward').decrire(doc,{symbol:'R_75',provider:'deriv',tf:'5m'}),null);
  assert.equal(require('../engine/signals').profilDepuisStrategie(doc).executable,false);
 }
 assert.equal(extraireSectionsSource('Une stratégie non structurée de rejet EMA.'),null);
 assert.equal(extraireSectionsSource(ficheSource.replace('## 6. Take Profit','## 6. Divers')),null);
});
test('knowledge provider chain skips a model returning 404 and retries with a specific safe validator field',async()=>{
 const source='Balayage puis retour. TP au POC.';
 const deep={...valid,obligatoires:['R1'],marches:['Deriv'],objectifs:['POC'],risques:[],conditionsNonImplementees:[],incertitudes:[],preuves:[{extrait:'TP au POC.',condition:'Objectif POC'}]};
 const calls=[];
 const run=cascade({models:['a','b','c'],nvidia:async(m,msgs)=>{
  calls.push([m,msgs]);
  if(m==='a')throw Object.assign(Error('HTTP 404'),{httpStatus:404});
  if(m==='b')return {contenu:JSON.stringify({...deep,preuves:[{extrait:'citation inventée',condition:'fake'}]}),modele:m,usage:{}};
  return {contenu:JSON.stringify(deep),modele:m,usage:{}};
 },gemini:async()=>{throw Error('unexpected')}});
 const out=await run([{role:'user',content:source}],{route:'description-strategie',json:true,deadline:Date.now()+120000,valider:r=>validerFicheDescription(r,source)});
 assert.deepEqual(JSON.parse(out),deep);assert.deepEqual(calls.map(x=>x[0]),['a','b','c']);
 assert.match(calls[2][1].at(-1).content,/champ preuves/);
 assert.doesNotMatch(calls[2][1].at(-1).content,/citation inventée/);
});
test('four declared timeframes can align even when only two rule operators exist',()=>{
 const source='H4 puis H1 puis M15 puis M5. BOS et réaction zone.';
 const f={...valid,regles:['R2','R3'],obligatoires:['R2','R3'],timeframes:['H4','H1','M15','M5'],seuilAlignes:4,
  marches:['Deriv'],objectifs:[],risques:[],conditionsNonImplementees:[],incertitudes:[],preuves:[{extrait:'BOS et réaction zone.',condition:'Confirmation'}]};
 const result=JSON.parse(validerFicheDescription(JSON.stringify(f),source));
 assert.deepEqual(result.timeframes,['4h','1h','15m','5m']);assert.equal(result.seuilAlignes,4);
 assert.throws(()=>validerFicheDescription(JSON.stringify({...f,seuilAlignes:5}),source),e=>e.field==='seuilAlignes');
});
test('actual description structurer preserves source during AI outage and prevents async auto-promotion',async()=>{
 const cjs=require('node:module').createRequire(require.resolve('../server.js'));
 const body=server.slice(server.indexOf('async function structurerTexte('),server.indexOf('const { createKnowledgeQueue, splitComplete }'));
 const K=require('../core/knowledge-description');
 let calls=0;
 const ctx={...K,require:cjs,Signals:require('../engine/signals'),newId:()=> 'import-test',
  rechercheStrategieEcrite:{pistes:async()=>({sources:[],referencesMethodologiques:[],unitesProposees:[]}),textePistes:()=>''},
  webSearch:()=>assert.fail('unexpected network'),console:{warn(){}},
  analyserIA:async()=>{calls++;throw Error('provider timeout');}};
 const structurer=vm.runInNewContext(body+'\nstructurerTexte',ctx);
 const result=await structurer(ficheSource,Date.now()+300000);
 assert.equal(result.strategy.content.split("--- description d'origine ---\n")[1],ficheSource);
 assert.equal(result.fiche.extractionMode,'sections_source_non_compilees');
 assert.equal(result.strategy.knowledgeReview.statut,'a_verifier');assert.equal(result.strategy.knowledgeReview.publication,false);
 assert.equal(result.strategy.moteur.regles.length,0);assert.equal(calls,1);
 const auto=await require('../strategy-engine/auto-completer').autoCompleteStrategyAsync(result.strategy,{analyserIA:()=>assert.fail('no unsafe inference')});
 assert.equal(auto.changed,false);assert.equal(auto.strategy,result.strategy);
 assert.equal(require('../engine/signals').profilDepuisStrategie({...result.strategy,actif:true}).executable,false);
 await assert.rejects(structurer('Source informelle sans sections explicites.',Date.now()+300000),e=>e.code==='KNOWLEDGE_AI_UNAVAILABLE');
});
test('preferred structured model is selected only if configured and a 404 is not retried in the same cascade',async()=>{
 const calls=[];
 const run=cascade({models:['a','b','c'],nvidia:async(m)=>{calls.push(m);throw Object.assign(Error('HTTP 404'),{httpStatus:404})},gemini:async()=>{throw Error('unexpected')}});
 await assert.rejects(run([],{route:'description-strategie',preferKnowledgeModel:'c',json:true,valider:validerFicheDescription,deadline:Date.now()+120000}),e=>e.code==='KNOWLEDGE_AI_UNAVAILABLE');
 assert.deepEqual(calls,['c','a','b']);
});
test('explicit source role lines restore MTF independently of the provider JSON format and reject ambiguous declarations',()=>{
 const {unitesSource}=require('../core/knowledge-description');
 const source=ficheSource.replace('H4 : zones. H1 : biais. M15 : rejet. M5 : entrée.','- H4 : zones.\n- H1 : biais.\n- M15 : rejet.\n- M5 : entrée.\n\nUtiliser exclusivement des bougies clôturées.');
 const mtf=unitesSource(source);
 assert.deepEqual(mtf.timeframes,['4h','1h','15m','5m']);
 assert.ok(mtf.roles.every(x=>source.includes(x.extrait)));
 const f={...valid,regles:['R2','R3'],obligatoires:['R2','R3'],timeframes:{context:'H4',confirmation:'M15',trigger:'M5'},seuilAlignes:4,
  marches:['Deriv'],objectifs:[],risques:[],conditionsNonImplementees:[],incertitudes:[],preuves:[{extrait:'Rejet haussier M15 clôturé et BOS M5.',condition:'Confirmation'}]};
 const r=JSON.parse(validerFicheDescription(JSON.stringify(f),source));
 assert.deepEqual(r.timeframes,mtf.timeframes);
 assert.deepEqual(r.timeframesProvenance,mtf);
 for(const malformed of [null,undefined,['H4 / H1'],['1m','1w'],{unknown:'bad'}])
  assert.deepEqual(JSON.parse(validerFicheDescription(JSON.stringify({...f,timeframes:malformed}),source)).timeframes,mtf.timeframes);
 assert.equal(unitesSource(source.replace('- H1 : biais.','- H1 : facultatif.')),null);
 assert.equal(unitesSource(source.replace('- M15 : rejet.','- M15 : rejet ou M30.')),null);
 assert.equal(unitesSource(source.replace('- M5 : entrée.','- M5 : entrée.\nNe pas utiliser W1.')),null);
 assert.throws(()=>validerFicheDescription(JSON.stringify(f),source.replace('- H1 : biais.','- H1 : facultatif.')),e=>e.field==='timeframes');
 // Other invalid fields and invented evidence are still rejected.
 assert.throws(()=>validerFicheDescription(JSON.stringify({...f,regles:['R5']}),source),e=>e.field==='regles');
 assert.throws(()=>validerFicheDescription(JSON.stringify({...f,preuves:[{extrait:'Faux',condition:'fake'}]}),source),e=>e.field==='preuves');
});
test('indexed proof uses literal section bytes without pretending to prove semantic execution',()=>{
 const K=require('../core/knowledge-description'),sections=K.sectionsSource(ficheSource);
 const f={...valid,regles:['R2','R3'],obligatoires:['R2','R3'],timeframes:['4h','1h','15m','5m'],seuilAlignes:4,
  marches:['Deriv'],objectifs:[],risques:[],conditionsNonImplementees:[],incertitudes:[],
  preuves:[{section:3,condition:'Confirmation de la zone'},{section:'6',condition:'Gestion des objectifs',extrait:'citation IA paraphrasée'}]};
 const r=JSON.parse(K.validerFicheDescription(JSON.stringify(f),ficheSource));
 assert.equal(r.preuvesProvenance,'sections-indexees-source-v1');
 assert.equal(r.preuves[0].extrait,sections[2].texte);
 assert.equal(r.preuves[1].extrait,sections[5].texte);
 assert.ok(r.preuves.every(p=>ficheSource.includes(p.extrait)));
 assert.equal(K.bilanExecutabilite(r,{}).autoValide,false);
 const doc={id:'indexed',type:'strategy',source:'decrite',actif:true,title:'Fiche',content:ficheSource,sourceAnalysis:r,
  knowledgeReview:K.bilanExecutabilite(r,{}),moteur:{regles:r.regles,timeframes:r.timeframes}};
 assert.equal(require('../strategy-engine/auto-completer').autoCompleteStrategy(doc).changed,false);
 assert.equal(require('../engine/signals').profilDepuisStrategie(doc).executable,false);
 for(const section of [0,999,-1,'fake',3.2,{}])assert.throws(()=>K.validerFicheDescription(JSON.stringify({...f,preuves:[{section,condition:'X'}]}),ficheSource),e=>e.field==='preuves');
 assert.throws(()=>K.validerFicheDescription(JSON.stringify(f),'Source informelle et aucun titre de section.'),e=>e.field==='preuves');
 assert.throws(()=>K.validerFicheDescription(JSON.stringify({...f,preuves:[{extrait:'faux',condition:'X'}]}),ficheSource),e=>e.field==='preuves');
});
test('structured import prompt references section numbers and keeps indexed interpretations blocked',async()=>{
 const cjs=require('node:module').createRequire(require.resolve('../server.js'));
 const body=server.slice(server.indexOf('async function structurerTexte('),server.indexOf('const { createKnowledgeQueue, splitComplete }'));
 const K=require('../core/knowledge-description');
 const f={...valid,regles:['R2','R3'],obligatoires:['R2','R3'],timeframes:['4h','1h','15m','5m'],seuilAlignes:4,
  marches:['Deriv'],objectifs:[],risques:[],conditionsNonImplementees:[],incertitudes:[],preuves:[{section:3,condition:'Confirmation de la zone'}]};
 const ctx={...K,require:cjs,Signals:require('../engine/signals'),newId:()=> 'indexed-test',
  rechercheStrategieEcrite:{pistes:async()=>({sources:[],referencesMethodologiques:[],unitesProposees:[]}),textePistes:()=>''},
  webSearch:()=>assert.fail('unexpected network'),console:{warn(){}},
  analyserIA:async(msgs,opts)=>{assert.match(msgs[0].content,/index commençant à 1/);assert.match(msgs[0].content,/"section":3/);return opts.valider(JSON.stringify(f));}};
 const structurer=vm.runInNewContext(body+'\nstructurerTexte',ctx);
 const r=await structurer(ficheSource,Date.now()+300000);
 assert.equal(r.fiche.preuves[0].extrait,K.sectionsSource(ficheSource)[2].texte);
 assert.equal(r.strategy.knowledgeReview.statut,'a_verifier');assert.equal(r.strategy.actif,false);
 assert.match(r.strategy.structured.conditionsNonImplementees.join(' '),/Contrat exact/);
 const auto=await require('../strategy-engine/auto-completer').autoCompleteStrategyAsync(r.strategy,{analyserIA:()=>assert.fail('no inferred promotion')});
 assert.equal(auto.changed,false);
});
