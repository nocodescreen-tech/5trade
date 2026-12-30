'use strict';
// Partie 2/2 du module Market Structure Intelligence — voir market-structure-intelligence.js (point d'entrée).

const { PRESET_PROFILES, createStrategyTimeframeProfile } = require('./strategy-timeframe-profile');
const { MTF_PROFILES, findSwings, analyzeCandles, analyzeMarketStructure, analyzeLiquidityAndSmc } = require('./msi-core');

function objIdSuite(prefix, key) {
  const crypto = require('node:crypto');
  return `${prefix}_${crypto.createHash('sha1').update(String(key)).digest('hex').slice(0, 10)}`;
}
const objId = objIdSuite;

/**
 * Chart Pattern Engine: detects Double/Triple Top & Bottom, Head & Shoulders,
 * Triangles, Channels, Wedges (Biseaux), Flags/Pennants, and Rectangles.
 * Never marks a pattern confirmed without a breakout close beyond its boundary/neckline.
 */
function analyzeChartPatterns(closedCandles = [], atr = 0) {
  if (!Array.isArray(closedCandles) || closedCandles.length < 12) return [];
  const patterns = [];
  const recent = closedCandles.slice(-45);
  const sw = findSwings(recent, 2);
  const tol = Math.max(atr * 0.35, 1e-6);
  const lastClose = recent[recent.length - 1].c;

  if (sw.highs.length >= 3) {
    const [h1, h2, h3] = sw.highs.slice(-3);
    if (Math.abs(h1.price - h2.price) <= tol && Math.abs(h2.price - h3.price) <= tol) {
      const neckline = Math.min(...recent.slice(h1.index, h3.index + 1).map((c) => c.l));
      patterns.push({ id: objId('pat', `tt:${h3.t}`), kind: 'TRIPLE_SOMMET', direction: 'BEARISH', resistance: Number(((h1.price + h2.price + h3.price) / 3).toFixed(6)), neckline, confirmed: lastClose < neckline, invalidation: Math.max(h1.price, h2.price, h3.price) });
    } else if (h2.price > h1.price + tol && h2.price > h3.price + tol && Math.abs(h1.price - h3.price) <= tol * 1.4) {
      const neckline = Math.min(...recent.slice(h1.index, h3.index + 1).map((c) => c.l));
      patterns.push({ id: objId('pat', `hs:${h3.t}`), kind: 'EPAULE_TETE_EPAULE', direction: 'BEARISH', head: h2.price, neckline, confirmed: lastClose < neckline, invalidation: h2.price });
    }
  }
  if (sw.lows.length >= 3) {
    const [l1, l2, l3] = sw.lows.slice(-3);
    if (Math.abs(l1.price - l2.price) <= tol && Math.abs(l2.price - l3.price) <= tol) {
      const neckline = Math.max(...recent.slice(l1.index, l3.index + 1).map((c) => c.h));
      patterns.push({ id: objId('pat', `tb:${l3.t}`), kind: 'TRIPLE_CREUX', direction: 'BULLISH', support: Number(((l1.price + l2.price + l3.price) / 3).toFixed(6)), neckline, confirmed: lastClose > neckline, invalidation: Math.min(l1.price, l2.price, l3.price) });
    } else if (l2.price < l1.price - tol && l2.price < l3.price - tol && Math.abs(l1.price - l3.price) <= tol * 1.4) {
      const neckline = Math.max(...recent.slice(l1.index, l3.index + 1).map((c) => c.h));
      patterns.push({ id: objId('pat', `ihs:${l3.t}`), kind: 'EPAULE_TETE_EPAULE_INVERSEE', direction: 'BULLISH', head: l2.price, neckline, confirmed: lastClose > neckline, invalidation: l2.price });
    }
  }

  if (sw.highs.length >= 2) {
    const h1 = sw.highs[sw.highs.length - 2];
    const h2 = sw.highs[sw.highs.length - 1];
    if (Math.abs(h1.price - h2.price) <= tol && h2.index - h1.index >= 3) {
      const midLows = recent.slice(h1.index, h2.index + 1).map((c) => c.l);
      const neckline = Math.min(...midLows);
      patterns.push({ id: objId('pat', `dt:${h2.t}`), kind: 'DOUBLE_SOMMET', direction: 'BEARISH', resistance: Number(((h1.price + h2.price) / 2).toFixed(6)), neckline, confirmed: lastClose < neckline, invalidation: Math.max(h1.price, h2.price) });
    }
  }
  if (sw.lows.length >= 2) {
    const l1 = sw.lows[sw.lows.length - 2];
    const l2 = sw.lows[sw.lows.length - 1];
    if (Math.abs(l1.price - l2.price) <= tol && l2.index - l1.index >= 3) {
      const midHighs = recent.slice(l1.index, l2.index + 1).map((c) => c.h);
      const neckline = Math.max(...midHighs);
      patterns.push({ id: objId('pat', `db:${l2.t}`), kind: 'DOUBLE_CREUX', direction: 'BULLISH', support: Number(((l1.price + l2.price) / 2).toFixed(6)), neckline, confirmed: lastClose > neckline, invalidation: Math.min(l1.price, l2.price) });
    }
  }
  if (sw.highs.length >= 2 && sw.lows.length >= 2) {
    const h1 = sw.highs[sw.highs.length - 2].price;
    const h2 = sw.highs[sw.highs.length - 1].price;
    const l1 = sw.lows[sw.lows.length - 2].price;
    const l2 = sw.lows[sw.lows.length - 1].price;
    if (h2 < h1 && l2 > l1) {
      const spanRatio = (h2 - l2) / Math.max(h1 - l1, 1e-9);
      const kind = spanRatio < 0.55 ? 'FANION' : 'TRIANGLE';
      patterns.push({ id: objId('pat', `${kind}:${recent[recent.length - 1].t}`), kind, direction: 'NEUTRAL', upper: h2, lower: l2, confirmed: lastClose > h2 || lastClose < l2, invalidation: l2 });
    } else if (h2 > h1 && l2 > l1 && (l2 - l1) > (h2 - h1) * 1.25) {
      patterns.push({ id: objId('pat', `basc:${recent[recent.length - 1].t}`), kind: 'BISEAU_ASCENDANT', direction: 'BEARISH', upper: h2, lower: l2, confirmed: lastClose < l2, invalidation: h2 });
    } else if (h2 < h1 && l2 < l1 && (h1 - h2) > (l1 - l2) * 1.25) {
      patterns.push({ id: objId('pat', `bdesc:${recent[recent.length - 1].t}`), kind: 'BISEAU_DESCENDANT', direction: 'BULLISH', upper: h2, lower: l2, confirmed: lastClose > h2, invalidation: l2 });
    } else if (Math.abs(h2 - h1) <= tol && Math.abs(l2 - l1) <= tol) {
      patterns.push({ id: objId('pat', `rect:${recent[recent.length - 1].t}`), kind: 'RECTANGLE', direction: 'NEUTRAL', upper: Math.max(h1, h2), lower: Math.min(l1, l2), confirmed: lastClose > Math.max(h1, h2) || lastClose < Math.min(l1, l2), invalidation: Math.min(l1, l2) });
    } else if ((h2 > h1 && l2 > l1) || (h2 < h1 && l2 < l1)) {
      const pole = recent.slice(0, Math.min(8, recent.length));
      const poleMove = Math.abs(pole[pole.length - 1].c - pole[0].o);
      const isFlag = atr > 0 && poleMove > atr * 2.2 && ((h2 < h1 && pole[pole.length - 1].c > pole[0].o) || (h2 > h1 && pole[pole.length - 1].c < pole[0].o));
      const kind = isFlag ? 'DRAPEAU' : 'CANAL';
      patterns.push({ id: objId('pat', `${kind}:${recent[recent.length - 1].t}`), kind, direction: isFlag ? (h2 < h1 ? 'BULLISH' : 'BEARISH') : (h2 > h1 ? 'BULLISH' : 'BEARISH'), upper: h2, lower: l2, confirmed: isFlag ? (h2 < h1 ? lastClose > h2 : lastClose < l2) : false, invalidation: l2 });
    }
  }
  return patterns.slice(-6);
}

