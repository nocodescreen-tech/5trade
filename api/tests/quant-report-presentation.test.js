'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../../frontend/src/pages/quant-lab-page.js'),'utf8');
const ctx={};
vm.runInNewContext(source.replace('  const batchKey=x=>','  global.testReport=WalkForwardReport; global.testHistoryEntry=ResearchProofHistoryEntry; global.testHistoryCount=integratedHistoryCount; global.testTimeframes=quantTimeframes;\n  const batchKey=x=>'),ctx);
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

test('saved research proof displays actual data coverage, integrity and costs rather than inferring them',()=>{
 const from=Date.parse('2026-11-01T10:00:00Z'),to=Date.parse('2026-11-03T13:00:00Z');
 const r={...structuredClone(base),mode:'fiche_exacte_recherche',publicationAutorisee:false,
  instrument:{symbol:'frxEURUSD',provider:'deriv',timeframe:'1m'},
  data:{count:790,requested:800,first:from,last:to,sha256:'base-fp',source:'archive',
   fermeturesConfirmees:[{from,to,provider:'deriv',source:'trading_times',daysSha256:'days-fp'}],trousReels:[],trousNonVerifies:[],segmentsRepares:[],etatSynchronisation:'verifie'},
  dataMtf:[{timeframe:'1h',requested:330,count:310,first:from,last:to,sha256:'h1-fp',
   fermeturesConfirmees:[],trousReels:[{from,to,reason:'Marché ouvert'}],trousNonVerifies:[],segmentsRepares:[{from,to,count:12}],etatSynchronisation:'incomplet'},
   {timeframe:'4h',optional:true,unavailable:true,reason:'Calendrier indisponible'}],
  fees:{parSymbole:{frxEURUSD:{spread:.00005,commissionPct:.001,glissement:.00001}},partMax:.15},
  bootstrap:{ok:true,sample:32,iterations:2000,block:5,returnPct:{p05:-1,median:4,p95:8},maxDrawdownPct:{median:2,p95:4},negativePathsPct:10},
  evidence:{ficheId:'sr',ficheHash:'fiche-fp',feeHash:'fee-fp'}};
 delete r.persistence;
 let exported;
 const tree=ctx.testHistoryEntry(e,{id:'saved-123',created_at:'2026-11-04T17:01:00Z',payload:r},{
   nameFor:()=> 'SMC EUR/USD',exportProof:(r,id)=>{exported={r,id};}
 });
 const txt=words(tree).replace(/[\u202f\u00a0]/g,' ');
 for(const s of ['frxEURUSD · deriv · 1m','SMC EUR/USD','2026-11-04 17:01 UTC','1m, 1h, 4h','790 bougies obtenues / 800 demandées',
   'Profondeur demandée : 330 · Réellement disponible : 310','2026-11-01 10:00 UTC','État de synchronisation : Incomplète','Fermetures normales attestées : 1','deriv / trading_times','days-fp',
   'Trous réels détectés : 1','Marché ouvert','Segments réparés : 1','12 bougies','Intervalles non vérifiés : 0','Série indisponible : Calendrier indisponible',
   '0,00005','Commission par côté','0,1 %','Glissement par exécution','0,00001 unité(s) de prix','Bootstrap par blocs','2 000 simulations','Rendement simulé P05 / médiane / P95',
   'base-fp','h1-fp','fiche-fp','fee-fp','Preuve enregistrée dans PostgreSQL · saved-123','Publication non autorisée','Moins de deux fenêtres de validation'])assert.ok(txt.includes(s),s);
 const btn=nodes(tree).find(x=>x.type==='button'&&words(x)==='Exporter JSON');btn.props.onClick();
 assert.equal(exported.r,r);assert.equal(exported.id,'saved-123');
});
test('sparse legacy saved proofs do not infer zero fees, zero holes, robustness or a valid verdict',()=>{
 const r={...structuredClone(base),publicationAutorisee:false,data:{count:800},dataMtf:[{timeframe:'1h',count:125}]};
 delete r.qualificationRecherche;
 delete r.outOfSample;
 const txt=words(ctx.testHistoryEntry(e,{id:'legacy',payload:r})).replace(/[\u202f\u00a0]/g,' ');
 for(const x of ['Verdict historique non documenté','Fermetures normales attestées : non documenté','Trous réels détectés : non documenté','Segments réparés : non documenté','Le coût n’est pas supposé nul','Résultats non documentés dans cette preuve','Non mesuré trades clôturés OOS'])assert.ok(txt.includes(x),x);
 assert.doesNotMatch(txt,/Fermetures normales attestées : 0|Trous réels détectés : 0|Critères historiques atteints|Série indisponible/);
});
test('non-research or publication-enabled record is not rendered as evidence',()=>{
 const r={...base,publicationAutorisee:true};
 const txt=words(ctx.testHistoryEntry(e,{id:'legacy',payload:r}));
 assert.match(txt,/aucun verdict affiché/);
 assert.doesNotMatch(txt,/Critères historiques atteints/);
});

