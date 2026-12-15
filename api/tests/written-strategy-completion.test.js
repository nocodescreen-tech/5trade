'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {completer,notes}=require('../core/written-strategy-completion');
const source={titre:'Source technique',url:'https://www.tradingview.com/pine-script-docs/concepts/bar-states/',extrait:'La confirmation se fait à la clôture de la bougie.'};

test('only missing fields with an exact allowed source quote become separate research edits',async ()=>{
  const original=Object.freeze({marches:['Forex'],entree:'Règle du propriétaire',resume:'Structure sur graphique'});
  const citation=source.extrait;
  const r=await completer(original,{sources:[source,{...source,url:'https://not-allowed.example/'}]}, async()=>JSON.stringify({propositions:[
    {champ:'entree',valeur:'Écraser entrée',source:0,citation},
    {champ:'invalidation',valeur:'Mettre un stop à 20',source:0,citation},
    {champ:'objectifs',valeur:'Objectif inventé',source:1,citation},
    {champ:'unites',valeur:'Attendre la clôture de la bougie',source:0,citation}
  ]}));
  assert.deepEqual(r.hypotheses.map(x=>x.champ),['unites']);
  assert.deepEqual(r.restants,['invalidation','objectifs']);
  assert.equal(r.publication,false);
  assert.equal(original.entree,'Règle du propriétaire');
  assert.match(notes(r),/non appliqués au moteur/);
});

test('missing or fabricated source and timeouts never create defaults',async ()=>{
  let calls=0;
  const none=await completer({}, {sources:[]},async()=>{calls++});
  assert.equal(calls,0);
  assert.equal(none.restants.length,5);
  const r=await completer({}, {sources:[source]},async()=>({propositions:[
    {champ:'entree',valeur:'Une règle',source:0,citation:'Une citation inventée et absente'}
  ]}));
  assert.deepEqual(r.hypotheses,[]);
  const timeout=await completer({}, {sources:[source]},async()=>{calls++},{deadline:0});
  assert.equal(timeout.etat,'analyse_indisponible');
  assert.equal(calls,0);
});
