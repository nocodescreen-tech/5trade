'use strict';
/**
 * 5TRADE PRO V2.0 — Complétion assistée par IA (et repli déterministe) des contrats de stratégie.
 *
 * Règle de sécurité stricte :
 *   - Complète uniquement les champs manquants d'une fiche (marchés, UT MTF, règles R1..R9, SL/TP/R:R).
 *   - Ne modifie jamais un champ déjà explicitement défini par l'utilisateur.
 *   - N'active JAMAIS une version `validee` ni la publication live sans qualification OOS.
 */

const Signals = require('../engine/signals');
const Contracts = require('./strategy-contract');
const { parseJSON } = require('../core/json-ia');

const VALID_RULES = ['R1', 'R2', 'R3', 'R4', 'R7', 'R8', 'R9'];
const VALID_CLASSES = ['forex', 'metaux', 'indices', 'energies', 'crypto'];
const VALID_TF = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'];

function inferFromText(doc) {
  const txt = `${doc?.title || ''} ${doc?.content || ''}`.toLowerCase();
  const marches = [];
  if (/\b(xau|or|gold|silver|xag|metaux)\b/i.test(txt)) marches.push('metaux');
  if (/\b(eurusd|gbpusd|usdjpy|forex|fx|paire|devise)\b/i.test(txt)) marches.push('forex');
  if (!marches.length) marches.push('metaux', 'forex');

  const regles = [];
  if (/liquidit|sweep|balayage|stop hunt/i.test(txt)) regles.push('R1');
  if (/bos|choch|cassure|structure|breakout/i.test(txt)) regles.push('R2');
  if (/order block|ob\b|fvg|fair value|zone/i.test(txt)) regles.push('R3');
  if (/premium|discount|ote|fibonacci|range/i.test(txt)) regles.push('R4');
  if (/deplacement|displacement|impulsion|engulf/i.test(txt)) regles.push('R7');
  if (/bollinger|moyenne|extension|reversion|rsi/i.test(txt)) regles.push('R8');
  if (/ema|croisement|moving average/i.test(txt)) regles.push('R9');
  if (regles.length < 2) {
    for (const r of ['R2', 'R3', 'R4']) {
      if (!regles.includes(r)) regles.push(r);
    }
  }

  return {
    marches,
    timeframes: { context: ['1h'], confirmation: ['15m'], execution: ['5m'] },
    regles: regles.slice(0, 4),
    obligatoires: [regles[0]],
    seuilForce: 0.55,
    atrStop: 1.5,
    rrMin: 2.0,
    exitRule: 'TP1 à 1R, TP2 à 2R, invalidation sur cassure du stop ATR'
  };
}

async function proposeWithAI(doc, analyserIA) {
  const prompt = `Tu complètes un contrat technique de stratégie de trading pour qualification Walk-Forward.
Ne retourne QUE du JSON strict sans texte autour :
{
  "marches": ["metaux"|"forex"|"indices"|"crypto"],
  "timeframes": { "context": ["1h"], "confirmation": ["15m"], "execution": ["5m"] },
  "regles": ["R1"|"R2"|"R3"|"R4"|"R7"|"R8"|"R9"],
  "obligatoires": ["R2"],
  "seuilForce": 0.55,
  "atrStop": 1.5,
  "rrMin": 2.0,
  "exitRule": "règle de sortie claire"
}
Stratégie :
Titre: ${String(doc?.title || '').slice(0, 150)}
Contenu: ${String(doc?.content || '').slice(0, 2500)}`;

  const raw = await analyserIA([{ role: 'user', content: prompt }], {
    maxTokens: 600,
    json: true,
    route: 'structuration-web'
  });
  const parsed = typeof raw === 'string' ? parseJSON(raw) : raw;
  if (!parsed || typeof parsed !== 'object') return null;

  const marches = Array.isArray(parsed.marches)
    ? parsed.marches.filter(m => VALID_CLASSES.includes(m))
    : [];
  const regles = Array.isArray(parsed.regles)
    ? [...new Set(parsed.regles.filter(r => VALID_RULES.includes(r)))]
    : [];
  const obligatoires = Array.isArray(parsed.obligatoires)
    ? parsed.obligatoires.filter(r => regles.includes(r))
    : [];

  const cleanTfList = arr => (Array.isArray(arr) ? arr.filter(t => VALID_TF.includes(t)).slice(0, 1) : []);
  const tfObj = parsed.timeframes && typeof parsed.timeframes === 'object' ? {
    context: cleanTfList(parsed.timeframes.context),
    confirmation: cleanTfList(parsed.timeframes.confirmation),
    execution: cleanTfList(parsed.timeframes.execution)
  } : null;

  return {
    marches: marches.length ? marches : null,
    timeframes: tfObj && tfObj.execution.length ? tfObj : null,
    regles: regles.length ? regles : null,
    obligatoires: obligatoires.length ? obligatoires : (regles.length ? [regles[0]] : null),
    seuilForce: Number.isFinite(Number(parsed.seuilForce)) ? Math.min(0.9, Math.max(0.35, Number(parsed.seuilForce))) : null,
    atrStop: Number.isFinite(Number(parsed.atrStop)) ? Math.min(4, Math.max(0.5, Number(parsed.atrStop))) : null,
    rrMin: Number.isFinite(Number(parsed.rrMin)) ? Math.min(5, Math.max(1.5, Number(parsed.rrMin))) : null,
    exitRule: typeof parsed.exitRule === 'string' && parsed.exitRule.trim() ? parsed.exitRule.trim().slice(0, 240) : null
  };
}

