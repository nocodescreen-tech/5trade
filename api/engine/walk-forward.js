'use strict';

const Performance=require('./performance');
const crypto=require('node:crypto');
const {aleatoire}=require('./quantitative');

const average=values=>values.reduce((a,b)=>a+b,0)/values.length;

function blockBootstrap(trades,{iterations=2000,block=5,seed=42,riskPct=1}={}){
  const returns=Performance.exploitables(trades).map(t=>t.r);
  if(returns.length<30)return {ok:false,reason:'Au moins 30 résultats tranchés requis'};
  if(!Number.isFinite(riskPct)||riskPct<=0||riskPct>2)return {ok:false,reason:'Risque hors limites'};
  const n=returns.length;
  iterations=Math.max(100,Math.min(5000,Math.floor(iterations)||2000));
  block=Math.max(1,Math.min(n,Math.floor(block)||5));
  const random=aleatoire(seed),totals=[],drawdowns=[];
  for(let i=0;i<iterations;i++){
    let equity=1,peak=1,dd=0,j=0;
    while(j<n){
      const start=Math.floor(random()*n);
      for(let k=0;k<block&&j<n;k++,j++){
        const r=returns[(start+k)%n];
        equity=Math.max(0,equity*(1+r*riskPct/100));
        peak=Math.max(peak,equity);
        dd=Math.max(dd,1-equity/peak);
      }
    }
    totals.push((equity-1)*100);drawdowns.push(dd*100);
  }
  totals.sort((a,b)=>a-b);drawdowns.sort((a,b)=>a-b);
  const q=(xs,p)=>+xs[Math.floor((xs.length-1)*p)].toFixed(2);
  return {ok:true,method:'circular_block_bootstrap',sample:n,iterations,block,seed,riskPct,
    returnPct:{p05:q(totals,.05),median:q(totals,.5),p95:q(totals,.95)},
    maxDrawdownPct:{median:q(drawdowns,.5),p95:q(drawdowns,.95)},
    negativePathsPct:+(100*totals.filter(x=>x<0).length/iterations).toFixed(2),
    caveat:'Scénarios conditionnels aux résultats historiques, pas une probabilité de perte future.'};
}

// A result for one library fiche is distinct from the built-in model bench.
function qualificationRecherche(candidats,folds,m,{varianteFigee=false}={}){
  const c=candidats.length===1?candidats[0]:null;
  const motifs=[];
  if(!c||c.version==='snapshot-non-publie'||(!c.etatVersion&&!(varianteFigee&&/^recherche-[a-f0-9]{16}$/.test(c.version)&&/^[a-f0-9]{64}$/.test(c.sha256))))
    motifs.push('Version de la fiche non confirmée dans le registre');
  if(folds.filter(x=>x.selected?.id===c?.id&&x.trainingIntegrity===true&&x.validationIntegrity===true&&x.validation?.n>0&&!x.reason).length<2)
    motifs.push('Moins de deux fenêtres de validation avec des résultats nets');
  if(folds.some(x=>x.selected&&(x.validationIntegrity!==true||x.trainingIntegrity!==true)))motifs.push('Au moins une fenêtre sélectionnée présente un rejeu incomplet ou échantillonné');
  if(!Number.isFinite(m.n)||m.n<=0) {
    motifs.push('Aucun résultat clôturé hors échantillon : résultat net, Profit Factor et drawdown non mesurables.');
  } else {
    if(m.n<20)motifs.push('Moins de 20 résultats clôturés hors échantillon');
    if(!Number.isFinite(m.rTotal))motifs.push('Résultat net non mesurable');
    else if(m.rTotal<=0)motifs.push('Résultat net non positif');
    if(!Number.isFinite(m.profitFactor)||m.profitFactor<1.2)motifs.push('Profit Factor inférieur à 1,2 ou non mesurable');
    if(!Number.isFinite(m.maxDrawdownR)||m.maxDrawdownR>12)motifs.push('Drawdown supérieur à 12 R ou non mesurable');
  }
  return {statut:motifs.length?'non_etablie':'criteres_atteints',motifs,publicationAutorisee:false};
}

