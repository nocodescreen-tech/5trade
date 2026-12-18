'use strict';

const SR = require('./strategies-research');
const Frais = require('../core/frais');
const Quant = require('./quantitative');
const WF = require('./walk-forward');
const { TF_MS } = require('../sources/market');
const STRICT_CRITERIA = Object.freeze({minTotalCandles:1000,oosRatio:0.4,minTrades:20,minNetR:0,minProfitFactor:1.2,maxDrawdownR:12});

// Select independently within each model family, using only the prior training window.
function rollingSelection(clean,{step,symbol,fees,strategy,exitModes,allowReopenOffset=false}){
  const test=Math.floor(clean.length/5),train=test*2;
  const folds=[],observations=[];
  if(test<SR.CONFIG.chauffe+2)return {method:'rolling_selection',folds,publicationAutorisee:false,independentValidationProven:false};
  for(let offset=0;offset+train+test<=clean.length;offset+=test){
    const a=clean.slice(offset,offset+train),b=clean.slice(offset+train,offset+train+test);
    // Price-dependent fees are estimated at the end of training, not on future validation prices.
    const price=a.at(-1).c,f=Frais.fraisPour(symbol,price,fees);
    if(!f.connu)throw Error('Frais inconnus pour fenêtre chronologique');
    const coutPrix=(f.spread||0)+(f.glissement||0)+2*(f.commissionPct||0)*price;
    const scores=exitModes.map(modeSortie=>{
      const r=SR.replay(a,strategy.id,{step,coutPrix,modeSortie,allowReopenOffset});
      return {modeSortie,trades:r.clotures,...r.metriques,interrupted:r.gapPositions+r.gapEntrees,invalid:r.plansRefuses};
    }).sort((x,y)=>(y.esperanceR??-Infinity)-(x.esperanceR??-Infinity)||x.modeSortie.localeCompare(y.modeSortie));
    const winner=scores.find(x=>x.trades>=20&&x.netR>0&&x.profitFactor>=1.2&&x.drawdownR<=12&&x.interrupted===0&&x.invalid===0);
    const fold={trainFrom:a[0].t,trainTo:a.at(-1).t+step,testFrom:b[0].t,testTo:b.at(-1).t+step,trainHash:SR.identity(a),testHash:SR.identity(b),coutPrix,scores,selected:winner?.modeSortie??null,validation:null};
    if(winner){
      const r=SR.replay(b,strategy.id,{step,coutPrix,modeSortie:winner.modeSortie,allowReopenOffset});
      fold.validation={trades:r.clotures,...r.metriques,interrupted:r.gapPositions+r.gapEntrees,invalid:r.plansRefuses,unresolved:r.suspens};
      if(!fold.validation.interrupted&&!fold.validation.invalid)observations.push(...r.trades.map(t=>({r:t.netR,at:t.entreeAt,closAt:t.sortieAt})));
    }
    folds.push(fold);
  }
  return {strategyId:strategy.id,version:strategy.version,method:'rolling_selection_disjoint_test',folds,
    outOfSample:require('./performance').metriques(observations),publicationAutorisee:false,independentValidationProven:false,
    caveat:'Sélection du mode de sortie sur entraînement uniquement ; fenêtres de validation disjointes, historique déjà accessible à la recherche.'};
}