/**
 * Classifies current Price Action regime and breakout state.
 */
function classifyPriceAction(closedCandles = [], structure = {}, liquidity = {}, atr = 0) {
  if (!Array.isArray(closedCandles) || closedCandles.length < 6) {
    return { regime: 'CONSOLIDATION', breakoutState: 'NONE' };
  }
  const recent = closedCandles.slice(-6);
  const ranges = recent.map((c) => c.h - c.l);
  const avgRange = ranges.reduce((a, b) => a + b, 0) / ranges.length;
  const last = recent[recent.length - 1];
  const lastBody = Math.abs(last.c - last.o);

  let regime = 'CONSOLIDATION';
  if (structure.mssDetected) regime = 'RETOURNEMENT';
  else if (atr > 0 && avgRange < atr * 0.65) regime = 'COMPRESSION';
  else if (atr > 0 && (last.h - last.l) > atr * 1.45 && lastBody > (last.h - last.l) * 0.55) regime = 'EXPANSION';
  else if (structure.bosCount > 0) regime = 'IMPULSION';
  else if (structure.chochCount > 0 || structure.trendWeakening) regime = 'CORRECTION';

  let breakoutState = 'NONE';
  const tol = Math.max(atr * 0.35, 1e-6);
  const bosEvent = Array.isArray(structure.events) ? structure.events.find((e) => e.type === 'BOS') : null;
  if (liquidity.sweeps && liquidity.sweeps.length > 0) {
    breakoutState = 'FAKEOUT';
  } else if (structure.bosCount > 0) {
    breakoutState = 'BREAKOUT';
  } else if (bosEvent && Number.isFinite(bosEvent.level)) {
    const lvl = bosEvent.level;
    const bullishRetest = bosEvent.direction === 'BULLISH' && last.l <= lvl + tol && last.c >= lvl - tol * 0.5;
    const bearishRetest = bosEvent.direction === 'BEARISH' && last.h >= lvl - tol && last.c <= lvl + tol * 0.5;
    if (bullishRetest || bearishRetest) breakoutState = 'RETEST';
  } else if (structure.externalBias === 'BULLISH' && Number.isFinite(structure.protectedHigh) && closedCandles.slice(0, -1).some((c) => c.c > structure.protectedHigh)) {
    if (last.l <= structure.protectedHigh + tol && last.c >= structure.protectedHigh - tol * 0.5) breakoutState = 'RETEST';
  } else if (structure.externalBias === 'BEARISH' && Number.isFinite(structure.protectedLow) && closedCandles.slice(0, -1).some((c) => c.c < structure.protectedLow)) {
    if (last.h >= structure.protectedLow - tol && last.c <= structure.protectedLow + tol * 0.5) breakoutState = 'RETEST';
  }

  return { regime, breakoutState };
}