test('integrated 90-day depth respects supported timeframes and the server’s bounded request size',()=>{
 assert.equal(ctx.testTimeframes['2h'],7200000);
 assert.equal(ctx.testHistoryCount('90d','2h'),1080);
 assert.equal(ctx.testHistoryCount('90d','1m'),50000);
 assert.equal(ctx.testHistoryCount('90d','30m'),4320);
 assert.equal(ctx.testHistoryCount('90d','1d'),1000);
 assert.equal(ctx.testHistoryCount('2400','2h'),2400);
 assert.equal((source.match(/Object.keys\(quantTimeframes\)\.map/g)||[]).length,1); // integrated batch stays fixed
 assert.equal(ctx.testTimeframes['1w'],undefined);
 assert.match(source,/Object.keys\(quantTimeframes\),\.\.\.\(global\.weeklyDataAvailable\?\.\(wfProvider,wfSymbol\.trim\(\)\)\?\['1w'\]:\[\]\)/);
});

test('research report distinguishes mandated volatility no-entry from a real engine error',()=>{
 const r=structuredClone(base);r.folds[0].training[0].diagnostic={evaluated:900,qualityBlocked:8,byReason:{'M1 amplitude > 8× médiane':8},engineErrors:2,engineErrorReasons:[{reason:'H1 données absentes',count:2,firstAt:Date.UTC(2026,11,23,22),lastAt:Date.UTC(2026,11,23,22,1)}]};
 const txt=words(ctx.testReport(e,r));assert.match(txt,/Clôtures bloquées par le filtre de volatilité 8/);assert.match(txt,/Erreurs moteur · 2/);assert.match(txt,/H1 données absentes · 2 erreur\(s\)/);assert.match(txt,/2026-12-23 22:00 UTC/);assert.match(txt,/Publication Non autorisée/);
});


test('research report preserves legacy digest and displays scoped canonical OHLCV window without claiming parity',()=>{
 const r=structuredClone(base),from=Date.UTC(2026,11,23,10),to=Date.UTC(2026,11,23,11);
 r.data.ohlcvProof={version:'ohlcv-closed-v1',status:'available',scope:{symbol:'R_75',provider:'deriv',timeframe:'5m'},window:{from,to,count:12},sha256:'canonical-fp',providerEvidence:{explicitRows:8,scopedRows:4,authenticityProven:false}};
 const txt=words(ctx.testReport(e,r));
 for(const x of ['SHA-256 données : abc','Empreinte OHLCV canonique (ohlcv-closed-v1) : canonical-fp','Périmètre exact : R_75 · deriv · 5m','2026-12-23 10:00 UTC','2026-12-23 11:00 UTC (fin exclusive) · 12 bougies','Comparer uniquement les mêmes fenêtres','Fournisseur explicite sur 8 bougies ; issu du périmètre sur 4','Aucune authentification indépendante','pas une validation de la parité'])assert.ok(txt.includes(x),x);
 assert.match(words(ctx.testReport(e,base)),/Empreinte OHLCV canonique : Non documentée/);
});


