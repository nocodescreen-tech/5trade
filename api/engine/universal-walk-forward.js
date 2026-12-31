'use strict';

/**
 * 5Trade Universal Walk-Forward Runner.
 * Runs ANY present or future strategy through AdaptiveCompiler + the 28 built-in
 * OperatorRegistry operators, with chronological Walk-Forward windows and real
 * instrument fees — eliminating the need to write per-strategy *-research.js files.
 */
const crypto = require('node:crypto');
const { AdaptiveCompiler } = require('./adaptive-compiler');
const WF = require('./walk-forward');
const Contracts=require('../strategy-engine/strategy-contract');
const Frais = require('../core/frais');

const { TF_MS } = require('../core/timeframes');
const ENGINE_ID = 'universal-adaptive-walk-forward-v1';
const TIMEFRAME_MISMATCH = 'WALK_FORWARD_TIMEFRAME_MISMATCH';
const TIMEFRAME_UNSUPPORTED = 'WALK_FORWARD_TIMEFRAME_UNSUPPORTED';
const hash = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');

function normalizeTf(tf) {
  const s = String(tf || '').trim().toLowerCase();
  if (Object.hasOwn(TF_MS, s)) return s;
  const m = /^([mhd])(\d+)$/.exec(s);
  if (m) {
    const mapped = `${m[2]}${m[1]}`;
    if (Object.hasOwn(TF_MS, mapped)) return mapped;
  }
  return null;
}

function compilerPour(doc, { provider = '' } = {}) {
  const compiler = new AdaptiveCompiler();
  return { compiler, compiled: compiler.compile(doc, { provider }) };
}

function motifDeclenchement(plan, tf) {
  const declared = plan.timeframeProfile?.roles?.trigger;
  const trigger = normalizeTf(declared);
  const requested = normalizeTf(tf);
  if (trigger && requested && trigger === requested) return null;
  return `Unité de déclenchement de la fiche : ${declared || 'non définie'} (reçu : ${tf || 'non renseignée'}).`;
}

// Include every required unit of the original profile as well as every compiled
// operator. Never silently discard an unsupported higher unit before replay.
function unitsForPlan(plan, provider) {
  const {checkProviderTfSupport}=require('../strategy-engine/strategy-contract');
  const values=[...(plan?.timeframeProfile?.required || []),plan?.timeframeProfile?.roles?.trigger,
    ...(plan?.stages || []).map(s=>s.timeframe)];
  const missing=values.filter(x=>!x||!normalizeTf(x)||!checkProviderTfSupport(x,provider).supported);
  const requiredUnits=[...new Set(values.map(normalizeTf).filter(Boolean))];
  const motif=missing.length?'Unités requises indisponibles pour le rejeu universel sur '+(provider||'ce fournisseur')+' : '+[...new Set(missing.map(x=>x||'non déclarée'))].join(', ')+'.':null;
  return {requiredUnits,motif};
}