/**
 * 7-step Reversal Engine: tracks reversal clues progressively without inventing signals.
 */
function evaluateReversal({ structure = {}, candlestick = {}, liquidity = {}, priceAction = {} } = {}) {
  const steps = [
    { step: 1, name: 'Tendance en cours', satisfied: structure.dominantTrend !== 'NEUTRAL' },
    { step: 2, name: 'Affaiblissement', satisfied: Boolean(structure.trendWeakening) },
    { step: 3, name: 'Zone importante atteinte', satisfied: Boolean(liquidity.objects?.length && (liquidity.zone === 'PREMIUM' || liquidity.zone === 'DISCOUNT')) },
    { step: 4, name: 'Réaction du prix', satisfied: Boolean((liquidity.sweeps && liquidity.sweeps.length > 0) || (candlestick.latestClosed && candlestick.latestClosed.rejection !== 'NONE')) },
    { step: 5, name: 'Changement structurel potentiel', satisfied: Boolean(structure.chochCount > 0 || structure.mssDetected) },
    { step: 6, name: 'Confirmation attendue', satisfied: Boolean(structure.mssDetected && !candlestick.awaitingClose) },
    { step: 7, name: 'Validation ou invalidation', satisfied: Boolean(structure.mssDetected && !structure.falseReversal && !candlestick.awaitingClose) }
  ];

  let currentStep = 0;
  for (const s of steps) {
    if (s.satisfied) currentStep = s.step;
    else break;
  }

  const allSatisfied = currentStep === 7 && steps.every((s) => s.satisfied);
  return {
    currentStep,
    totalSteps: 7,
    currentLabel: steps[Math.max(0, currentStep - 1)]?.name || 'Observation initiale',
    status: allSatisfied && priceAction.regime === 'RETOURNEMENT' && structure.mssDetected ? 'REVERSAL_CONFIRMED' : (currentStep >= 4 ? 'WATCHING_CONFIRMATION' : 'MONITORING'),
    steps
  };
}

