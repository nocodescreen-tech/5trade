'use strict';

const SR = require('./strategies-research');
const Frais = require('../core/frais');
const Quant = require('./quantitative');
const WF = require('./walk-forward');
const { TF_MS } = require('../sources/market');
const STRICT_CRITERIA = Object.freeze({minTotalCandles:1000,oosRatio:0.4,minTrades:20,minNetR:0,minProfitFactor:1.2,maxDrawdownR:12});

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
  const lastPrice = clean[clean.length - 1].c;
  const f = Frais.fraisPour(symbol, lastPrice, fees);
  if (!f.connu) {
    return { ok: false, reason: `Frais inconnus pour ${symbol}`, leaderboard: [] };
  }

  const coutPrix = (f.spread || 0) + (f.glissement || 0) + (f.commissionPct || 0) * 2 * lastPrice;
  const split = Math.floor(clean.length * (1 - STRICT_CRITERIA.oosRatio));
  const oos = clean.slice(split);

  if(clean.some((b,i)=>b.t+TF_MS[tf]>Date.now()||(i>0&&(b.t<=clean[i-1].t||(b.t-clean[i-1].t)%TF_MS[tf]!==0)))) return {ok:false,reason:'Historique futur, répété ou mal aligné',leaderboard:[]};
  const exitModes = modes || Object.values(SR.MODE_SORTIE);
  const evidence={requestedCandles:nombre,totalCandles:clean.length,coverageDays:(clean.at(-1).t+TF_MS[tf]-clean[0].t)/86400000,mode:'recherche_seulement',publicationAutorisee:false,empreinte:SR.identity(clean),oosEmpreinte:SR.identity(oos),oosDebut:oos[0].t,oosFin:oos.at(-1).t+TF_MS[tf]};
  const leaderboard = [];

  for (const s of SR.strategies.filter(s=>!Array.isArray(strategyIds)||!strategyIds.length||strategyIds.includes(s.id))) {
    for (const modeSortie of exitModes) {
      const r = SR.replay(oos, s.id, {
        step: TF_MS[tf],
        coutPrix,
        modeSortie
      });
      const m = r.metriques || {};
      const reasons = [];
      if ((r.clotures || 0) < STRICT_CRITERIA.minTrades) reasons.push(`trades ${r.clotures || 0} < ${STRICT_CRITERIA.minTrades}`);
      if (m.netR == null || m.netR <= STRICT_CRITERIA.minNetR) reasons.push(`netR <= ${STRICT_CRITERIA.minNetR}`);
      if (m.profitFactor == null || m.profitFactor < STRICT_CRITERIA.minProfitFactor) reasons.push(`PF < ${STRICT_CRITERIA.minProfitFactor}`);
      if (m.drawdownR == null || m.drawdownR > STRICT_CRITERIA.maxDrawdownR) reasons.push(`DD_R > ${STRICT_CRITERIA.maxDrawdownR}`);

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
      leaderboard.push({
        chronological,
        robustness:{monteCarlo,bootstrap,stress,publicationAutorisee:false},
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

  return {
    ok: true,
    ...evidence,
    criteria: STRICT_CRITERIA,
    testedVariants: leaderboard.length,
    qualifiedCount: leaderboard.filter((x) => x.verdict === 'QUALIFIED').length,
    leaderboard
  };
}

module.exports = { runOosBacktestLoop, STRICT_CRITERIA };
