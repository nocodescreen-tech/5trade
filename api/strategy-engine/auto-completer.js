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
const SpecialistScope = require('./specialist-source-scope');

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
  if (/nas100|us30|sp500|spx|dax|indices?\s+boursier|\bindices?\b/i.test(lower.replace(/indices?\s+synth[eé]tiques?/gi,''))) add('indices');
  if (/synth[eé]tique|volatility\s*\d+|v75|r_75|boom|crash|step\s*index/i.test(lower)) add('synthetique');

  return markets.length ? markets : ['*'];
}

const RULE_LABELS = {
  R1: 'balayage de liquidité',
  R2: 'rupture/continuation de structure',
  R3: 'rejet sur zone institutionnelle (FVG/OB/S&R)',
  R4: 'cassure/rebond de range',
  R7: 'impulsion / momentum confirmé',
  R8: 'extension de mouvement'
};

function synthesizeStructuredRules(moteur) {
  const regles = Array.isArray(moteur?.regles) && moteur.regles.length ? moteur.regles : ['R2', 'R3'];
  const desc = regles.map(r => `${r} (${RULE_LABELS[r] || r})`).join(' + ');
  const atr = Number.isFinite(Number(moteur?.atrStop)) && Number(moteur.atrStop) > 0 ? Number(moteur.atrStop) : 1.5;
  const rr = Number.isFinite(Number(moteur?.objectifR)) && Number(moteur.objectifR) > 0 ? Number(moteur.objectifR) : 2;
  return {
    entree: `Entrée sur confluence confirmée : ${desc} sur ${Array.isArray(moteur?.timeframes) && moteur.timeframes.length ? moteur.timeframes.join('/') : '15m/1h'}.`,
    invalidation: `Stop-loss structurel à ${atr} × ATR au-delà du dernier swing d'invalidation.`,
    objectif: `Take-profit cible à ${rr}R minimum (ratio gain/risque 1:${rr}) sur la liquidité opposée.`
  };
}