function marketBlock(doc,symbol,provider){
 const declared=Contracts.marchesDeclares(doc);
 if(!declared.length)return doc.source==='decrite'?'Marchés non déclarés dans la fiche.':null;
 return Contracts.filtrerParClasse([doc],symbol,{provider}).compatibles.length?null:'Instrument ou fournisseur non couvert par la fiche.';
}
function unavailable(doc,motif,compiled=null,code='WALK_FORWARD_COMPILATION_BLOCKED'){
 return {id:doc.id,titre:doc.title||doc.id,eligible:false,universal:true,motif,code,
  blocages:[...new Set([...(compiled?.plan?.contractErrors||[]),...(compiled?.plan?.unresolvedConditions||[]).map(x=>x.reason),motif])],
  conditionsNonImplementees:doc.structured?.conditionsNonImplementees||[],reviewBlockers:doc.knowledgeReview?.blocages||[]};
}
function decrire(doc, { symbol = '', provider = '', tf = '' } = {}) {
  if (!doc?.id || (doc.type && doc.type !== 'strategy') || (doc.actif === false&&(doc.activationManuelle===true||doc.source!=='decrite'))) return null;
  if(doc.sourceAnalysis?.extractionMode==='sections_source_non_compilees')return null;
  const market=marketBlock(doc,symbol,provider);
  if(market)return unavailable(doc,market,null,'WALK_FORWARD_MARKET_MISMATCH');
  const { compiled } = compilerPour(doc, { provider });
  if (!compiled.plan?.stages?.length) return unavailable(doc,'Aucun opérateur exécutable reconnu dans la source.',compiled);
  const units=unitsForPlan(compiled.plan,provider);
  if(!compiled.researchExecutable&&!units.motif){
    const raisons=[...new Set([...(compiled.plan?.contractErrors||[]),...(compiled.plan?.unresolvedConditions||[]).map(x=>x.reason)].filter(Boolean))];
    const motifBlocage=raisons.length?`Compilation recherche bloquée : ${raisons.join(' · ')}`:'Compilation recherche bloquée : consulter les conditions non couvertes.';
    return unavailable(doc,motifBlocage,compiled);
  }
  const triggerMismatch=motifDeclenchement(compiled.plan,tf);
  const motif=units.motif||triggerMismatch;
  const requiredUnits=units.requiredUnits;
  return {
    id: doc.id,
    titre: doc.title || doc.id,
    eligible: !motif,
    universal: true,
    motif,
    ...(motif?{code:units.motif?TIMEFRAME_UNSUPPORTED:TIMEFRAME_MISMATCH,...(!units.motif&&triggerMismatch?{suggestedTriggerTf:normalizeTf(compiled.plan.timeframeProfile?.roles?.trigger)}:{})}:{}),
    preparation: {
      id: ENGINE_ID,
      resume: `Moteur universel (${compiled.plan.stages.length} opérateurs : ${compiled.plan.stages.map((s) => s.operatorId).join(' → ')}).`
    },
    requiredUnits,
    planHash: compiled.plan.planHash,
    liaison: {
      mode: 'variante_recherche',
      famille: 'universal',
      rechercheDisponible: true,
      qualificationExacte: false,
      publicationAutorisee: false,
      ordresAutorises: false,
      ficheSha256: hash([doc.id, doc.title, doc.content]),
      preparationVersion: ENGINE_ID,
      endpoint: '/backtest/walk-forward/universal',
      manquantsExact: compiled.plan.researchHypotheses || []
    }
  };
}

function avancerPosition(position, bar) {
  const { side, stop, tp1, tp2, entree, risk } = position;
  const stopOuverture = (bar.o - stop) * side <= 0;
  const toucheStop = side === 1 ? bar.l <= stop : bar.h >= stop;
  const net = (px) => ((px - entree) * side) / risk;
  if (stopOuverture || toucheStop) {
    position.gross += position.reste * net(stopOuverture ? bar.o : stop);
    position.reste = 0;
    return 'sl';
  }
  const hitTp2 = side === 1 ? bar.h >= tp2 : bar.l <= tp2;
  const hitTp1 = side === 1 ? bar.h >= tp1 : bar.l <= tp1;
  if (!position.tp1Pris && hitTp1) {
    position.tp1Pris = true;
    position.gross += 0.5 * net(tp1);
    position.reste -= 0.5;
  }
  if (hitTp2 && position.reste > 0) {
    position.gross += position.reste * net(tp2);
    position.reste = 0;
    return 'tp2';
  }
  return null;
}

function rejouerFenetre(windowBars, seriesByTf, compiledPlan, compiler, { symbol, provider, tf, fees, pas = 1 }) {
  const step = TF_MS[tf];
  const trades = [];
  const diagnostic = {
    evaluated: 0, candidates: 0, entries: 0, rejectedAtOpen: 0, blockedByPosition: 0,
    byReason: {}
  };
  let skipsSampling=0;
  let ouverte = null;
  let enAttente = null;

  const fermer = (bar, resultat) => {
    const f = Frais.coutEnR(symbol, ouverte.entree, ouverte.risk, fees);
    trades.push({
      at: ouverte.at,
      clotureAt: bar.t + step,
      resultat,
      rNet: ouverte.gross - f.enR,
      fraisConnus: f.connu
    });
    ouverte = null;
  };

  for (let i = 0; i < windowBars.length - 1; i++) {
    const bar = windowBars[i];
    if (enAttente) {
      const side = enAttente.direction === 'BULLISH' ? 1 : -1;
      const entree = bar.o;
      const risk = side * (entree - enAttente.invalidation);
      if (risk > 0 && (enAttente.tp1 - entree) * side > 0 && (enAttente.tp2 - entree) * side > 0) {
        ouverte = {
          at: bar.t, side, entree, risk,
          stop: enAttente.invalidation, tp1: enAttente.tp1, tp2: enAttente.tp2,
          gross: 0, reste: 1, tp1Pris: false
        };
        diagnostic.entries++;
      } else {
        diagnostic.rejectedAtOpen++;
      }
      enAttente = null;
    }

    if (ouverte) {
      const res = avancerPosition(ouverte, bar);
      if (res) fermer(bar, res);
    }

    if (i === windowBars.length - 2 && ouverte) {
      const { gross, reste, entree, risk, side } = ouverte;
      ouverte.gross = gross + reste * ((bar.c - entree) * side) / risk;
      fermer(bar, 'expire');
    }

    if (i < 50 || i >= windowBars.length - 2) continue;
    if (ouverte) {
      diagnostic.blockedByPosition++;
      continue;
    }
    if(i % pas !== 0){skipsSampling++;continue;}

    const nowMs = bar.t + step;
    const evaluation = compiler.evaluate(compiledPlan, { seriesByTf, symbol, provider, nowMs });
    diagnostic.evaluated++;
    if (evaluation.confirmed) {
      diagnostic.candidates++;
      enAttente = evaluation;
    } else {
      const reason = evaluation.reason || evaluation.status || 'Condition non satisfaite';
      diagnostic.byReason[reason] = (diagnostic.byReason[reason] || 0) + 1;
    }
  }

  const eligible=Math.max(0,windowBars.length-52);
  return {trades,diagnostic,coverage:{pas,skipsSampling,eligible,evaluated:diagnostic.evaluated,skipsPosition:diagnostic.blockedByPosition,unprocessed:eligible-diagnostic.evaluated-diagnostic.blockedByPosition}};
}