function runOosBacktestLoop({ provider = 'deriv', symbol, tf = '15m', candles, feesConfig, strategyIds, modes, nombre = 2400 } = {}) {
  if (!symbol || !Object.hasOwn(TF_MS, tf)) {
    throw Error('Symbole et unité de temps valides requis');
  }
  if (!['deriv','yahoo','binance'].includes(provider)) throw Error('Fournisseur invalide');
  if (Array.isArray(candles) && candles.some(c=>c?.provider && c.provider!==provider)) return {ok:false,reason:'Historique hors fournisseur',leaderboard:[]};
  if(!Number.isInteger(nombre)||nombre<1000||nombre>SR.MAX_REPLAY_CANDLES)throw Error('Nombre de bougies invalide (1000–50000)');
  const clean = (Array.isArray(candles) ? candles : [])
    .filter((c) => c && c.closed === true && Number.isFinite(c.t) && [c.o, c.h, c.l, c.c].every(Number.isFinite))
    .sort((a, b) => a.t - b.t)
    .slice(-nombre);

  if (clean.length < STRICT_CRITERIA.minTotalCandles) {
    return {
      ok: false,
      reason: `Historique insuffisant (${clean.length} < ${STRICT_CRITERIA.minTotalCandles} bougies)`,
      leaderboard: []
    };
  }

  const fees = feesConfig || Frais.configuration();
  const split = Math.floor(clean.length * (1 - STRICT_CRITERIA.oosRatio));
  const lastPrice = clean[split-1].c; // fixed cost estimate available before OOS
  const f = Frais.fraisPour(symbol, lastPrice, fees);
  if (!f.connu) {
    return { ok: false, reason: `Frais inconnus pour ${symbol}`, leaderboard: [] };
  }

  const coutPrix = (f.spread || 0) + (f.glissement || 0) + (f.commissionPct || 0) * 2 * lastPrice;
  const oos = clean.slice(split);

  const continuousSynthetic=provider==='deriv'&&/^(R_\d+|1HZ\d+V|BOOM\d+|CRASH\d+|JD\d+)$/i.test(symbol);
  const misaligned=clean.some((b,i)=>{
    if(b.t+TF_MS[tf]>Date.now())return true;
    if(i===0)return false;
    const dt=b.t-clean[i-1].t;
    if(dt<=0||dt<TF_MS[tf])return true;
    return (continuousSynthetic||dt<=TF_MS[tf])&&dt%TF_MS[tf]!==0;
  });
  if(misaligned) return {ok:false,reason:'Historique futur, répété ou mal aligné',leaderboard:[]};
  const exitModes = modes || Object.values(SR.MODE_SORTIE);
  const quality={requestedComplete:clean.length>=nombre,missingRequested:Math.max(0,nombre-clean.length),
    gapCount:clean.filter((b,i)=>i>0&&b.t-clean[i-1].t!==TF_MS[tf]).length,
    oosGapCount:oos.filter((b,i)=>i>0&&b.t-oos[i-1].t!==TF_MS[tf]).length,
    costReferenceAt:clean[split-1].t+TF_MS[tf]};
  const evidence={requestedCandles:nombre,totalCandles:clean.length,coverageDays:(clean.at(-1).t+TF_MS[tf]-clean[0].t)/86400000,mode:'recherche_seulement',publicationAutorisee:false,empreinte:SR.identity(clean),oosEmpreinte:SR.identity(oos),oosDebut:oos[0].t,oosFin:oos.at(-1).t+TF_MS[tf]};
  const leaderboard = [];
  const rolling=[];

  for (const s of SR.strategies.filter(s=>!Array.isArray(strategyIds)||!strategyIds.length||strategyIds.includes(s.id))) {
    rolling.push(rollingSelection(clean,{step:TF_MS[tf],symbol,fees,strategy:s,exitModes,allowReopenOffset:!continuousSynthetic}));
    for (const modeSortie of exitModes) {
      const r = SR.replay(oos, s.id, {
        step: TF_MS[tf],
        allowReopenOffset: !continuousSynthetic,
        coutPrix,
        modeSortie
      });
      const m = r.metriques || {};
      const reasons = [];
      if ((r.clotures || 0) < STRICT_CRITERIA.minTrades) reasons.push(`trades ${r.clotures || 0} < ${STRICT_CRITERIA.minTrades}`);
      if (m.netR == null || m.netR <= STRICT_CRITERIA.minNetR) reasons.push(`netR <= ${STRICT_CRITERIA.minNetR}`);
      if (m.profitFactor == null || m.profitFactor < STRICT_CRITERIA.minProfitFactor) reasons.push(`PF < ${STRICT_CRITERIA.minProfitFactor}`);
      if (m.drawdownR == null || m.drawdownR > STRICT_CRITERIA.maxDrawdownR) reasons.push(`DD_R > ${STRICT_CRITERIA.maxDrawdownR}`);

      if(nombre>2400&&!quality.requestedComplete)reasons.push('Historique étendu demandé mais incomplet');
      if(continuousSynthetic&&quality.oosGapCount>0)reasons.push('Trous historiques sur un marché synthétique continu');
      if(r.gapPositions>0) reasons.push('positions interrompues par des trous historiques');
      if(r.gapEntrees>0) reasons.push('entrées interrompues par des trous historiques');
      if(r.plansRefuses>0) reasons.push('plans invalides');
      // Reuse the measured trades, never the aggregate or invented outcomes.
      const observations=r.trades.map(t=>({r:t.netR,at:t.entreeAt,closAt:t.sortieAt}));
      const monteCarlo=Quant.monteCarlo(observations,{iterations:500,graine:42});
      const bootstrap=WF.blockBootstrap(observations,{iterations:500,seed:42});
      // Full replay under higher costs: targets and outcomes can change.
      const stress=[1.25,1.5,2].map(factor=>{
        const cost=coutPrix*factor;
        const s=SR.replay(oos,r.id,{step:TF_MS[tf],coutPrix:cost,modeSortie});
        return {factor,coutPrix:cost,trades:s.clotures,netR:s.metriques.netR,profitFactor:s.metriques.profitFactor,drawdownR:s.metriques.drawdownR,gapPositions:s.gapPositions,gapEntrees:s.gapEntrees,suspens:s.suspens};
      });
      // Fixed-rule chronological validation, not optimization on the OOS period.
      // Three disjoint windows; each replay starts flat with its own warm-up.
      const windows=[];
      const count=3, width=Math.floor(oos.length/count);
      if(width>=SR.CONFIG.chauffe+2){
        for(let i=0;i<count;i++){
          const bars=oos.slice(i*width,i===count-1?oos.length:(i+1)*width);
          const z=SR.replay(bars,r.id,{step:TF_MS[tf],coutPrix,modeSortie});
          windows.push({from:bars[0].t,to:bars.at(-1).t+TF_MS[tf],sha256:SR.identity(bars),candles:bars.length,trades:z.clotures,netR:z.metriques.netR,profitFactor:z.metriques.profitFactor,drawdownR:z.metriques.drawdownR,interrupted:z.gapPositions+z.gapEntrees,unresolved:z.suspens,invalid:z.plansRefuses});
        }
      }
      const chronological={method:'fixed_rule_disjoint_oos_windows',windows,positiveWindows:windows.filter(w=>w.netR>0).length,
        sufficient:windows.length===count&&windows.every(w=>w.trades>=10&&w.interrupted===0&&w.invalid===0),
        independentValidationProven:false,publicationAutorisee:false,
        caveat:'Diagnostic de stabilité sur le même historique OOS, ni sélection entraînée ni validation indépendante.'};
      // One-factor sensitivity around the frozen baseline, never select a new value from OOS.
      const sensitivity=[1.25,1.75].map(stopAtr=>{
        const s=SR.replay(oos,r.id,{step:TF_MS[tf],coutPrix,modeSortie,stopAtr});
        return {stopAtr,trades:s.clotures,...s.metriques,interrupted:s.gapPositions+s.gapEntrees,invalid:s.plansRefuses,unresolved:s.suspens};
      });
      const stressPassed=stress.filter(x=>x.trades>=20&&x.netR>0&&x.profitFactor>=1.2&&x.drawdownR!=null&&x.drawdownR<=12&&!x.gapPositions&&!x.gapEntrees).length;
      const robustnessReasons=[];
      if(reasons.length)robustnessReasons.push('Critères OOS non atteints');
      if(!quality.requestedComplete)robustnessReasons.push('Profondeur historique demandée non atteinte');
      if(!chronological.sufficient||chronological.positiveWindows!==count)robustnessReasons.push('Stabilité des trois fenêtres non démontrée');
      if(stressPassed!==stress.length)robustnessReasons.push('Résistance aux trois majorations de coûts non démontrée');
      if(!bootstrap.ok||!monteCarlo.ok)robustnessReasons.push('Échantillon de robustesse insuffisant');
      if(r.suspens)robustnessReasons.push('Transactions ou entrées en suspens en fin de période');
      leaderboard.push({
        quality,
        robustnessAssessment:{status:robustnessReasons.length?'NOT_ESTABLISHED':'HISTORICAL_CHECKS_PASSED',reasons:robustnessReasons,stressPassed,publicationAutorisee:false},
        chronological,
        robustness:{monteCarlo,bootstrap,stress,sensitivity:{baseline:SR.CONFIG.stopAtr,variants:sensitivity,selectionApplied:false},publicationAutorisee:false},
        ...evidence,version:s.version,diagnostics:{gapPositions:r.gapPositions,gapEntrees:r.gapEntrees,plansRefuses:r.plansRefuses,stopsAmbigus:r.stopsAmbigus,suspens:r.suspens},
        strategyId: s.id,
        modeSortie,
        provider,
        symbol,
        tf,
        totalCandles: clean.length,
        oosCandles: oos.length,
        coutPrix: +coutPrix.toFixed(6),
        trades: r.clotures || 0,
        winRate: m.winRate != null ? +m.winRate.toFixed(4) : null,
        netR: m.netR != null ? +m.netR.toFixed(3) : null,
        profitFactor: m.profitFactor != null ? +m.profitFactor.toFixed(3) : null,
        drawdownR: m.drawdownR != null ? +m.drawdownR.toFixed(3) : null,
        verdict: reasons.length === 0 ? 'QUALIFIED' : 'NO-GO',
        reasons
      });
    }
  }

  leaderboard.sort((a, b) => {
    if (a.verdict !== b.verdict) return a.verdict === 'QUALIFIED' ? -1 : 1;
    return (b.netR ?? -999) - (a.netR ?? -999);
  });

  const robustnessRanking=leaderboard.slice().sort((a,b)=>
    Number(b.robustnessAssessment.status==='HISTORICAL_CHECKS_PASSED')-Number(a.robustnessAssessment.status==='HISTORICAL_CHECKS_PASSED')||
    Number(b.verdict==='QUALIFIED')-Number(a.verdict==='QUALIFIED')||
    b.chronological.positiveWindows-a.chronological.positiveWindows||
    b.robustnessAssessment.stressPassed-a.robustnessAssessment.stressPassed||
    (a.robustness.monteCarlo.drawdown95??Infinity)-(b.robustness.monteCarlo.drawdown95??Infinity)||
    (b.netR??-Infinity)-(a.netR??-Infinity)
  ).map(x=>({strategyId:x.strategyId,modeSortie:x.modeSortie,...x.robustnessAssessment}));
  return {
    ok: true,
    ...evidence,quality,robustnessRanking,
    criteria: STRICT_CRITERIA,
    testedVariants: leaderboard.length,
    qualifiedCount: leaderboard.filter((x) => x.verdict === 'QUALIFIED').length,
    rolling,
    leaderboard
  };
}

module.exports = { runOosBacktestLoop, STRICT_CRITERIA };
