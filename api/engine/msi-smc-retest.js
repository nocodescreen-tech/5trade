'use strict';
// Détecteur chronologique SMC « Liquidity Sweep → Déplacement/OB+FVG → Retest → Confirmation ».
// Déplacé dans son propre fichier lors de la réparation du module (voir market-structure-intelligence.js).

const { analyzeCandles, analyzeMarketStructure } = require('./msi-core');

function evaluateSmcSweepObFvgRetest({
  contextCandles = [],
  execCandles = [],
  tf = '15m',
  contextTf = '4h',
  nowMs = Date.now()
} = {}) {
  const execAnalysis = analyzeCandles(execCandles, tf, nowMs);
  const closed = execAnalysis.closedCandles || [];
  if (closed.length < 15) {
    return {
      strategy: 'SMC_SWEEP_OB_FVG_RETEST',
      tf: String(tf).toUpperCase(),
      confirmed: false,
      status: 'INSUFFICIENT_DATA',
      reason: 'Moins de 15 bougies clôturées disponibles',
      steps: { context: false, sweep: false, displacement: false, obFvg: false, retest: false, confirmation: false }
    };
  }

  let contextBias = 'NEUTRAL';
  let contextChecked = false;
  if (Array.isArray(contextCandles) && contextCandles.length >= 10) {
    const ctxAnalysis = analyzeCandles(contextCandles, contextTf, nowMs);
    if (ctxAnalysis.closedCandles.length >= 10) {
      const ctxStruct = analyzeMarketStructure(ctxAnalysis.closedCandles);
      contextBias = ctxStruct.dominantTrend || 'NEUTRAL';
      contextChecked = true;
    }
  }

  const atr = execAnalysis.atr14 > 0
    ? execAnalysis.atr14
    : closed.slice(-10).reduce((s, c) => s + (c.h - c.l), 0) / Math.min(10, closed.length);
  const structure = analyzeMarketStructure(closed);

  // Scan closed candles directly for historical sweeps (not just the last candle).
  const detectedSweeps = [];
  for (let i = 5; i < closed.length - 2; i++) {
    const c = closed[i];
    const priorWindow = closed.slice(Math.max(0, i - 15), i);
    const priorLow = Math.min(...priorWindow.map((x) => x.l));
    const priorHigh = Math.max(...priorWindow.map((x) => x.h));
    if (c.l < priorLow && c.c > priorLow) {
      detectedSweeps.push({ type: 'SSL_SWEEP', direction: 'BULLISH', level: priorLow, t: c.t, idx: i });
    }
    if (c.h > priorHigh && c.c < priorHigh) {
      detectedSweeps.push({ type: 'BSL_SWEEP', direction: 'BEARISH', level: priorHigh, t: c.t, idx: i });
    }
  }

  if (!detectedSweeps.length) {
    return {
      strategy: 'SMC_SWEEP_OB_FVG_RETEST',
      tf: String(tf).toUpperCase(),
      confirmed: false,
      status: 'NO_SWEEP',
      contextBias,
      reason: 'Aucun balayage de liquidité (Sweep) détecté sur bougies clôturées',
      steps: { context: contextChecked, sweep: false, displacement: false, obFvg: false, retest: false, confirmation: false }
    };
  }

  // Evaluate from the most recent sweep backwards to see if a complete chronological sequence exists.
  const orderedSweeps = [...detectedSweeps].sort((a, b) => b.t - a.t);
  let bestIncomplete = null;

  for (const sweep of orderedSweeps) {
    const targetDir = sweep.direction; // BULLISH (SSL swept) or BEARISH (BSL swept)
    const contextAligned = !contextChecked || contextBias === 'NEUTRAL' || contextBias === targetDir;

    // Step 2: Displacement & OB/FVG strictly AFTER sweep.t
    let ob = null;
    let fvg = null;
    let hasDisplacement = false;

    for (let i = sweep.idx + 1; i < closed.length; i++) {
      const prev = closed[i - 1];
      const cur = closed[i];
      const body = Math.abs(cur.c - cur.o);
      const dirOk = targetDir === 'BULLISH' ? cur.c > cur.o : cur.c < cur.o;
      if (dirOk && body >= atr * 0.9) {
        hasDisplacement = true;
        if (!ob && prev.t >= sweep.t) {
          if (targetDir === 'BULLISH' && prev.c <= prev.o && cur.c > prev.h) {
            ob = { type: 'OB', direction: 'BULLISH', low: prev.l, high: prev.h, t: cur.t, idx: i };
          } else if (targetDir === 'BEARISH' && prev.c >= prev.o && cur.c < prev.l) {
            ob = { type: 'OB', direction: 'BEARISH', low: prev.l, high: prev.h, t: cur.t, idx: i };
          }
        }
      }
      if (!fvg && i >= sweep.idx + 2) {
        const c1 = closed[i - 2];
        if (c1.t >= sweep.t) {
          if (targetDir === 'BULLISH' && cur.l > c1.h) {
            fvg = { type: 'FVG', direction: 'BULLISH', low: c1.h, high: cur.l, t: cur.t, idx: i };
          } else if (targetDir === 'BEARISH' && cur.h < c1.l) {
            fvg = { type: 'FVG', direction: 'BEARISH', low: cur.h, high: c1.l, t: cur.t, idx: i };
          }
        }
      }
    }

    if (!hasDisplacement || (!ob && !fvg)) {
      bestIncomplete = bestIncomplete || {
        strategy: 'SMC_SWEEP_OB_FVG_RETEST',
        tf: String(tf).toUpperCase(),
        direction: targetDir,
        confirmed: false,
        status: !hasDisplacement ? 'AWAITING_DISPLACEMENT' : 'AWAITING_OB_FVG',
        contextBias,
        contextAligned,
        sweep,
        reason: !hasDisplacement
          ? 'Sweep détecté, mais aucun déplacement impulsif postérieur confirmé'
          : 'Sweep détecté, mais aucun OB/FVG formé postérieurement au sweep',
        steps: { context: contextAligned, sweep: true, displacement: hasDisplacement, obFvg: Boolean(ob || fvg), retest: false, confirmation: false }
      };
      continue;
    }

    const zoneLow = ob && fvg ? Math.min(ob.low, fvg.low) : (ob || fvg).low;
    const zoneHigh = ob && fvg ? Math.max(ob.high, fvg.high) : (ob || fvg).high;
    const tZone = Math.max(ob?.t || 0, fvg?.t || 0);

    if (!(tZone > sweep.t)) {
      bestIncomplete = bestIncomplete || {
        strategy: 'SMC_SWEEP_OB_FVG_RETEST',
        tf: String(tf).toUpperCase(),
        direction: targetDir,
        confirmed: false,
        status: 'OUT_OF_ORDER',
        contextBias,
        contextAligned,
        sweep,
        reason: 'Ordre chronologique invalide : OB/FVG antérieur au Sweep',
        steps: { context: contextAligned, sweep: true, displacement: hasDisplacement, obFvg: false, retest: false, confirmation: false }
      };
      continue;
    }

    // Step 3: Retest strictly AFTER tZone
    const retestCandles = closed.filter((c) => c.t > tZone && c.l <= zoneHigh && c.h >= zoneLow);
    if (!retestCandles.length) {
      bestIncomplete = bestIncomplete || {
        strategy: 'SMC_SWEEP_OB_FVG_RETEST',
        tf: String(tf).toUpperCase(),
        direction: targetDir,
        confirmed: false,
        status: 'AWAITING_RETEST',
        contextBias,
        contextAligned,
        sweep,
        zone: { low: zoneLow, high: zoneHigh, t: tZone, ob, fvg },
        reason: 'OB/FVG identifiés après sweep — attente du retour (retest) du prix dans la zone',
        steps: { context: contextAligned, sweep: true, displacement: true, obFvg: true, retest: false, confirmation: false }
      };
      continue;
    }

    const firstRetest = retestCandles[0];
    const lastClosed = closed[closed.length - 1];
    const confirmCandle = retestCandles.find((c) =>
      targetDir === 'BULLISH' ? (c.c > c.o && c.c >= zoneLow) : (c.c < c.o && c.c <= zoneHigh)
    ) || (lastClosed.t >= firstRetest.t && (targetDir === 'BULLISH' ? lastClosed.c > lastClosed.o && lastClosed.c >= zoneLow : lastClosed.c < lastClosed.o && lastClosed.c <= zoneHigh) ? lastClosed : null);

    if (!confirmCandle || !(confirmCandle.t >= firstRetest.t && firstRetest.t > tZone && tZone > sweep.t)) {
      bestIncomplete = bestIncomplete || {
        strategy: 'SMC_SWEEP_OB_FVG_RETEST',
        tf: String(tf).toUpperCase(),
        direction: targetDir,
        confirmed: false,
        status: 'AWAITING_CONFIRMATION',
        contextBias,
        contextAligned,
        sweep,
        zone: { low: zoneLow, high: zoneHigh, t: tZone, ob, fvg },
        retestAt: firstRetest.t,
        reason: 'Retest observé dans la zone — attente de bougie de confirmation clôturée',
        steps: { context: contextAligned, sweep: true, displacement: true, obFvg: true, retest: true, confirmation: false }
      };
      continue;
    }

    const invalidation = targetDir === 'BULLISH'
      ? Math.min(sweep.level, zoneLow) - atr * 0.1
      : Math.max(sweep.level, zoneHigh) + atr * 0.1;
    const entry = confirmCandle.c;
    const risk = targetDir === 'BULLISH' ? entry - invalidation : invalidation - entry;
    const invalidated = targetDir === 'BULLISH' ? lastClosed.c < invalidation : lastClosed.c > invalidation;

    if (!contextAligned || risk <= 0 || invalidated) {
      return {
        strategy: 'SMC_SWEEP_OB_FVG_RETEST',
        tf: String(tf).toUpperCase(),
        direction: targetDir,
        confirmed: false,
        status: invalidated ? 'INVALIDATED' : !contextAligned ? 'CONTEXT_CONFLICT' : 'INVALID_RISK',
        contextBias,
        contextAligned,
        sweep,
        zone: { low: zoneLow, high: zoneHigh, t: tZone, ob, fvg },
        retestAt: firstRetest.t,
        confirmAt: confirmCandle.t,
        reason: invalidated
          ? 'Setup invalidé après franchissement du niveau d’invalidation'
          : !contextAligned
            ? `Conflit de contexte (${contextBias}) vs direction du setup (${targetDir})`
            : 'Distance de risque invalide',
        steps: { context: contextAligned, sweep: true, displacement: true, obFvg: true, retest: true, confirmation: !invalidated }
      };
    }

    const tp1 = targetDir === 'BULLISH' ? entry + risk * 1.5 : entry - risk * 1.5;
    const tp2 = targetDir === 'BULLISH' ? entry + risk * 2.5 : entry - risk * 2.5;

    return {
      strategy: 'SMC_SWEEP_OB_FVG_RETEST',
      tf: String(tf).toUpperCase(),
      direction: targetDir,
      confirmed: true,
      status: 'CONFIRMED',
      contextBias,
      contextAligned: true,
      chronology: {
        tSweep: sweep.t,
        tZone,
        tRetest: firstRetest.t,
        tConfirm: confirmCandle.t,
        strictlyOrdered: true
      },
      sweep,
      zone: { low: zoneLow, high: zoneHigh, t: tZone, ob, fvg },
      entry: Number(entry.toFixed(5)),
      invalidation: Number(invalidation.toFixed(5)),
      tp1: Number(tp1.toFixed(5)),
      tp2: Number(tp2.toFixed(5)),
      riskReward: { tp1: 1.5, tp2: 2.5 },
      steps: { context: true, sweep: true, displacement: true, obFvg: true, retest: true, confirmation: true }
    };
  }

  return bestIncomplete || {
    strategy: 'SMC_SWEEP_OB_FVG_RETEST',
    tf: String(tf).toUpperCase(),
    confirmed: false,
    status: 'INCOMPLETE',
    contextBias,
    reason: 'Séquence chronologique Sweep → Déplacement/OB+FVG → Retest → Confirmation incomplète',
    steps: { context: contextChecked, sweep: true, displacement: false, obFvg: false, retest: false, confirmation: false }
  };
}

module.exports = { evaluateSmcSweepObFvgRetest };