function buildReasoningChain({ roles = [], exec = {}, profileSpec = MTF_PROFILES.INTRADAY, symbol = '' } = {}) {
  const biasRole = roles[0] || { tf: 'H4', bias: 'NEUTRAL', regime: 'CONSOLIDATION' };
  const zoneRole = roles[1] || biasRole;
  const execRole = roles[roles.length - 1] || biasRole;
  const structure = exec.structure || {};
  const liquidity = exec.liquiditySmc || {};
  const candlestick = exec.candleAnalysis || {};
  const priceAction = exec.priceAction || {};
  const reversal = exec.reversal || {};

  const validBiases = roles.map((r) => r.bias).filter((b) => b === 'BULLISH' || b === 'BEARISH');
  const uniqueBiases = new Set(validBiases);
  let alignementMtf = 'Insuffisant';
  if (roles.length > 0 && validBiases.length === roles.length && uniqueBiases.size === 1) {
    alignementMtf = 'Complet';
  } else if (uniqueBiases.size > 1) {
    alignementMtf = 'Opposé';
  } else if (validBiases.length >= 1) {
    alignementMtf = 'Partiel';
  }

  const awaitingClose = Boolean(candlestick.awaitingClose || execRole.awaitingClose);
  const confirmation = awaitingClose ? 'En attente' : (structure.mssDetected || structure.bosCount > 0 ? 'Validée' : 'En attente');

  const biasFr = biasRole.bias === 'BULLISH' ? 'haussière' : biasRole.bias === 'BEARISH' ? 'baissière' : 'neutre';
  const regimeFr = String(priceAction.regime || biasRole.regime || 'CONSOLIDATION').toLowerCase();
  const observation = `La tendance ${biasRole.tf} est ${biasFr}, avec un régime ${regimeFr} sur ${execRole.tf}.`;

  const sweepsTxt = liquidity.sweeps?.length
    ? `Une liquidité (${liquidity.sweeps.map((s) => s.type).join(', ')}) a été balayée.`
    : 'Aucun balayage de liquidité récent confirmé.';
  const analyse = `Le prix évolue en zone ${String(liquidity.zone || 'NEUTRE').toLowerCase()} (${zoneRole.tf} : ${zoneRole.objectsCount || 0} objet(s) SMC/zones). ${sweepsTxt}`;

  let interpretation = 'Aucune configuration directionnelle nette pour le moment.';
  if (reversal.currentStep >= 4 && !structure.mssDetected) {
    interpretation = 'Une tentative de retournement est possible, mais la structure inférieure ne la confirme pas encore.';
  } else if (structure.chochCount > 0 && !structure.chochIsConfirmedReversal) {
    interpretation = 'Un CHoCH initial est visible sans MSS confirmé : prudence contre un faux retournement.';
  } else if (alignementMtf === 'Complet' && validBiases.length >= 2) {
    interpretation = `L’alignement MTF (${profileSpec.label}) converge vers un biais ${biasFr}, sous réserve de validation des règles.`;
  }

  const invLevel = biasRole.bias === 'BULLISH' ? structure.protectedLow : structure.protectedHigh;
  const decision = awaitingClose
    ? `Attendre la clôture de la bougie ${execRole.tf} et réévaluer les conditions.`
    : (confirmation === 'Validée'
        ? `Structure ${execRole.tf} lisible ; surveiller la zone sans forcer d’entrée${invLevel != null ? ` (invalidation : ${invLevel})` : ''}.`
        : `Ne rien forcer : attendre une confirmation structurelle claire sur ${execRole.tf}.`);

  const steps = [
    { step: 1, name: 'Observation', detail: observation },
    { step: 2, name: 'Contexte', detail: `Tendance dominante ${biasRole.tf} : ${biasRole.bias}` },
    { step: 3, name: 'Structure', detail: `Régime ${priceAction.regime || 'CONSOLIDATION'} · BOS ${structure.bosCount || 0} · CHoCH ${structure.chochCount || 0}` },
    { step: 4, name: 'Localisation', detail: `Zone ${liquidity.zone || 'NEUTRAL'} · ${liquidity.objects?.length || 0} objet(s)` },
    { step: 5, name: 'Alignement MTF', detail: alignementMtf },
    { step: 6, name: 'Anticipation', detail: `Retournement étape ${reversal.currentStep || 0}/7` },
    { step: 7, name: 'Confirmation', detail: confirmation },
    { step: 8, name: 'Risque', detail: invLevel != null ? `Invalidation structurelle à ${invLevel}` : 'Niveau protégé non défini' },
    { step: 9, name: 'Décision', detail: decision },
    { step: 10, name: 'Suivi', detail: 'Surveillance passive uniquement (aucun signal inventé)' },
    { step: 11, name: 'Apprentissage', detail: 'Horodatage et régime conservés pour audit OOS' }
  ];

  return {
    headline: `${symbol || 'Marché'} · 5Trade Intelligence (${profileSpec.label})`,
    observation,
    analyse,
    interpretation,
    decision,
    statusPills: {
      analyseTechnique: candlestick.closedCandles?.length ? 'Effectuée' : 'Insuffisante',
      alignementMtf,
      confirmation,
      signal: 'Non confirmé'
    },
    steps
  };
}