async function executer({ doc, candles, seriesByTf = {}, symbol, provider, tf, fees, train, test, maxFolds = 3, pas = 1 }) {
  if(doc?.actif===false&&(doc.activationManuelle===true||doc.source!=='decrite'))throw Error('Stratégie désactivée manuellement.');
  const market=marketBlock(doc,symbol,provider);
  if(market)throw Object.assign(Error(market),{status:422,code:'WALK_FORWARD_MARKET_MISMATCH'});
  if(doc?.sourceAnalysis?.extractionMode==='sections_source_non_compilees')throw Error('Source importée, règles non compilées.');
  const { compiler, compiled } = compilerPour(doc, { provider });
  const units=unitsForPlan(compiled.plan,provider);
  if(units.motif)throw Object.assign(new Error(units.motif),{status:422,code:TIMEFRAME_UNSUPPORTED});
  if (!compiled.researchExecutable) {
    const err = [...(compiled.plan?.contractErrors || []), ...(compiled.plan?.unresolvedConditions || []).map((u) => u.reason)];
    throw Object.assign(new Error(err.join(' ; ') || 'Stratégie non compilable par le moteur universel.'), { status: 422 });
  }
  const motif = motifDeclenchement(compiled.plan, tf);
  if (motif) throw Object.assign(new Error(motif), { status: 422, code: TIMEFRAME_MISMATCH });
  const executionTf = normalizeTf(tf);
  const normalizedSeries = { ...seriesByTf, [executionTf]: candles };
  const missingSeries=units.requiredUnits.filter(unit=>!Array.isArray(normalizedSeries[unit])||!normalizedSeries[unit].length);
  if(missingSeries.length)throw Object.assign(Error('Historique requis indisponible : '+missingSeries.join(', ')+'.'),{status:422,code:'WALK_FORWARD_TIMEFRAME_DATA_REQUIRED'});
  const candidate = {
    id: doc.id,
    version: `recherche-${compiled.plan.planHash}`,
    typeVersion: 'variante_recherche',
    raisonVersion: `Moteur universel (${compiled.plan.stages.map((s) => s.operatorId).join(' → ')})`,
    sha256: hash([ENGINE_ID, doc.id, doc.title, doc.content, compiled.plan.planHash])
  };
  const result = await WF.walkForward({
    candles,
    candidates: [candidate],
    train,
    test,
    maxFolds,
    run: (windowBars) => rejouerFenetre(windowBars, normalizedSeries, compiled.plan, compiler, { symbol, provider, tf: executionTf, fees, pas })
  });
  return {
    ...result,
    mode: 'variante_recherche',
    publicationAutorisee: false,
    preparation: { origine: ENGINE_ID, stages: compiled.plan.stages },
    qualificationRecherche: result.ok
      ? WF.qualificationRecherche(result.candidates, result.folds, result.outOfSample, { varianteFigee: true })
      : undefined
  };
}

module.exports = {
  ENGINE_ID,
  TIMEFRAME_MISMATCH,
  TIMEFRAME_UNSUPPORTED,
  normalizeTf,
  decrire,
  executer,
  hash
};

