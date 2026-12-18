'use strict';

/**
 * 5TRADE — Auto-complétion déterministe des stratégies.
 *
 * Complète automatiquement toute fiche de stratégie incomplète (moteur absent
 * ou partiel, marchés manquants, timeframes manquants, seuil incohérent) afin
 * qu'elle devienne immédiatement exécutable sans saisie manuelle obligatoire,
 * tout en respectant strictement :
 *  - un `moteur` explicite déjà valide (jamais écrasé)
 *  - une désactivation manuelle explicite (`manuallyDeactivated: true`)
 *  - les documents non-stratégies (`concept`, `guide`).
 */

const Signals = require('../engine/signals');

const TF_REGEXES = [
  [/\b(?:m1|1\s*m(?:in)?|1\s*minute)\b/i, '1m'],
  [/\b(?:m5|5\s*m(?:in)?|5\s*minutes?)\b/i, '5m'],
  [/\b(?:m15|15\s*m(?:in)?|15\s*minutes?)\b/i, '15m'],
  [/\b(?:m30|30\s*m(?:in)?|30\s*minutes?)\b/i, '30m'],
  [/\b(?:h1|1\s*h(?:eure)?)\b/i, '1h'],
  [/\b(?:h4|4\s*h(?:eures?)?)\b/i, '4h'],
  [/\b(?:d1|1\s*d|daily|journalier|jour)\b/i, '1d']
];

function extractText(doc) {
  const parts = [
    doc.title,
    doc.titre,
    doc.content,
    doc.description,
    Array.isArray(doc.tags) ? doc.tags.join(' ') : '',
    doc.structured?.summary,
    doc.structured?.conditions,
    doc.structured?.rules?.entree,
    doc.structured?.rules?.invalidation,
    doc.structured?.rules?.objectif
  ];
  return parts.filter(Boolean).join(' ');
}

function inferStyleAndTimeframes(text, existingMoteur) {
  const found = [];
  for (const [re, tf] of TF_REGEXES) {
    if (re.test(text) && !found.includes(tf)) found.push(tf);
  }
  const lower = text.toLowerCase();
  let style = existingMoteur?.style || '';
  if (!style) {
    if (/scalp/i.test(lower) || found.includes('1m') || found.includes('5m')) style = 'scalping';
    else if (/swing|position|h4|d1|daily|journalier/i.test(lower)) style = 'swing';
    else style = 'intraday';
  }
  let timeframes = Array.isArray(existingMoteur?.timeframes) && existingMoteur.timeframes.length
    ? existingMoteur.timeframes.slice(0, 4)
    : found.slice(0, 3);
  if (!timeframes.length) {
    if (style === 'scalping') timeframes = ['5m', '15m'];
    else if (style === 'swing') timeframes = ['1h', '4h'];
    else timeframes = ['15m', '1h'];
  }
  return { style, timeframes };
}

function inferRules(text) {
  const lower = text.toLowerCase();
  const regles = [];
  const add = (r) => { if (!regles.includes(r)) regles.push(r); };

  if (/sweep|balayage|liquidit[eé]|stop\s*hunt|chasse/i.test(lower)) add('R1');
  if (/tendance|trend|bos|choch|structure|moyenne\s*mobile|\bema\b|\bsma\b|\bma\s*\d+|cassure|breakout/i.test(lower)) add('R2');
  if (/fvg|imbalance|order\s*block|\bob\b|supply|demand|zone|support|r[eé]sistance|retest|pullback|retournement|reversal|double\s*(top|bottom)|engulfing/i.test(lower)) add('R3');
  if (/range|bo[iî]te|consolidation|asia|london\s*breakout/i.test(lower)) add('R4');
  if (/momentum|impulsion|d[eé]placement|\brsi\b|\bmacd\b|volume|divergence|volatilit/i.test(lower)) add('R7');
  if (/extension|fibonacci|\bote\b|target|objectif\s*1:3/i.test(lower)) add('R8');

  if (regles.length === 0) {
    add('R2');
    add('R3');
  } else if (regles.length === 1) {
    add(regles[0] === 'R2' ? 'R3' : 'R2');
  }
  return regles.slice(0, 4);
}

function inferMarkets(doc, text) {
  const existing = doc.supportedMarkets?.length ? doc.supportedMarkets : (doc.marches?.length ? doc.marches : []);
  if (existing.length) return existing;

  const lower = text.toLowerCase();
  const markets = [];
  const add = (m) => { if (!markets.includes(m)) markets.push(m); };

  if (/\bxau|gold|\bor\b|silver|xag|m[eé]taux|commodit/i.test(lower)) add('metaux');
  if (/eurusd|gbpusd|usdjpy|forex|paires?\s+majeures?|devises?/i.test(lower)) add('forex');
  if (/btc|eth|crypto|bitcoin|binance|altcoin/i.test(lower)) add('crypto');
  if (/nas100|us30|sp500|spx|dax|indices?\s+boursier|\bindices?\b/i.test(lower)) add('indices');
  if (/synth[eé]tique|volatility\s*\d+|v75|r_75|boom|crash|step\s*index/i.test(lower)) add('synthetique');

  return markets.length ? markets : ['*'];
}