async function completeStrategyContract(doc, { analyserIA = null } = {}) {
  if (!doc || typeof doc !== 'object') throw new Error('Stratégie requise');
  const fallback = inferFromText(doc);
  let aiProposal = null;
  let mode = 'deterministic-fallback';

  if (typeof analyserIA === 'function') {
    try {
      aiProposal = await proposeWithAI(doc, analyserIA);
      if (aiProposal) mode = 'ai-assisted';
    } catch (_) {
      aiProposal = null;
    }
  }

  const pick = (key) => (aiProposal && aiProposal[key] != null ? aiProposal[key] : fallback[key]);
  const addedFields = [];
  const next = { ...doc };

  if (!Array.isArray(next.marches) || !next.marches.length) {
    next.marches = pick('marches');
    addedFields.push('marches');
  }

  const prevMoteur = next.moteur && typeof next.moteur === 'object' ? { ...next.moteur } : {};
  if (!Array.isArray(prevMoteur.regles) || !prevMoteur.regles.length) {
    prevMoteur.regles = pick('regles');
    addedFields.push('moteur.regles');
  }
  if (!Array.isArray(prevMoteur.obligatoires) || !prevMoteur.obligatoires.length) {
    prevMoteur.obligatoires = pick('obligatoires').filter(r => prevMoteur.regles.includes(r));
    if (!prevMoteur.obligatoires.length) prevMoteur.obligatoires = [prevMoteur.regles[0]];
    addedFields.push('moteur.obligatoires');
  }
  if (!prevMoteur.timeframes || (Array.isArray(prevMoteur.timeframes) && !prevMoteur.timeframes.length)) {
    prevMoteur.timeframes = pick('timeframes');
    addedFields.push('moteur.timeframes');
  }
  if (!Number.isFinite(Number(prevMoteur.seuilForce))) {
    prevMoteur.seuilForce = pick('seuilForce');
    addedFields.push('moteur.seuilForce');
  }
  if (!Number.isFinite(Number(prevMoteur.atrStop))) {
    prevMoteur.atrStop = pick('atrStop');
    addedFields.push('moteur.atrStop');
  }
  if (!Number.isFinite(Number(prevMoteur.rrMin))) {
    prevMoteur.rrMin = pick('rrMin');
    addedFields.push('moteur.rrMin');
  }

  next.moteur = Signals.normaliserMoteur(prevMoteur);
  next.moteur.rrMin = prevMoteur.rrMin || 2.0;

  if (!next.exitRule) {
    next.exitRule = pick('exitRule');
    addedFields.push('exitRule');
  }

  // Validation via Contracts.valider (ne force jamais versionEtat='validee')
  const contractCheck = Contracts.valider({
    id: next.id || 'draft',
    name: next.title || next.name || 'Stratégie',
    version: next.version || '1.0.0',
    supportedMarkets: next.marches,
    timeframes: next.moteur.timeframes,
    requiredConditions: next.moteur.obligatoires.length ? next.moteur.obligatoires : next.moteur.regles,
    riskModel: { stopLoss: `${next.moteur.atrStop} ATR`, takeProfit: `${next.moteur.rrMin}R` }
  });

  next.aiCompletion = {
    completedAt: new Date().toISOString(),
    mode,
    addedFields,
    requiresOosValidation: true,
    contractOk: contractCheck.ok,
    contractErrors: contractCheck.erreurs
  };
  next.knowledgeReview = {
    ...(next.knowledgeReview || {}),
    statut: contractCheck.ok ? 'pret_pour_qualification' : 'a_verifier',
    completude: contractCheck.ok
  };

  return { strategy: next, addedFields, mode, contractCheck };
}

module.exports = { completeStrategyContract, inferFromText };