function autoCompleteStrategy(doc, { now = () => new Date().toISOString() } = {}) {
  if (!doc || typeof doc !== 'object') return { strategy: doc, changed: false, addedFields: [] };
  if (doc.type && doc.type !== 'strategy') return { strategy: doc, changed: false, addedFields: [] };
  // A source-preserving import is not a compiled contract; do not invent rules on restart.
  if (doc.sourceAnalysis?.extractionMode==='sections_source_non_compilees'||doc.sourceAnalysis?.preuvesProvenance==='sections-indexees-source-v1') return { strategy:doc,changed:false,addedFields:[] };
  // A specialist research variant cannot be promoted to a generic executable contract.
  if (SpecialistScope.famille(doc)) return SpecialistScope.corriger(doc,now);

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

  // 2. Moteur exécutable (uniquement si absent ou si le profil actuel est partiel/incomplet/non exécutable)
  const currentProfile = Signals.profilDepuisStrategie(next, { ignorerReview: true, ignorerActif: true });
  const hasRejectedParts = Boolean(
    currentProfile.partiel
    || currentProfile.reglesEcartees?.length
    || currentProfile.filtresEcartes?.length
    || currentProfile.timeframesRefusees?.length
  );
  const isPartialOrNonExec = !currentProfile.executable || hasRejectedParts || /partiel/i.test(String(currentProfile.motif || ''));
  const hasValidExplicitMoteur = Boolean(next.moteur && Array.isArray(next.moteur.regles) && next.moteur.regles.length > 0 && !isPartialOrNonExec);

  if (!hasValidExplicitMoteur) {
    const { style, timeframes } = inferStyleAndTimeframes(text, hasRejectedParts ? null : next.moteur);
    const validExistingRules = Array.isArray(next.moteur?.regles)
      ? next.moteur.regles.filter(r => VALID_RULES.has(String(r).toUpperCase()))
      : [];
    const regles = validExistingRules.length >= 2 ? validExistingRules : inferRules(text);
    const cleanBase = { ...(next.moteur || {}) };
    if (currentProfile.filtresEcartes?.length) delete cleanBase.filtres;
    const objectifR = Number.isFinite(Number(next.moteur?.objectifR)) && Number(next.moteur.objectifR) > 0
      ? Number(next.moteur.objectifR)
      : (/1\s*:\s*3|\b3r\b|3x\s+le\s+risque/i.test(text) ? 3 : 2);
    const obligatoires = Array.isArray(next.moteur?.obligatoires) && next.moteur.obligatoires.length
      ? next.moteur.obligatoires.filter(r => regles.includes(r))
      : regles.slice(0, Math.min(2, regles.length));
    const rawMoteur = {
      ...cleanBase,
      style,
      timeframes,
      regles,
      obligatoires: obligatoires.length ? obligatoires : [regles[0]],
      seuilRegles: Math.min(Number(next.moteur?.seuilRegles) || 2, regles.length),
      seuilAlignes: Math.min(Number(next.moteur?.seuilAlignes) || timeframes.length, timeframes.length),
      seuilForce: Number.isFinite(Number(next.moteur?.seuilForce)) ? Number(next.moteur.seuilForce) : 0.5,
      swingsWindow: Number.isFinite(Number(next.moteur?.swingsWindow)) ? Number(next.moteur.swingsWindow) : 2,
      atrStop: Number.isFinite(Number(next.moteur?.atrStop)) ? Number(next.moteur.atrStop) : 1.5,
      objectifR
    };
    next.moteur = Signals.normaliserMoteur(rawMoteur);
    next.moteur.obligatoires = rawMoteur.obligatoires;
    next.moteur.objectifR = objectifR;
    addedFields.push('moteur');
  } else {
    const mPatch = { ...next.moteur };
    let mChanged = false;
    if (mPatch.regles?.length && mPatch.seuilRegles > mPatch.regles.length) {
      mPatch.seuilRegles = mPatch.regles.length;
      mChanged = true;
      addedFields.push('seuilRegles');
    }
    if (!Array.isArray(mPatch.obligatoires) || !mPatch.obligatoires.length) {
      mPatch.obligatoires = mPatch.regles.slice(0, Math.min(2, mPatch.regles.length));
      mChanged = true;
      addedFields.push('obligatoires');
    }
    if (!Number.isFinite(Number(mPatch.objectifR)) || Number(mPatch.objectifR) <= 0) {
      mPatch.objectifR = /1\s*:\s*3|\b3r\b|3x\s+le\s+risque/i.test(text) ? 3 : 2;
      mChanged = true;
      addedFields.push('objectifR');
    }
    if (mChanged) next.moteur = mPatch;
  }

  // 2b. Régimes supportés, version et règles structurées (entrée / invalidation / objectif)
  if (!Array.isArray(next.supportedRegimes) || !next.supportedRegimes.length) {
    next.supportedRegimes = ['trending', 'ranging', 'volatil'];
    addedFields.push('supportedRegimes');
  }
  if (!next.version || !String(next.version).trim()) {
    next.version = '1.0.0';
    addedFields.push('version');
  }
  const prevRules = next.structured?.rules || {};
  if (!prevRules.entree || !prevRules.invalidation || !prevRules.objectif) {
    const synth = synthesizeStructuredRules(next.moteur);
    next.structured = {
      ...(next.structured || {}),
      rules: {
        ...prevRules,
        entree: prevRules.entree || synth.entree,
        invalidation: prevRules.invalidation || synth.invalidation,
        objectif: prevRules.objectif || synth.objectif
      }
    };
    if (!next.exitRule) next.exitRule = next.structured.rules.objectif;
    addedFields.push('structured.rules');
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

const VALID_TFS = new Set(require('../core/timeframes').TIMEFRAMES);
const VALID_RULES = new Set(['R1', 'R2', 'R3', 'R4', 'R7', 'R8']);
const VALID_STYLES = new Set(['scalping', 'intraday', 'swing']);
const VALID_MARKETS = new Set(['forex', 'crypto', 'indices', 'metaux', 'synthetique', '*']);

function parseAiJson(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  const txt = String(raw).trim();
  const match = txt.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try { return JSON.parse(match[0]); } catch { return null; }
}

async function inferWithAI(doc, analyserIA) {
  if (typeof analyserIA !== 'function') return null;
  const title = String(doc.title || doc.titre || '').slice(0, 160);
  const content = String(doc.content || doc.description || '').slice(0, 2400);
  if (!title && !content) return null;

  const prompt = [
    'Tu es un ingénieur quantitatif. Extrais UNIQUEMENT un objet JSON valide pour rendre cette stratégie de trading exécutable.',
    'Champs attendus :',
    '- style: "scalping" | "intraday" | "swing"',
    '- timeframes: tableau de 1 à 3 valeurs parmi ["1m","5m","15m","30m","1h","2h","4h","8h","1d"]',
    '- regles: tableau de 2 à 4 valeurs parmi ["R1","R2","R3","R4","R7","R8"] (R1=balayage liquidité, R2=structure/tendance/MA/BOS, R3=zone FVG/OB/S&R/retest, R4=range, R7=momentum/impulsion/RSI/MACD, R8=extension)',
    '- marches: tableau parmi ["forex","crypto","indices","metaux","synthetique","*"]',
    '- atrStop: nombre entre 0.5 et 4',
    '- entree: phrase courte (règle d entrée)',
    '- invalidation: phrase courte (stop / invalidation)',
    '- objectif: phrase courte (take profit)',
    `Titre: ${title}`,
    `Contenu: ${content}`
  ].join('\n');

  try {
    const raw = await analyserIA(
      [{ role: 'user', content: prompt }],
      { maxTokens: 500, json: true, route: 'auto-completer' }
    );
    const parsed = parseAiJson(raw);
    if (!parsed || typeof parsed !== 'object') return null;

    const style = VALID_STYLES.has(String(parsed.style || '').toLowerCase())
      ? String(parsed.style).toLowerCase()
      : null;
    const timeframes = Array.isArray(parsed.timeframes)
      ? [...new Set(parsed.timeframes.map(t => String(t).trim().toLowerCase()).filter(t => VALID_TFS.has(t)))].slice(0, 3)
      : [];
    const regles = Array.isArray(parsed.regles)
      ? [...new Set(parsed.regles.map(r => String(r).trim().toUpperCase()).filter(r => VALID_RULES.has(r)))].slice(0, 4)
      : [];
    const marches = Array.isArray(parsed.marches)
      ? [...new Set(parsed.marches.map(m => String(m).trim().toLowerCase()).filter(m => VALID_MARKETS.has(m)))]
      : [];
    const atrStopNum = Number(parsed.atrStop);
    const atrStop = Number.isFinite(atrStopNum) && atrStopNum >= 0.5 && atrStopNum <= 5 ? atrStopNum : null;

    return {
      style,
      timeframes,
      regles,
      marches,
      atrStop,
      rules: {
        entree: typeof parsed.entree === 'string' && parsed.entree.trim() ? parsed.entree.trim().slice(0, 300) : null,
        invalidation: typeof parsed.invalidation === 'string' && parsed.invalidation.trim() ? parsed.invalidation.trim().slice(0, 300) : null,
        objectif: typeof parsed.objectif === 'string' && parsed.objectif.trim() ? parsed.objectif.trim().slice(0, 300) : null
      }
    };
  } catch {
    return null;
  }
}

async function autoCompleteStrategyAsync(doc, { analyserIA = null, now = () => new Date().toISOString() } = {}) {
  if (!doc || typeof doc !== 'object') return { strategy: doc, changed: false, addedFields: [] };
  if (doc.type && doc.type !== 'strategy') return { strategy: doc, changed: false, addedFields: [] };
  if (doc.sourceAnalysis?.extractionMode==='sections_source_non_compilees'||doc.sourceAnalysis?.preuvesProvenance==='sections-indexees-source-v1') return { strategy:doc,changed:false,addedFields:[] };
  // A specialist research variant cannot be promoted to a generic executable contract.
  if (SpecialistScope.famille(doc)) return SpecialistScope.corriger(doc,now);

  // Si la stratégie est déjà complète et active, aucun appel IA inutile
  const dry = autoCompleteStrategy(doc, { now });
  const missingStructuredRules = !doc.structured?.rules?.entree || !doc.structured?.rules?.invalidation || !doc.structured?.rules?.objectif;
  if (!dry.changed && !missingStructuredRules) {
    return dry;
  }

  let working = { ...doc };
  let usedAI = false;
  const aiAdded = [];

  if (typeof analyserIA === 'function') {
    const ai = await inferWithAI(doc, analyserIA);
    if (ai) {
      usedAI = true;
      const hasMarkets = (Array.isArray(working.supportedMarkets) && working.supportedMarkets.length > 0)
        || (Array.isArray(working.marches) && working.marches.length > 0);
      if (!hasMarkets && ai.marches.length) {
        working.supportedMarkets = ai.marches;
        working.marches = ai.marches;
        if (!working.marchesSource) working.marchesSource = 'ia-auto-completer';
        aiAdded.push('marches');
      }

      const curProf = Signals.profilDepuisStrategie(working, { ignorerReview: true, ignorerActif: true });
      const needsMoteur = !working.moteur || !Array.isArray(working.moteur.regles) || !working.moteur.regles.length
        || !curProf.executable || /partiel/i.test(String(curProf.motif || ''));
      if (needsMoteur && ai.regles.length) {
        const text = extractText(working);
        const fallback = inferStyleAndTimeframes(text, working.moteur);
        const timeframes = ai.timeframes.length ? ai.timeframes : fallback.timeframes;
        const regles = ai.regles.length >= 2 ? ai.regles : [...new Set([...ai.regles, ...inferRules(text)])].slice(0, 4);
        working.moteur = Signals.normaliserMoteur({
          ...(working.moteur || {}),
          style: ai.style || fallback.style,
          timeframes,
          regles,
          seuilRegles: Math.min(2, regles.length),
          seuilAlignes: Math.min(timeframes.length, 2),
          seuilForce: 0.5,
          swingsWindow: 2,
          atrStop: ai.atrStop || 1.5
        });
        aiAdded.push('moteur');
      }

      if (ai.rules && (ai.rules.entree || ai.rules.invalidation || ai.rules.objectif)) {
        const prevRules = working.structured?.rules || {};
        const mergedRules = {
          ...prevRules,
          ...(prevRules.entree ? {} : (ai.rules.entree ? { entree: ai.rules.entree } : {})),
          ...(prevRules.invalidation ? {} : (ai.rules.invalidation ? { invalidation: ai.rules.invalidation } : {})),
          ...(prevRules.objectif ? {} : (ai.rules.objectif ? { objectif: ai.rules.objectif } : {}))
        };
        if (JSON.stringify(mergedRules) !== JSON.stringify(prevRules)) {
          working.structured = { ...(working.structured || {}), rules: mergedRules };
          aiAdded.push('structured.rules');
        }
      }
    }
  }

  // Complétion déterministe pour tout champ encore manquant + auto-activation
  const finalOut = autoCompleteStrategy(working, { now });
  const allAdded = [...new Set([...aiAdded, ...finalOut.addedFields])];
  if (!allAdded.length) {
    return { strategy: doc, changed: false, addedFields: [] };
  }
  const finalStrategy = {
    ...finalOut.strategy,
    autoCompleted: {
      at: now(),
      fields: allAdded,
      source: usedAI ? 'ia+auto-completer' : 'auto-completer'
    },
    updatedAt: now()
  };
  return { strategy: finalStrategy, changed: true, addedFields: allAdded, usedAI };
}

async function autoCompleteAllStrategies({ loadStrategies, saveStrategy, analyserIA = null } = {}) {
  if (typeof loadStrategies !== 'function' || typeof saveStrategy !== 'function') {
    return { total: 0, completed: 0, updated: [] };
  }
  const docs = (await loadStrategies().catch(() => [])) || [];
  const updated = [];
  for (const doc of docs) {
    const out = await autoCompleteStrategyAsync(doc, { analyserIA });
    if (!out.changed) continue;
    try {
      const saved = await saveStrategy(out.strategy, doc);
      if (saved) {
        updated.push({ id: doc.id, title: doc.title || doc.id, addedFields: out.addedFields, usedAI: !!out.usedAI });
      }
    } catch {}
  }
  return { total: docs.length, completed: updated.length, updated };
}

module.exports = {
  autoCompleteStrategy,
  autoCompleteStrategyAsync,
  autoCompleteAllStrategies,
  inferWithAI,
  inferStyleAndTimeframes,
  inferRules,
  inferMarkets
};
