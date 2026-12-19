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
const Frais = require('../core/frais');

const TF_MS = Object.freeze({
  '1m': 60000, '5m': 300000, '15m': 900000, '30m': 1800000,
  '1h': 3600000, '4h': 14400000, '1d': 86400000
});
const ENGINE_ID = 'universal-adaptive-walk-forward-v1';
const TIMEFRAME_MISMATCH = 'WALK_FORWARD_TIMEFRAME_MISMATCH';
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

function decrire(doc, { symbol = '', provider = '', tf = '' } = {}) {
  if (!doc?.id || (doc.type && doc.type !== 'strategy') || doc.actif === false) return null;
  const { compiled } = compilerPour(doc, { provider });
  if (!compiled?.researchExecutable || !compiled.plan?.stages?.length) return null;
  const motif = motifDeclenchement(compiled.plan, tf);
  const requiredUnits = [...new Set((compiled.plan.stages || []).map((s) => normalizeTf(s.timeframe)).filter(Boolean))];
  return {
    id: doc.id,
    titre: doc.title || doc.id,
    eligible: !motif,
    universal: true,
    motif,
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
  const { compiler, compiled } = compilerPour(doc, { provider });
  if (!compiled.researchExecutable) {
    const err = [...(compiled.plan?.contractErrors || []), ...(compiled.plan?.unresolvedConditions || []).map((u) => u.reason)];
    throw Object.assign(new Error(err.join(' ; ') || 'Stratégie non compilable par le moteur universel.'), { status: 422 });
  }
  const motif = motifDeclenchement(compiled.plan, tf);
  if (motif) throw Object.assign(new Error(motif), { status: 422, code: TIMEFRAME_MISMATCH });
  const executionTf = normalizeTf(tf);
  const normalizedSeries = { ...seriesByTf, [executionTf]: candles };
  const candidate = {
    id: doc.id,
    version: `universal-${compiled.plan.planHash}`,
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
  normalizeTf,
  decrire,
  executer,
  hash
};