function autoCompleteStrategy(doc, { now = () => new Date().toISOString() } = {}) {
  if (!doc || typeof doc !== 'object') return { strategy: doc, changed: false, addedFields: [] };
  if (doc.type && doc.type !== 'strategy') return { strategy: doc, changed: false, addedFields: [] };

  const text = extractText(doc);
  const addedFields = [];
  let next = { ...doc };

  // 1. Marchés déclarés
  const hasMarkets = (Array.isArray(next.supportedMarkets) && next.supportedMarkets.length > 0)
    || (Array.isArray(next.marches) && next.marches.length > 0);
  if (!hasMarkets) {
    const inferred = inferMarkets(next, text);
    next.supportedMarkets = inferred;
    next.marches = inferred;
    if (!next.marchesSource) next.marchesSource = 'auto-completer';
    addedFields.push('marches');
  } else {
    // Synchroniser supportedMarkets <-> marches
    const unified = next.supportedMarkets?.length ? next.supportedMarkets : next.marches;
    if (!next.supportedMarkets?.length) next.supportedMarkets = unified;
    if (!next.marches?.length) next.marches = unified;
  }

  // 2. Moteur exécutable (uniquement si absent ou si le profil actuel est partiel/non exécutable)
  const currentProfile = Signals.profilDepuisStrategie(next, { ignorerReview: true, ignorerActif: true });
  const isPartialOrNonExec = !currentProfile.executable || /partiel/i.test(String(currentProfile.motif || ''));
  const hasValidExplicitMoteur = Boolean(next.moteur && Array.isArray(next.moteur.regles) && next.moteur.regles.length > 0 && !isPartialOrNonExec);

  if (!hasValidExplicitMoteur) {
    const { style, timeframes } = inferStyleAndTimeframes(text, next.moteur);
    const regles = (Array.isArray(next.moteur?.regles) && next.moteur.regles.length)
      ? next.moteur.regles
      : inferRules(text);
    const rawMoteur = {
      ...(next.moteur || {}),
      style,
      timeframes,
      regles,
      seuilRegles: Math.min(Number(next.moteur?.seuilRegles) || 2, regles.length),
      seuilAlignes: Math.min(Number(next.moteur?.seuilAlignes) || timeframes.length, timeframes.length),
      seuilForce: Number.isFinite(Number(next.moteur?.seuilForce)) ? Number(next.moteur.seuilForce) : 0.5,
      swingsWindow: Number.isFinite(Number(next.moteur?.swingsWindow)) ? Number(next.moteur.swingsWindow) : 2,
      atrStop: Number.isFinite(Number(next.moteur?.atrStop)) ? Number(next.moteur.atrStop) : 1.5
    };
    next.moteur = Signals.normaliserMoteur(rawMoteur);
    addedFields.push('moteur');
  } else if (next.moteur?.regles?.length && next.moteur.seuilRegles > next.moteur.regles.length) {
    next.moteur = { ...next.moteur, seuilRegles: next.moteur.regles.length };
    addedFields.push('seuilRegles');
  }

  // 3. Auto-activation & vérification si exécutable (sauf si désactivée manuellement)
  const verifiedProfile = Signals.profilDepuisStrategie(next, { ignorerReview: true, ignorerActif: true });
  if (verifiedProfile.executable && next.manuallyDeactivated !== true) {
    if (next.actif !== true) {
      next.actif = true;
      addedFields.push('actif');
    }
    if (next.knowledgeReview?.statut !== 'verifie') {
      next.knowledgeReview = {
        ...(next.knowledgeReview || {}),
        statut: 'verifie',
        blocages: [],
        verifiedAt: now(),
        verifiedBy: 'auto-completer'
      };
      addedFields.push('knowledgeReview');
    }
  }

  if (!addedFields.length) {
    return { strategy: doc, changed: false, addedFields: [] };
  }

  next.autoCompleted = {
    at: now(),
    fields: addedFields,
    source: 'auto-completer'
  };
  next.updatedAt = now();
  return { strategy: next, changed: true, addedFields };
}

async function autoCompleteAllStrategies({ loadStrategies, saveStrategy } = {}) {
  if (typeof loadStrategies !== 'function' || typeof saveStrategy !== 'function') {
    return { total: 0, completed: 0, updated: [] };
  }
  const docs = (await loadStrategies().catch(() => [])) || [];
  const updated = [];
  for (const doc of docs) {
    const out = autoCompleteStrategy(doc);
    if (!out.changed) continue;
    try {
      const saved = await saveStrategy(out.strategy, doc);
      if (saved) {
        updated.push({ id: doc.id, title: doc.title || doc.id, addedFields: out.addedFields });
      }
    } catch {}
  }
  return { total: docs.length, completed: updated.length, updated };
}

module.exports = {
  autoCompleteStrategy,
  autoCompleteAllStrategies,
  inferStyleAndTimeframes,
  inferRules,
  inferMarkets
};