/**
 * Main entry point for 5Trade Market Structure Intelligence across an MTF profile.
 */
function analyzeMarketStructureIntelligence({
  symbol = '',
  provider = 'deriv',
  profile = 'INTRADAY',
  strategyProfile = null,
  seriesByTf = {},
  nowMs = Date.now()
} = {}) {
  let activeStrategyProfile = null;
  let profileSpec = null;
  if (strategyProfile && typeof strategyProfile === 'object') {
    activeStrategyProfile = Array.isArray(strategyProfile.profileRoles) && strategyProfile.profileHash
      ? strategyProfile
      : createStrategyTimeframeProfile(strategyProfile);
    profileSpec = { id: activeStrategyProfile.id, label: activeStrategyProfile.label, roles: activeStrategyProfile.profileRoles };
  } else {
    const key = String(profile || 'INTRADAY').trim().toUpperCase();
    if (PRESET_PROFILES[key]) {
      activeStrategyProfile = PRESET_PROFILES[key];
      profileSpec = { id: activeStrategyProfile.id, label: activeStrategyProfile.label, roles: activeStrategyProfile.profileRoles };
    } else {
      profileSpec = MTF_PROFILES[key] || MTF_PROFILES.INTRADAY;
    }
  }
  const roles = [];
  const perTf = {};

  for (const r of profileSpec.roles) {
    const raw = seriesByTf[r.tf] || [];
    const candleAnalysis = analyzeCandles(raw, r.tf, nowMs);
    const structure = analyzeMarketStructure(candleAnalysis.closedCandles);
    const liquiditySmc = analyzeLiquidityAndSmc(candleAnalysis.closedCandles, structure, candleAnalysis.atr14);
    const chartPatterns = analyzeChartPatterns(candleAnalysis.closedCandles, candleAnalysis.atr14);
    const priceAction = classifyPriceAction(candleAnalysis.closedCandles, structure, liquiditySmc, candleAnalysis.atr14);
    const reversal = evaluateReversal({ structure, candlestick: candleAnalysis, liquidity: liquiditySmc, priceAction });

    perTf[r.tf] = { candleAnalysis, structure, liquiditySmc, chartPatterns, priceAction, reversal };

    let statusLabel = 'En attente';
    if (!candleAnalysis.closedCandles.length) statusLabel = 'Données insuffisantes';
    else if (candleAnalysis.awaitingClose) statusLabel = 'Attente de clôture';
    else if (liquiditySmc.sweeps.length > 0) statusLabel = 'Observé (Sweep)';
    else if (structure.dominantTrend !== 'NEUTRAL') statusLabel = 'Confirmée';
    else if (liquiditySmc.objects.length > 0) statusLabel = 'Détectée';

    roles.push({
      tf: r.tf.toUpperCase(),
      role: r.role,
      bias: structure.dominantTrend,
      status: statusLabel,
      regime: priceAction.regime,
      sweepsCount: liquiditySmc.sweeps.length,
      objectsCount: liquiditySmc.objects.length,
      awaitingClose: candleAnalysis.awaitingClose
    });
  }

  const execTf = profileSpec.roles[profileSpec.roles.length - 1].tf;
  const exec = perTf[execTf] || {};
  const biasRole = roles[0];
  const zoneRole = roles[1] || roles[0];
  const execRole = roles[roles.length - 1];

  const commentaryParts = [];
  if (biasRole) commentaryParts.push(`${biasRole.tf} : structure ${biasRole.bias.toLowerCase()} (${biasRole.status}).`);
  if (zoneRole && zoneRole !== biasRole) commentaryParts.push(`${zoneRole.tf} : ${zoneRole.objectsCount} objet(s) SMC/zones détecté(s).`);
  if (execRole?.sweepsCount > 0) commentaryParts.push(`${execRole.tf} : balayage de liquidité observé.`);
  if (execRole?.awaitingClose) commentaryParts.push(`Attente de clôture ${execRole.tf} — aucun signal confirmé pour le moment.`);

  const reasoning = buildReasoningChain({ roles, exec, profileSpec, symbol });
  const marketRegime = classifyMarketRegime(exec.candleAnalysis?.closedCandles, exec.structure, exec.candleAnalysis?.atr14 || 0);
  const nestedMtfZones = findNestedMtfZones(perTf, profileSpec.roles.map((r) => r.tf));

  return {
    engine: '5Trade Market Structure Intelligence',
    symbol,
    provider,
    profile: profileSpec.id,
    profileLabel: profileSpec.label,
    timeframeProfile: activeStrategyProfile || {
      id: profileSpec.id,
      label: profileSpec.label,
      required: profileSpec.roles.map((r) => r.tf),
      optional: [],
      excluded: []
    },
    surveillanceOnly: true,
    signal: false,
    evaluatedAt: new Date(nowMs).toISOString(),
    roles,
    reasoning,
    marketRegime,
    nestedMtfZones,
    commentary: {
      headline: `${symbol || 'Marché'} · Surveillance active (${profileSpec.label})`,
      summary: commentaryParts.join(' '),
      awaitingClose: Boolean(execRole?.awaitingClose),
      surveillanceOnly: true,
      signal: false
    },
    candlestick: exec.candleAnalysis ? {
      latestClosed: exec.candleAnalysis.latestClosed,
      openCandle: exec.candleAnalysis.openCandle,
      patterns: exec.candleAnalysis.patterns || [],
      atr14: exec.candleAnalysis.atr14,
      awaitingClose: exec.candleAnalysis.awaitingClose
    } : null,
    structure: exec.structure || null,
    liquiditySmc: exec.liquiditySmc || null,
    chartPatterns: exec.chartPatterns || [],
    priceAction: exec.priceAction || null,
    reversal: exec.reversal || null
  };
}

