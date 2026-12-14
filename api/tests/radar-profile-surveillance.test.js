'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {summarize,uniqueTitle}=require('../delivery/profile-surveillance-cycle');
const {ficheCoverage}=require('../../frontend/src/pages/market-radar-page');
const {lireBlocages}=require('../../frontend/src/pages/strategy-research-panel');
const at=Date.UTC(2026,11,14,16,0,20);
const instruments=[{symbol:'frxEURUSD',provider:'deriv'},{symbol:'R_75',provider:'deriv'}];
const diagnostics=[{id:'a',titre:'EMA',executable:false,manquants:['Marché à compléter']},
 {id:'b',titre:'Fractal',executable:false,manquants:['Sortie à vérifier']},
 {id:'c',titre:'OB 5 étoiles',executable:false,manquants:['Retournement non couvert']}];
const base={mode:'hypothese_recherche',statut:'evalue',publication:false,ordres:false,
 provider:'deriv',raison:'Pas de motif',clotureAt:at-20000,observeAt:at-1000};
const ema={...base,id:'a',symbole:'frxEURUSD',tf:'15m'};
const s=(id,diagnostic)=>({...base,id,diagnostic,symbole:'R_75',tf:'5m'});
const research={mode:'observation_recherche',publication:false,ordres:false,piloteImporte:ema,
 pilotesSynthetiques:[s('b','fractal'),s('c','ob5')]};

test('all three actual specialist observations remain distinct from zero classified profiles',()=>{
 const read=summarize(diagnostics,research,instruments,at);
 assert.equal(read.suiviesSurClotures,3);
 assert.equal(read.admissiblesClassement,0);
 assert.equal(read.publication,false);
 assert.equal(read.ordres,false);
 assert.deepEqual(ficheCoverage({at:new Date(at).toISOString(),surveillanceFiches:read},at),
   {total:3,classement:0,technique:3,recent:true});
 assert.equal(lireBlocages({dernier:{surveillanceFiches:read}}).length,3);
 assert.equal(ficheCoverage({at:new Date(at).toISOString(),surveillanceFiches:read},at+1800000).recent,false);
});

test('stale, absent, forged scope, disabled instrument or duplicate cannot be counted',()=>{
 for(const changed of [{...ema,clotureAt:at-900000},{...ema,provider:'proxy'},{...ema,symbole:'XAUUSD'},
  {...ema,statut:'non_evalue'},{...ema,id:'wrong'},{...ema,publication:true}]){
  assert.equal(summarize(diagnostics,{...research,piloteImporte:changed},instruments,at).suiviesSurClotures,2);
 }
 assert.equal(summarize(diagnostics,{...research,pilotesSynthetiques:[...research.pilotesSynthetiques,s('b','fractal')]},
  instruments,at).suiviesSurClotures,2);
 assert.equal(summarize(diagnostics,research,[instruments[0]],at).suiviesSurClotures,1);
 assert.equal(summarize(diagnostics,{...research,ordres:true},instruments,at),null);
});

test('duplicating a strategy title cannot bind the specialist rule to the wrong fiche',()=>{
 const a={id:'a',titre:'Stratégie Test',etatBibliotheque:'active_a_verifier'};
 const b={id:'b',titre:'Stratégie Test',etatBibliotheque:'active'};
 assert.equal(uniqueTitle([a],'strategie test'),a);
 assert.equal(uniqueTitle([a,b],'strategie test'),null);
 assert.equal(uniqueTitle([a,{...b,etatBibliotheque:'desactivee'}],'strategie test'),a);
});
