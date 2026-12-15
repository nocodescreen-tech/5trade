'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {completeStrategyContract}=require('../strategy-engine/contract-completer');
const doc={id:'fixture',type:'strategy',title:'EMA 9/21 + Structure',content:'Description privée distincte ; aucun marché ou horaire indiqué.',actif:true,moteur:{regles:['R9']}};
const snippet='Evaluate the cross only once the bar is confirmed at its closing price.';
const now=()=>1000000;
test('existing EMA fiche is augmented only by isolated sourced hypotheses; repeat is idempotent',async()=>{
 const before=structuredClone(doc);
 let searches=0,model=0;
 const out=await completeStrategyContract(doc,{now,chercher:async(q)=>{
  searches++;assert.match(q,/EMA crossover/);assert(!q.includes(doc.content));
  return [{url:'https://www.tradingview.com/pine-script-docs/concepts/bar-states/',title:'Confirmed bars',snippet}];
 },analyserIA:async()=>{model++;return {propositions:[{champ:'entree',valeur:'Confirmer à la clôture',source:0,citation:snippet},{champ:'unites',valeur:'M5',source:0,citation:snippet}]};}});
 assert.deepEqual(doc,before);
 assert.deepEqual(out.addedFields,['researchPlan']);
 assert.deepEqual(out.strategy.moteur,doc.moteur);
 assert.equal(out.strategy.content,doc.content);
 assert.equal(out.strategy.marches,undefined);
 assert.equal(out.strategy.exitRule,undefined);
 assert.deepEqual(out.strategy.researchPlan.completion.hypotheses.map(p=>p.champ),['entree']);
 assert.equal(out.strategy.researchPlan.completion.publication,false);
 assert.deepEqual((await completeStrategyContract(out.strategy,{now})).addedFields,[]);
 assert.deepEqual([searches,model],[1,1]);
});
test('creation without a motor or evidence cannot acquire fallback rules or trigger an alert',async()=>{
 const input={id:'new',title:'Description sans données',content:'Texte sans conditions.',type:'strategy',actif:true};
 const out=await completeStrategyContract(input,{now,chercher:async()=>[]});
 assert.equal(out.strategy.moteur,undefined);
 assert.equal(out.strategy.marches,undefined);
 assert.equal(out.strategy.actif,true);
 assert.equal(out.strategy.knowledgeReview,undefined);
 assert.equal(out.strategy.researchPlan.completion.etat,'sources_insuffisantes');
 assert.equal(out.strategy.researchPlan.completion.publication,false);
 for(const input of [{...doc,actif:false},{...doc,type:'concept'}]) {
  const out=await completeStrategyContract(input,{now,chercher:()=>assert.fail('Recherche non autorisée')});
  assert.strictEqual(out.strategy,input);
  assert.deepEqual(out.addedFields,[]);
 }
});
test('changed source text cannot reuse a previous result or overwrite explicit fields',async()=>{
 const search=async()=>[{url:'https://www.tradingview.com/pine-script-docs/concepts/bar-states/',title:'Confirmed bars',snippet}];
 const a=await completeStrategyContract(doc,{now,chercher:search,analyserIA:async()=>({propositions:[{champ:'entree',valeur:'Confirmer à la clôture',source:0,citation:snippet}]})});
 let calls=0;
 const edited={...a.strategy,content:'Un texte modifié par la personne, sans unité indiquée.'};
 const checked=await completeStrategyContract(edited,{now:()=>now()+301000,chercher:async()=>{calls++;return [];}});
 assert.equal(calls,1);
 assert.equal(checked.strategy.content,edited.content);
 assert.deepEqual(checked.strategy.researchPlan.completion.hypotheses,[]);
 assert.notEqual(checked.strategy.researchPlan.verificationContrat.cle,a.strategy.researchPlan.verificationContrat.cle);
});
test('storage compare-and-swap refuses stale hypotheses and deleted originals',async()=>{
 const native=require('node:fs'),os=require('node:os'),path=require('node:path');
 const root=native.mkdtempSync(path.join(os.tmpdir(),'strategy-cas-'));
 const cp=require('node:child_process');
 try{
 const q=cp.spawnSync(process.execPath,['-e',`
   const A=require('node:assert/strict'),DB=require('./api/core/db');
   (async()=>{
     const doc={id:'cas-test',title:'Original',content:'source'};
     await DB.saveStrategyRecord(doc);
     const [snapshot]=await DB.listStrategies();
     const edit={...doc,content:'édition récente'};
     await DB.saveStrategyRecord(edit);
     A.equal(await DB.replaceStrategyRecord(snapshot,{...snapshot,researchPlan:{a:1}}),false);
     A.equal((await DB.listStrategies())[0].content,edit.content);
     const next={...edit,researchPlan:{publication:false}};
     A.equal(await DB.replaceStrategyRecord(edit,next),true);
     A.deepEqual((await DB.listStrategies())[0],next);
     await DB.removeStrategyRecord(doc.id);
     A.equal(await DB.replaceStrategyRecord(next,next),false);
     A.deepEqual(await DB.listStrategies(),[]);
   })().catch(e=>{console.error(e);process.exitCode=1;});
 `],{cwd:path.resolve(__dirname,'../..'),env:{...process.env,DATA_DIR:root,DATABASE_URL:'',NODE_ENV:'test'},encoding:'utf8'});
 assert.equal(q.status,0,q.stderr);
 }finally{native.rmSync(root,{recursive:true,force:true});}
});