// Rolling historical selection. Candidates are frozen before the experiment.
// No overlapping validation periods, no validation data in selection, no
// position carried across folds. The backtester must return net closed trades.
async function walkForward({candles,candidates,run,train=600,test=400,minTrades=20,maxFolds=10}={}){
  if(!Array.isArray(candles)||!Array.isArray(candidates)||typeof run!=='function')throw Error('Données et moteur requis');
  if(!Number.isInteger(train)||train<100||!Number.isInteger(test)||test<100||!Number.isInteger(minTrades)||minTrades<10)throw Error('Fenêtres invalides');
  if(candidates.length<1||candidates.length>8||new Set(candidates.map(c=>c.id)).size!==candidates.length||candidates.some(c=>!c.id||c.version==null))throw Error('1 à 8 candidats distincts et versionnés requis');
  const fixed=JSON.parse(JSON.stringify(candidates));
  const fingerprints=fixed.map(p=>({id:p.id,version:p.version,...(p.etatVersion?{etatVersion:p.etatVersion}:{}),...(p.raisonVersion?{raisonVersion:p.raisonVersion}:{}),sha256:crypto.createHash('sha256').update(JSON.stringify(p)).digest('hex')}));
  // An unfinished final bar may be omitted, but never silently repair the
  // chronology or bridge an unverified candle inside historical data.
  const series=candles.slice();
  if(series.at(-1)?.closed===false)series.pop();
  if(series.some((c,i)=>!c||c.closed!==true||!Number.isSafeInteger(c.t)||c.t<0||
      ![c.o,c.h,c.l,c.c].every(v=>Number.isFinite(v)&&v>0)||
      (i&&c.t<=series[i-1].t)||c.h<Math.max(c.o,c.l,c.c)||c.l>Math.min(c.o,c.c)))throw Error('Historique invalide : bougies clôturées et chronologiques requises');
  if(series.length<train+test)return {ok:false,reason:'Historique insuffisant',folds:[]};
  const folds=[],results=[];
  const limit=Math.min(20,Math.max(1,Math.floor(maxFolds)||10));
  async function assess(window,profile){
    let r;try{r=await run(window.map(c=>({...c})),JSON.parse(JSON.stringify(profile)));}catch(e){return {metrics:Performance.metriques([]),trades:[],reason:'Rejeu échoué : '+String(e.message).slice(0,160)};}
    if(!r||r.ok===false||!Array.isArray(r.trades))return {metrics:Performance.metriques([]),trades:[],reason:r?.error||'Rejeu indisponible'};
    const resolved=r.trades.filter(t=>t&&['tp1','tp2','be','sl','expire'].includes(t.resultat));
    if(r.trades.some(t=>!t||!['tp1','tp2','be','sl','expire','ouvert'].includes(t.resultat)))return {metrics:Performance.metriques([]),trades:[],integrity:false,reason:'Résultat de trade inconnu'};
    const valid=resolved.filter(t=>Number.isFinite(t.rNet)&&t.fraisConnus===true&&Number.isFinite(t.at)&&Number.isFinite(t.clotureAt)&&t.at>=window[0].t&&t.clotureAt>t.at&&t.clotureAt<=window.at(-1).t)
      .map(t=>({r:t.rNet,at:t.at,closAt:t.clotureAt}));
    if(valid.length!==resolved.length)return {metrics:Performance.metriques([]),trades:[],reason:'Rejeu incomplet : résultats clôturés sans preuve temporelle ou frais connus'};
    const keys=new Set(valid.map(t=>JSON.stringify([t.at,t.closAt])));
    if(keys.size!==valid.length)return {metrics:Performance.metriques([]),trades:[],reason:'Rejeu incomplet : résultats potentiellement dupliqués'};
    const errors=(r.etapes||[]).filter(e=>e.erreur);
    if(errors.length){
      const groups=new Map();let omitted=0;
      for(const row of errors){
        const reason=String(row.erreur).replace(/(?:Bearer\s+|(?:token|apikey|password)\s*[:=]\s*)[^\s,;]+/gi,'[masqué]').slice(0,240);
        let group=groups.get(reason);
        if(!group){if(groups.size>=12){omitted++;continue;}group={reason,count:0,firstAt:null,lastAt:null};groups.set(reason,group);}
        group.count++;
        if(Number.isSafeInteger(row.at)){group.firstAt=group.firstAt===null?row.at:Math.min(group.firstAt,row.at);group.lastAt=group.lastAt===null?row.at:Math.max(group.lastAt,row.at);}
      }
      return {metrics:Performance.metriques([]),trades:[],integrity:false,coverage:r.coverage,diagnostic:{...r.diagnostic,engineErrors:errors.length,engineErrorReasons:[...groups.values()],omittedEngineErrors:omitted},reason:'Rejeu incomplet : '+errors.length+' erreur(s) moteur'};
    }
    const integrity=r.coverage?.pas===1&&r.coverage.skipsSampling===0&&r.coverage.unprocessed===0;
    if(!integrity)return {metrics:Performance.metriques([]),trades:[],integrity:false,coverage:r.coverage,diagnostic:r.diagnostic,reason:'Couverture du rejeu absente, incomplète ou échantillonnée'};
    return {metrics:Performance.metriques(valid),trades:valid,integrity,coverage:r.coverage,diagnostic:r.diagnostic,reason:valid.length?null:'Aucun résultat net clôturé avec frais connus'};
  }
  for(let offset=0;offset+train+test<=series.length&&folds.length<limit;offset+=test){
    const training=series.slice(offset,offset+train);
    const validation=series.slice(offset+train,offset+train+test);
    const scores=[];
    for(const p of fixed){
      const result=await assess(training,p),m=result.metrics;
      const selectionReasons=[];
      if(result.reason)selectionReasons.push(result.reason);
      if(m.n<minTrades)selectionReasons.push(m.n+' / '+minTrades+' trades clôturés requis en entraînement');
      if(m.n>0&&!(m.expectancyR>0))selectionReasons.push('Espérance nette non positive ou non mesurable');
      if(result.integrity!==true)selectionReasons.push('Intégrité du rejeu non démontrée');
      scores.push({id:p.id,version:p.version,...m,reason:result.reason||null,integrity:result.integrity===true,coverage:result.coverage,diagnostic:result.diagnostic,selectionReasons});
    }
    scores.sort((a,b)=>(b.expectancyR??-Infinity)-(a.expectancyR??-Infinity)||String(a.id).localeCompare(String(b.id)));
    const selected=scores.find(s=>s.integrity===true&&s.n>=minTrades&&s.expectancyR>0&&!s.reason);
    const fold={trainFrom:training[0].t,trainTo:training.at(-1).t,testFrom:validation[0].t,testTo:validation.at(-1).t,training:scores,selected:selected?{id:selected.id,version:selected.version}:null};
    if(selected){fold.trainingIntegrity=selected.integrity===true;const result=await assess(validation,fixed.find(p=>p.id===selected.id));fold.validationIntegrity=result.integrity===true;fold.validation=fold.validationIntegrity?result.metrics:null;fold.reason=result.reason||null;fold.coverage=result.coverage;fold.diagnostic=result.diagnostic;if(fold.validationIntegrity)results.push(...result.trades);}
    else{fold.validation=null;fold.reason='Aucun candidat admissible sur entraînement';}
    folds.push(fold);
  }
  const outOfSample=Performance.metriques(results);
  const coverage={candles:series.length,train,test,folds:folds.length,validationCandles:folds.length*test,validationCandlesExecuted:folds.filter(f=>f.selected).length*test,validationWindowsExecuted:folds.filter(f=>f.selected).length,unusedTail:Math.max(0,series.length-train-folds.length*test),failedValidation:folds.filter(f=>f.selected&&f.validationIntegrity===false).length,failedTraining:folds.filter(f=>f.training.some(t=>t.integrity!==true)).length};
  return {ok:true,method:'rolling_selection_disjoint_test',trainingCriteria:{minTrades,positiveExpectancy:true},candidates:fingerprints,folds,outOfSample,coverage,
    ...(fingerprints.length===1?{qualificationRecherche:qualificationRecherche(fingerprints,folds,outOfSample)}:{}),
    independentValidationProven:false,selectionAppliedToLive:false,
    bootstrap:blockBootstrap(results),caveat:'Chaque fenêtre est rejouée isolément, avec coûts déclarés et période de chauffe interne. Aucun avantage futur garanti.'};
}

module.exports={walkForward,blockBootstrap,qualificationRecherche};