/**
 * Dedicated Market Regime Intelligence Engine.
 */
function classifyMarketRegime(closedCandles = [], structure = {}, atr = 0) {
  if (!Array.isArray(closedCandles) || closedCandles.length < 10) {
    return { regime: 'DONNEES_INSUFFISANTES', volatility: 'UNKNOWN', atrRatio: null };
  }
  const recent = closedCandles.slice(-8);
  const avgRange = recent.reduce((acc, c) => acc + (c.h - c.l), 0) / recent.length;
  const atrRatio = atr > 0 ? Number((avgRange / atr).toFixed(2)) : 1;
  let volatility = 'NORMAL';
  if (atrRatio >= 1.45) volatility = 'HIGH';
  else if (atrRatio <= 0.65) volatility = 'LOW';

  let regime = 'RANGE';
  if (structure?.mssDetected) regime = 'TRANSITION';
  else if (atrRatio <= 0.65) regime = 'COMPRESSION';
  else if (atrRatio >= 1.5) regime = 'EXPANSION';
  else if (structure?.dominantTrend === 'BULLISH' || structure?.dominantTrend === 'BEARISH') regime = 'DIRECTIONNEL';

  return { regime, volatility, atrRatio };
}

function checkStrategyRegimeCompatibility(marketRegime = {}, declaredRegimes = []) {
  const current = marketRegime?.regime || 'DONNEES_INSUFFISANTES';
  if (current === 'DONNEES_INSUFFISANTES') return { compatible: false, reason: 'Données insuffisantes' };
  if (!Array.isArray(declaredRegimes) || !declaredRegimes.length) return { compatible: true, reason: 'Aucun régime restrictif déclaré' };
  const normalized = declaredRegimes.map((r) => String(r).toUpperCase());
  const compatible = normalized.includes(current);
  return {
    compatible,
    regime: current,
    reason: compatible ? `Régime ${current} compatible` : `Stratégie non adaptée au régime ${current}`
  };
}