test('specialist proof displays exact replay and warm-up windows and no invented synchronization',()=>{
 const r=structuredClone(base),from=Date.UTC(2026,11,23,10),to=from+10000*300000;
 r.data={...r.data,count:10000,requested:10000,sha256:'replay-sha',from,to,etatSynchronisation:'continuite_interne_verifiee',raisonSynchronisation:'Continuité interne observée uniquement.',requestedComplete:true,observedWindow:{scope:'interieur_de_la_serie_fournie'},trousReels:[],fermeturesConfirmees:null,segmentsRepares:null};
 r.dataMtf=[{...r.data,timeframe:'5m',count:10090,requested:10090,from:from-90*300000,sha256:'warmup-sha'}];
 r.evidence={ohlcvManifest:{version:'specialist-replay-inputs-v1',sha256:'manifest-sha'}};
 const txt=words(ctx.testReport(e,r)).replace(/[\u202f\u00a0]/g,' ');
 for(const x of ['Fenêtre de rejeu','Série de déclenchement (avec chauffe)','10 000','10 090','Continuité interne observée (pas une synchronisation)','Hors fenêtre : inconnu','Fermetures normales attestées : non documenté','Segments réparés : non documenté','manifest-sha'])assert.ok(txt.includes(x),x);
 assert.doesNotMatch(txt,/Fermetures normales attestées : 0|Segments réparés : 0|Résultat net 0 R/);
});

test('Archive failure displays requested scope and request id even when the proxy strips JSON',()=>{
 const c={};vm.runInNewContext(source.replace('  async function batchRequest(api,path,body){','  global.testArchiveSyncError=archiveSyncError;\n  async function batchRequest(api,path,body){'),c);
 const scope={symbol:'frxXAUUSD',provider:'deriv',tf:'5m',requested:25920};
 const fallback=c.testArchiveSyncError({status:502,headers:{get:()=> 'req-502'}},{},scope);
 assert.match(fallback,/HTTP 502/);assert.match(fallback,/frxXAUUSD \/ deriv \/ 5m \/ 25920 bougies/);assert.match(fallback,/Réf. req-502/);
 const provider=c.testArchiveSyncError({status:422},{error:'Fournisseur refusé',vendorStatus:451,requestId:'req-provider'},scope);
 assert.match(provider,/Fournisseur refusé/);assert.match(provider,/Fournisseur HTTP 451/);assert.match(provider,/Réf. req-provider/);
 const detailed=c.testArchiveSyncError({status:422},{error:'Historique MTF non fiable',historyQuality:{timeframe:'1h',requested:415,count:415,trousNonVerifies:[{from:Date.UTC(2026,11,24,23),to:Date.UTC(2026,11,28),reason:'2026-12-25 : horaires contradictoires dans les reçus PostgreSQL'}],trousReels:[],segmentsRepares:[]}},scope);
 assert.match(detailed,/2026-12-24 23:00 UTC → 2026-12-28 00:00 UTC/);assert.match(detailed,/2026-12-25 : horaires contradictoires/);
});
test('new specialist plan explains duration and limited scope without retroactively relabeling old proofs',()=>{
 const r=structuredClone(base);
 r.evidence={windowPlan:{version:'specialist-mtf-depth-v2',mode:'limited_research',trainHours:100,testHours:50,trainH4Equivalent:25}};
 r.coverage.train=1200;r.coverage.test=600;
 const txt=words(ctx.testReport(e,r));
 for(const term of ['specialist-mtf-depth-v2','100 h d’entraînement (25 périodes H4)','50 h de validation','Diagnostic limité : pas le protocole de 30 jours.','au moins 20 trades'])assert.ok(txt.includes(term),term);
 assert.doesNotMatch(words(ctx.testReport(e,base)),/specialist-mtf-depth-v2/);
});
