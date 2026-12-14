'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {lireSuivis}=require('../../frontend/src/pages/strategy-research-panel');
const now=Date.UTC(2026,11,14,14,30);
const p={mode:'hypothese_recherche',provider:'deriv',publication:false,ordres:false,raison:'Aucun motif',statut:'evalue',observeAt:now-1000,clotureAt:now-2000};
const ema={...p,id:'ema1',symbole:'frxEURUSD',tf:'15m'},ob={...p,id:'ob1',diagnostic:'ob5',symbole:'R_75',tf:'5m'};
const wrap=(x=ema,y=ob)=>({dernier:{at:new Date(now).toISOString(),recherche:{mode:'observation_recherche',publication:false,ordres:false,piloteImporte:x,pilotesSynthetiques:[{...ob,diagnostic:'fractal'},y]}}});
const instruments=[{symbol:'frxEURUSD',provider:'deriv'},{symbol:'R_75',provider:'deriv'}];
test('the specialist panel uses only the two intended strategy readings',()=>{
 const r=lireSuivis(wrap(),instruments,now);
 assert.deepEqual(r.map(x=>[x.spec.id,x.p.id,x.etat]),[['ema','ema1','evalue'],['ob5','ob1','evalue']]);
 assert.match(r[1].spec.limites,/Retournement.*non évalué/);
});
test('unsupported or inactive scopes and publication flags are not displayed as research',()=>{
 const r=lireSuivis(wrap({...ema,publication:true},{...ob}),[instruments[0]],now);
 assert.deepEqual(r.map(x=>x.etat),['absent','absent']);
});
test('an old or not evaluated cycle is not marked as a recent evaluation',()=>{
 const r=lireSuivis(wrap(ema,{...ob,statut:'non_evalue'}),instruments,now+3600000);
 assert.deepEqual(r.map(x=>x.etat),['ancien','non_evalue']);
});

test('EMA trace shows separate checks only for a recent supported reading',()=>{
 const {lireReglesEma}=require('../../frontend/src/pages/strategy-research-panel');
 const p={...ema,regles:{version:'ema-structure-observation-v1',structure:'range',croisement:'hausse',alignement:'non_confirme'}};
 assert.deepEqual(lireReglesEma({id:'ema'},p,'evalue'),
  ['Structure : en range','Croisement EMA 9/21 : haussier','Alignement : non confirmé']);
 for(const state of ['ancien','non_evalue','absent'])assert.equal(lireReglesEma({id:'ema'},p,state),null);
 assert.equal(lireReglesEma({id:'ob5'},p,'evalue'),null);
 assert.equal(lireReglesEma({id:'ema'},{...p,regles:{...p.regles,structure:'constructor'}},'evalue'),null);
});