function findNestedMtfZones(perTf = {}, tfs = []) {
  if (!Array.isArray(tfs) || tfs.length < 2) return [];
  const nested = [];
  const htf = tfs[0];
  const ltf = tfs[tfs.length - 1];
  const htfObjs = perTf[htf]?.liquiditySmc?.objects || [];
  const ltfObjs = perTf[ltf]?.liquiditySmc?.objects || [];
  for (const h of htfObjs) {
    if (!Number.isFinite(h.low) || !Number.isFinite(h.high)) continue;
    for (const l of ltfObjs) {
      if (!Number.isFinite(l.low) || !Number.isFinite(l.high)) continue;
      if (l.low >= h.low && l.high <= h.high) {
        nested.push({ htf: htf.toUpperCase(), htfObjectId: h.id, ltf: ltf.toUpperCase(), ltfObjectId: l.id, low: l.low, high: l.high });
      }
    }
  }
  return nested.slice(-6);
}

module.exports = {
  analyzeChartPatterns,
  classifyPriceAction,
  evaluateReversal,
  buildReasoningChain,
  classifyMarketRegime,
  checkStrategyRegimeCompatibility,
  findNestedMtfZones,
  analyzeMarketStructureIntelligence,
  evaluateSmcSweepObFvgRetest
};
// evaluateSmcSweepObFvgRetest est défini ci-dessous et attaché à la fin du fichier (voir suite du commit).
