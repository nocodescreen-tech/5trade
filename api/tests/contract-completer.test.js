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
