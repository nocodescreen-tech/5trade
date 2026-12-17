'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../../frontend/src/pages/quant-lab-page.js'),'utf8');
const ctx={};
vm.runInNewContext(source.replace('  const batchKey=x=>','  global.testReport=WalkForwardReport;\n  const batchKey=x=>'),ctx);
const e=(type,props,...children)=>({type,props:props||{},children});
const nodes=x=>x&&typeof x==='object'?[x,...(x.children||[]).flatMap(nodes)]:[];
const words=x=>x==null||typeof x==='boolean'?'':typeof x==='object'?(x.children||[]).map(words).join(' '):String(x);
const base={mode:'variante_recherche',instrument:{symbol:'R_75',provider:'deriv',timeframe:'5m'},data:{count:2400,requested:2400,sha256:'abc'},coverage:{train:400,test:200,validationCandles:600,validationCandlesExecuted:0,unusedTail:1400},trainingCriteria:{minTrades:20},candidates:[{id:'sr',version:'recherche-123'}],outOfSample:{n:0,rTotal:0,maxDrawdownR:0,profitFactor:null,expectancyR:null},qualificationRecherche:{statut:'non_etablie',motifs:['Moins de deux fenêtres de validation']},folds:[{selected:null,reason:'Aucun candidat admissible sur entraînement',training:[{id:'sr',n:0,rTotal:0,selectionReasons:['0 / 20 trades clôturés requis'],diagnostic:{evaluated:398,candidates:1,entries:0,rejectedAtOpen:1,duplicates:0,openRejections:{invalidRisk:0,pastFirstTarget:0,below2R:1},byReason:{'Aucune zone H1':397}}}]}],persistence:{persisted:true,id:'proof-1'}};
test('empty result is explained without inventing zero profitability; reasons and evidence remain available',()=>{
 let exported;const tree=ctx.testReport(e,base,{nameFor:()=> 'Support et résistance',exportProof:(r,id)=>{exported={r,id};}});
 const txt=words(tree);
 for(const s of ['Entraînement insuffisant','Non lancée','Non mesuré','Aucun signal ni ordre autorisé','Validation planifiée','Validation lancée','Fin non planifiée','0 / 20 trades','Gain potentiel inférieur à deux fois le risque : 1','Aucune zone H1 : 397','Preuve enregistrée','Support et résistance'])assert.ok(txt.includes(s),s);
 assert.doesNotMatch(txt,/Résultat net 0 R|Drawdown maximal 0 R/);
 assert.match(txt,/Cela ne signifie pas que toutes ces bougies ont été évaluées/);
 const btn=nodes(tree).find(x=>x.type==='button'&&words(x)==='Exporter les preuves JSON');btn.props.onClick();
 assert.equal(exported.r,base);assert.equal(exported.id,'proof-1');
 assert.ok(nodes(tree).some(x=>x.type==='details'&&words(x).includes('Détails techniques')));
});
test('positive historical metrics remain research-only and the actual validation metrics are visible',()=>{
 const r={...base,qualificationRecherche:{statut:'criteres_atteints',motifs:[]},outOfSample:{n:32,rTotal:8,profitFactor:1.5,maxDrawdownR:3,expectancyR:.25,winRate:55},folds:[{selected:{id:'sr'},training:[],validation:{n:32,rTotal:8,profitFactor:1.5,maxDrawdownR:3}}]};
 const txt=words(ctx.testReport(e,r));
 assert.match(txt,/Critères historiques atteints/);
 assert.match(txt,/Résultat net 8 R/);
 assert.match(txt,/Résultats de validation de ce cycle/);
 assert.match(txt,/Publication Non autorisée/);
 assert.match(txt,/validation indépendante/);
});
test('legacy sparse reports do not crash or infer a successful qualification',()=>{
 const txt=words(ctx.testReport(e,{data:{count:800},outOfSample:{n:0},folds:[]}));
 assert.match(txt,/Validation non documentée/);
 assert.match(txt,/Non mesuré/);
 assert.doesNotMatch(txt,/Critères historiques atteints/);
});

test('walk-forward explains that a selected exit target was unavailable',()=>{
 const r=structuredClone(base);
 r.folds[0].training[0].diagnostic.openRejections.unavailableTarget=1;
 assert.match(words(ctx.testReport(e,r)),/Objectif de sortie non disponible : 1/);
 assert.doesNotMatch(words(ctx.testReport(e,base)),/Objectif de sortie non disponible/);
});
