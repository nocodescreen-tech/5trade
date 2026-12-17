'use strict';

const crypto = require('node:crypto');
const { AdaptiveMemory } = require('./adaptive-memory');
const { OperatorRegistry } = require('./operator-registry');
const { MissingCapabilityResolver } = require('./capability-resolver');
const { extractTimeframesFromSource, parseNaturalTimeframeInstruction, createStrategyTimeframeProfile } = require('./strategy-timeframe-profile');
const { fromStrategyTimeframeProfile } = require('../strategy-engine/strategy-contract');
const { analyzeCandles } = require('./market-structure-intelligence');

/**
 * 5Trade Adaptive Strategy Compiler & Executor (V3).
 * Compiles any strategy (including unseen combinations like CRT + Turtle Soup + IFVG + Fibonacci OTE + Retest)
 * into a deterministic chronological pipeline without mutating original rules or lowering risk thresholds.
 */
class AdaptiveCompiler {
  constructor({ memory = null, registry = null } = {}) {
    this.memory = memory || new AdaptiveMemory();
    this.registry = registry || new OperatorRegistry({ memory: this.memory });
    this.resolver = new MissingCapabilityResolver({ registry: this.registry, memory: this.memory });
  }

  compile(doc = {}, { provider = '' } = {}) {
    if (!doc || typeof doc !== 'object') {
      return { compiled: false, executable: false, reason: 'Document de stratégie invalide' };
    }

    const rawText = [doc.title, doc.content, doc.description].filter(Boolean).join(' ');
    let tfInfo;
    if (doc.timeframeProfile) {
      tfInfo = {
        profile: createStrategyTimeframeProfile(doc.timeframeProfile),
        explicitTimeframes: doc.timeframeProfile.required || [],
        researchHypotheses: [],
        originalMutated: false
      };
    } else if (/\b(n'utilise\s+pas|sans|exclure|pas\s+de)\b/i.test(rawText)) {
      const parsedTf = parseNaturalTimeframeInstruction(rawText);
      tfInfo = {
        profile: parsedTf.profile,
        explicitTimeframes: parsedTf.profile.required || [],
        researchHypotheses: [],
        originalMutated: false
      };
    } else {
      tfInfo = extractTimeframesFromSource(rawText, { fallbackPreset: doc.fallbackPreset || 'CRT_H4_M15' });
    }

    const contract = fromStrategyTimeframeProfile(tfInfo.profile, { provider });
    const resolution = this.resolver.resolve(doc);

    const autoCompleted = [];
    const researchHypotheses = [...(tfInfo.researchHypotheses || [])];
    if (!doc.invalidation && !/stop|invalidation|\bsl\b/i.test(rawText)) {
      autoCompleted.push({ field: 'invalidation', value: 'Extremum du sweep / zone active + 0.1 ATR', deducedFrom: 'structure_rules' });
    }
    if (!doc.exitRule && !/tp|objectif|target|rr/i.test(rawText)) {
      researchHypotheses.push('Objectif non précisé dans la fiche : hypothèse de recherche 1.5R / 2.5R séparée de la fiche originale.');
    }

    const executable = Boolean(resolution.ok && contract.valid);
    const planCore = {
      strategyId: doc.id || crypto.createHash('sha256').update(rawText || 'empty').digest('hex').slice(0, 12),
      title: doc.title || 'Stratégie adaptative V3',
      provider: provider || null,
      timeframeProfile: tfInfo.profile,
      contractValid: contract.valid,
      contractErrors: contract.erreurs,
      stages: resolution.operators.map((op, index) => ({
        order: index + 1,
        operatorId: op.operatorId,
        primitive: op.primitive,
        role: op.role,
        source: op.source,
        reused: op.reused
      })),
      autoCompleted,
      researchHypotheses,
      targets: Array.isArray(doc.targets) && doc.targets.length >= 2
        ? doc.targets.map(Number).filter((x) => Number.isFinite(x) && x > 0)
        : [1.5, 2.5],
      originalMutated: false,
      noRealOrders: true,
      executable
    };

    const planHash = crypto.createHash('sha256').update(JSON.stringify(planCore)).digest('hex').slice(0, 16);
    const compiledPlan = { ...planCore, planHash, compiledAt: new Date().toISOString() };

    if (this.memory) {
      this.memory.put('strategy', compiledPlan.strategyId, compiledPlan, { validated: executable });
      this.memory.put('timeframe', tfInfo.profile.profileHash, tfInfo.profile, { validated: contract.valid });
      if (researchHypotheses.length) {
        this.memory.put('research', `hypotheses:${compiledPlan.strategyId}`, { researchHypotheses, autoCompleted }, { validated: false });
      }
      if (!executable) {
        this.memory.put('error', `compile:${compiledPlan.strategyId}`, {
          contractErrors: contract.erreurs,
          unresolved: resolution.unresolved,
          clarificationQuestions: resolution.clarificationQuestions
        }, { validated: false });
      }
    }

    return {
      compiled: true,
      executable,
      plan: compiledPlan,
      resolution,
      contract
    };
  }

  evaluate(compiledPlan, { seriesByTf = {}, symbol = '', provider = '', nowMs = Date.now() } = {}) {
    if (!compiledPlan || !compiledPlan.executable) {
      return {
        evaluated: false,
        confirmed: false,
        status: 'NOT_EXECUTABLE',
        reason: compiledPlan?.contractErrors?.join(' ; ') || 'Plan non exécutable',
        noRealOrders: true
      };
    }

    const activeTfs = compiledPlan.timeframeProfile?.activeTimeframes || ['15m'];
    const execTf = compiledPlan.timeframeProfile?.roles?.execution || compiledPlan.timeframeProfile?.roles?.confirmation || activeTfs[activeTfs.length - 1];
    const execAnalysis = analyzeCandles(seriesByTf[execTf] || seriesByTf[execTf.toUpperCase()] || [], execTf, nowMs);
    const execClosed = execAnalysis.closedCandles || [];
    if (execClosed.length < 10) {
      return {
        evaluated: false,
        confirmed: false,
        status: 'INSUFFICIENT_DATA',
        reason: `Données clôturées insuffisantes sur ${execTf}`,
        noRealOrders: true
      };
    }

    let cursorT = 0;
    let direction = null;
    let activeZone = null;
    const stageResults = [];

    for (const stage of compiledPlan.stages) {
      const op = this.registry.get(stage.operatorId);
      if (!op) {
        return {
          evaluated: false,
          confirmed: false,
          status: 'MISSING_OPERATOR',
          failedStage: stage,
          reason: `Opérateur manquant : ${stage.operatorId}`,
          noRealOrders: true
        };
      }
      const roleTf = compiledPlan.timeframeProfile?.roles?.[stage.role] || execTf;
      const rawSeries = seriesByTf[roleTf] || seriesByTf[roleTf.toUpperCase()] || null;
      if (!Array.isArray(rawSeries) || !rawSeries.length) {
        return {
          evaluated: false,
          confirmed: false,
          status: 'MISSING_TIMEFRAME_DATA',
          failedStage: stage.operatorId,
          missingTimeframe: roleTf,
          reason: `Données manquantes pour l'unité ${roleTf} (aucune substitution silencieuse autorisée)`,
          noRealOrders: true
        };
      }
      const tfAnalysis = analyzeCandles(rawSeries, roleTf, nowMs);
      const candles = tfAnalysis.closedCandles || [];

      const res = op.evaluate(candles, {
        afterT: stage.order === 1 ? 0 : cursorT,
        direction,
        zone: activeZone
      });
      stageResults.push({
        order: stage.order,
        operatorId: stage.operatorId,
        tf: roleTf,
        matched: Boolean(res.matched),
        t: res.t || null,
        direction: res.direction || null,
        zone: res.zone || null,
        reason: res.reason || null
      });

      if (!res.matched) {
        return {
          evaluated: true,
          confirmed: false,
          status: `AWAITING_${stage.operatorId}`,
          failedStage: stage.operatorId,
          reason: res.reason || `Condition ${stage.operatorId} non satisfaite`,
          stageResults,
          noRealOrders: true
        };
      }

      if (res.direction && !direction) direction = res.direction;
      if (res.zone) activeZone = res.zone;
      if (Number.isFinite(res.t) && res.t > cursorT) {
        cursorT = res.t;
      }
    }

    const lastClosed = execClosed[execClosed.length - 1];
    const atr = execAnalysis.atr14 > 0 ? execAnalysis.atr14 : Math.max(1e-5, lastClosed.h - lastClosed.l);
    const entry = lastClosed.c;
    const invalidation = direction === 'BULLISH'
      ? (activeZone ? activeZone.low : lastClosed.l) - atr * 0.1
      : (activeZone ? activeZone.high : lastClosed.h) + atr * 0.1;
    const risk = direction === 'BULLISH' ? entry - invalidation : invalidation - entry;
    if (!(risk > 0)) {
      return {
        evaluated: true,
        confirmed: false,
        status: 'INVALID_RISK',
        reason: 'Distance de risque invalide',
        stageResults,
        noRealOrders: true
      };
    }

    const [rr1, rr2] = Array.isArray(compiledPlan.targets) && compiledPlan.targets.length >= 2
      ? compiledPlan.targets
      : [1.5, 2.5];
    const tp1 = direction === 'BULLISH' ? entry + risk * rr1 : entry - risk * rr1;
    const tp2 = direction === 'BULLISH' ? entry + risk * rr2 : entry - risk * rr2;

    const outcome = {
      evaluated: true,
      confirmed: true,
      status: 'CONFIRMED',
      strategyId: compiledPlan.strategyId,
      symbol: symbol || null,
      provider: provider || null,
      direction,
      entry: Number(entry.toFixed(5)),
      invalidation: Number(invalidation.toFixed(5)),
      tp1: Number(tp1.toFixed(5)),
      tp2: Number(tp2.toFixed(5)),
      stageResults,
      chronologyStrict: true,
      noRealOrders: true
    };

    if (this.memory) {
      this.memory.put('experience', `${compiledPlan.strategyId}:${symbol || 'SYM'}:${lastClosed.t}`, outcome, { validated: true });
    }
    return outcome;
  }
}

module.exports = {
  AdaptiveCompiler
};
