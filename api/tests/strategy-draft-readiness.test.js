'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const C=require('../strategy-engine/strategy-contract');
const M=require('../strategy-engine/monitoring-profile');
const Signals=require('../engine/signals');
const doc=(data={})=>({id:'fixture',title:'Fiche de test',actif:false,source:'decrite',
 moteur:{timeframes:['5m'],regles:['R2'],obligatoires:['R2'],seuilRegles:1},...data});

test('French market labels retain exact instrument and provider scope throughout filtering',()=>{
  const f=doc({actif:true,marches:['XAUUSD','indices boursiers','Indices synthétiques Deriv']});
  assert.deepEqual(C.marchesDeclares(f),['symbol:xauusd','indices','synthetique:deriv']);
  const p=M.profilDeclare(f,Signals.profilDepuisStrategie);
  assert.equal(M.executable(p),true);
  const tests=[['XAUUSD','feed-a','metaux',true],['frxXAUUSD','deriv','metaux',true],
    ['frxXAUUSD','other','metaux',false],['XAGUSD','deriv','metaux',false],
    ['PAXGUSDT','other','metaux',false],['R_75','deriv','synthetique',true],
    ['R_75','other','synthetique',false],['R_75',undefined,'synthetique',false],['US30','deriv','indices',true]];
  for(const [symbol,provider,classe,expected] of tests){
    assert.equal(C.filtrerParClasse([f],symbol,{provider}).compatibles.length===1,expected,symbol+' '+provider);
    assert.equal(M.compatible(p,{symbol,provider,classe,timeframe:'5m'}).ok,expected,symbol+' '+provider);
  }
  assert.equal(C.filtrerParClasse([doc({marches:['un marché imaginaire']})],'XAUUSD').refusees.length,1);
});
test('disabled profiles stay disabled but return specific diagnostics',()=>{
  const d=doc({moteur:{regles:[],seuilRegles:2},structured:{conditionsNonImplementees:['Condition non définie']}});
  const p=M.profilDeclare(d,Signals.profilDepuisStrategie);
  assert.equal(p.titre,d.title);
  assert.equal(p.executable,false);
  assert(p.manquants.some(x=>x.includes('déclenchement')||x.includes('exécution')));
  assert(p.manquants.some(x=>x.includes('obligatoire')));
  assert.deepEqual(p.nonImplementees,['Condition non définie']);
  assert.deepEqual(M.selectedProfiles(['fixture'],[d],Signals.profilDepuisStrategie)[0],p);
});
test('known market aliases never remove untranslated source requirements',()=>{
  const d=doc({actif:true,marches:['XAUUSD'],structured:{conditionsNonImplementees:['Déclencheur non pris en charge']}});
  const p=M.profilDeclare(d,Signals.profilDepuisStrategie);
  assert.equal(p.executable,false);
  assert.equal(M.compatible(p,{symbol:'XAUUSD',classe:'metaux',timeframe:'5m'}).ok,false);
  assert.deepEqual(C.marchesDeclares(d),['symbol:xauusd']);
});

test('an explicitly Deriv-only EUR/USD draft cannot be widened to other FX feeds',()=>{
  const exact='symbol:frxeurusd:deriv';
  const f=doc({actif:true,marches:[exact],moteur:{timeframes:['15m'],regles:['R9'],obligatoires:['R9'],seuilRegles:1}});
  assert.deepEqual(C.marchesDeclares(f),[exact]);
  const p=M.profilDeclare(f,Signals.profilDepuisStrategie);
  assert.equal(M.executable(p),true,p.motif);
  const valid={symbol:'frxEURUSD',provider:'deriv',classe:'forex',timeframe:'15m'};
  assert.equal(C.marcheCompatible([exact],valid),true);
  assert.equal(C.filtrerParClasse([f],valid.symbol,{provider:valid.provider}).compatibles.length,1);
  assert.equal(M.compatible(p,valid).ok,true);
  for(const patch of [{provider:'other'},{provider:undefined},{symbol:'EURUSD'},{symbol:'frxGBPUSD'},{proxy:true}]){
    assert.equal(C.marcheCompatible([exact],{...valid,...patch}),false,JSON.stringify(patch));
    assert.equal(M.compatible(p,{...valid,...patch}).ok,false,JSON.stringify(patch));
  }
  assert.equal(M.compatible(p,{...valid,timeframe:'5m'}).ok,false);
  assert.equal(C.marcheConnu('symbol:eurusd'),false);
});
