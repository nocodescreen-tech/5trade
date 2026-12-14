'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Scan=require('../delivery/scan');
const P=require('../delivery/ema-structure-radar-pilot');
const title='EMA 9/21 Crossover + Structure de Marché';
const mark={symbol:'frxEURUSD',provider:'deriv'};
const p={titre:title,id:'ema-source',executable:false};
const step=900000,now=Date.UTC(2026,11,14,10,30,2);
const feed=n=>({provider:'deriv',source:'rest',candles:Array.from({length:n},(_,i)=>{
 const c=1.1+Math.sin(i/6)*.002+i*.00001;
 return {t:now-2000-(n-i)*step,closed:true,o:c,c,h:c+.001,l:c-.001,v:20};
})});
test('automatic Radar actually runs the EMA structure rule with no alert or ranking',async()=>{
 let calls=0;
 const market={listSymbols:()=>[mark],TF_MS:{'15m':step},getCandles:async(...a)=>{
  assert.deepEqual(a,['frxEURUSD','15m',300,'deriv']);calls++;return feed(120);
 }};
 const cycle=await Scan.scanComplet({market,mode:Scan.MODES_SCAN.SURVEILLANCE,symbolesAutorises:[mark],clock:()=>now,
  strategies:[p],radarRecherche:true,signals:{decider:()=>assert.fail('wrong engine')},observer:()=>assert.fail('not an alert')});
 assert.equal(calls,1);
 assert.equal(cycle.signaux,0);
 assert.deepEqual(cycle.resultats,[]);
 assert.deepEqual([cycle.recherche.piloteImporte.statut,cycle.recherche.piloteImporte.retenues,
  cycle.recherche.piloteImporte.publication,cycle.recherche.piloteImporte.ordres],['evalue',120,false,false]);
});
test('short history stays inconclusive; exact source and active fiche required',async()=>{
 let calls=0;
 const market={getCandles:async()=>{calls++;return feed(34);}};
 const go=(profils,symboles)=>P.lire({market,profils,symboles,clock:()=>now});
 assert.equal(await go([], [mark]),null);
 assert.equal(await go([p], [{...mark,provider:'other'}]),null);
 let out=await go([p],[mark]);
 assert.deepEqual([out.statut,out.retenues,out.minimum],['non_evalue',34,60]);
 assert.equal(calls,1);
 const wrong=await P.lire({market:{getCandles:async()=>({...feed(120),source:'cache'})},profils:[p],symboles:[mark],clock:()=>now});
 assert.equal(wrong.statut,'non_evalue');
 assert.equal(wrong.clotureAt,null);
});
