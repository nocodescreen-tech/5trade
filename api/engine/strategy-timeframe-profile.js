'use strict';

const crypto = require('node:crypto');

const TF_ORDER = Object.freeze(['1w', '1d', '8h', '4h', '2h', '1h', '30m', '15m', '5m', '1m']);

const TF_ALIASES = Object.freeze({
  W1: '1w', '1W': '1w', WEEKLY: '1w',
  D1: '1d', '1D': '1d', DAILY: '1d',
  H8: '8h', '8H': '8h',
  H4: '4h', '4H': '4h',
  H2: '2h', '2H': '2h',
  H1: '1h', '1H': '1h',
  M30: '30m', '30M': '30m',
  M15: '15m', '15M': '15m',
  M5: '5m', '5M': '5m',
  M1: '1m', '1M': '1m'
});

const ROLE_KEYS = Object.freeze([
  'context',
  'reference',
  'structure',
  'zones',
  'liquidity',
  'confirmation',
  'trigger',
  'tracking'
]);

const ROLE_LABELS = Object.freeze({
  context: 'Contexte',
  reference: 'Bougie / Range de référence',
  structure: 'Structure',
  zones: 'Zones',
  liquidity: 'Liquidité',
  confirmation: 'Confirmation',
  trigger: 'Déclenchement',
  tracking: 'Suivi'
});

function normalizeTf(tf) {
  if (!tf) return null;
  const raw = String(tf).trim().toUpperCase();
  return TF_ALIASES[raw] || (TF_ORDER.includes(raw.toLowerCase()) ? raw.toLowerCase() : null);
}

function sortTfsDesc(tfs) {
  return [...new Set(tfs.filter(Boolean))].sort((a, b) => TF_ORDER.indexOf(a) - TF_ORDER.indexOf(b));
}

function createStrategyTimeframeProfile(spec = {}) {
  const id = String(spec.id || 'CUSTOM_PROFILE').trim().toUpperCase();
  const label = String(spec.label || id).trim();
  const strategy = spec.strategy ? String(spec.strategy).trim() : null;
  const version = String(spec.version || '1.0.0').trim();

  const excluded = sortTfsDesc((Array.isArray(spec.excluded) ? spec.excluded : []).map(normalizeTf));
  const excludedSet = new Set(excluded);

  const roles = {};
  for (const k of ROLE_KEYS) {
    const val = normalizeTf(spec.roles?.[k]);
    roles[k] = val && !excludedSet.has(val) ? val : null;
  }

  const rawRequired = (Array.isArray(spec.required) ? spec.required : []).map(normalizeTf).filter((t) => t && !excludedSet.has(t));
  const roleTfs = Object.values(roles).filter(Boolean);
  const required = sortTfsDesc(rawRequired.length ? rawRequired : roleTfs);
  const requiredSet = new Set(required);

  const optional = sortTfsDesc(
    (Array.isArray(spec.optional) ? spec.optional : [])
      .map(normalizeTf)
      .filter((t) => t && !excludedSet.has(t) && !requiredSet.has(t))
  );

  if (!required.length) {
    throw Error('Au moins une unité de temps obligatoire requise dans le profil');
  }

  const activeTimeframes = sortTfsDesc([...required, ...optional]);
  const profileRoles = activeTimeframes.map((tf) => {
    const matchedRoles = ROLE_KEYS.filter((k) => roles[k] === tf).map((k) => ROLE_LABELS[k]);
    return {
      tf,
      role: matchedRoles.length ? matchedRoles.join(' · ') : (optional.includes(tf) ? 'Facultatif' : 'Analyse'),
      required: requiredSet.has(tf)
    };
  });

  const canonical = JSON.stringify({ id, strategy, version, roles, required, optional, excluded });
  const profileHash = crypto.createHash('sha1').update(canonical).digest('hex').slice(0, 12);

  return {
    id,
    label,
    strategy,
    version,
    profileHash,
    roles,
    required,
    optional,
    excluded,
    activeTimeframes,
    profileRoles
  };
}

const PRESET_PROFILES = Object.freeze({
  CRT_D1_H1: createStrategyTimeframeProfile({
    id: 'CRT_D1_H1',
    label: 'CRT · D1 → H1',
    strategy: 'CRT',
    roles: { context: '1d', reference: '1d', structure: '1d', liquidity: '1h', confirmation: '1h', trigger: '1h', tracking: '1h' },
    required: ['1d', '1h']
  }),
  CRT_H4_M15: createStrategyTimeframeProfile({
    id: 'CRT_H4_M15',
    label: 'CRT · H4 → M15',
    strategy: 'CRT',
    roles: { context: '4h', reference: '4h', structure: '4h', zones: '4h', liquidity: '15m', confirmation: '15m', trigger: '15m', tracking: '15m' },
    required: ['4h', '15m']
  }),
  CRT_H1_M5: createStrategyTimeframeProfile({
    id: 'CRT_H1_M5',
    label: 'CRT · H1 → M5',
    strategy: 'CRT',
    roles: { context: '1h', reference: '1h', structure: '1h', confirmation: '5m', trigger: '5m', tracking: '5m' },
    required: ['1h', '5m']
  }),
  CRT_M15_M1: createStrategyTimeframeProfile({
    id: 'CRT_M15_M1',
    label: 'CRT · M15 → M1',
    strategy: 'CRT',
    roles: { context: '15m', reference: '15m', confirmation: '1m', trigger: '1m', tracking: '1m' },
    required: ['15m', '1m']
  }),
  SMC_INTRADAY: createStrategyTimeframeProfile({
    id: 'SMC_INTRADAY',
    label: 'SMC · H4 → H1 → M15 → M5',
    strategy: 'SMC',
    roles: { context: '4h', structure: '4h', zones: '1h', liquidity: '15m', confirmation: '15m', trigger: '5m', tracking: '5m' },
    required: ['4h', '1h', '15m', '5m']
  }),
  ICT_D1_H1_M15: createStrategyTimeframeProfile({
    id: 'ICT_D1_H1_M15',
    label: 'ICT · D1 → H1 → M15',
    strategy: 'ICT',
    roles: { context: '1d', zones: '1h', liquidity: '1h', confirmation: '15m', trigger: '15m' },
    required: ['1d', '1h', '15m']
  }),
  ICT_H4_M15_M1: createStrategyTimeframeProfile({
    id: 'ICT_H4_M15_M1',
    label: 'ICT · H4 → M15 → M1',
    strategy: 'ICT',
    roles: { context: '4h', zones: '4h', liquidity: '15m', confirmation: '15m', trigger: '1m' },
    required: ['4h', '15m', '1m']
  }),
  SWING_W1_D1_H4: createStrategyTimeframeProfile({
    id: 'SWING_W1_D1_H4',
    label: 'Swing · W1 → D1 → H4',
    strategy: 'SWING',
    roles: { context: '1w', structure: '1d', zones: '1d', confirmation: '4h', trigger: '4h' },
    required: ['1w', '1d', '8h', '4h']
  }),
  SCALP_M15_M5_M1: createStrategyTimeframeProfile({
    id: 'SCALP_M15_M5_M1',
    label: 'Scalp · M15 → M5 → M1',
    strategy: 'SCALP',
    roles: { context: '15m', zones: '5m', confirmation: '5m', trigger: '1m' },
    required: ['15m', '5m', '1m']
  }),
  MONO_M15: createStrategyTimeframeProfile({
    id: 'MONO_M15',
    label: 'Mono-timeframe · M15',
    strategy: 'EMA',
    roles: { context: '15m', structure: '15m', confirmation: '15m', trigger: '15m' },
    required: ['15m']
  })
});

function detectAllTfsInText(text) {
  const re = /\b(W1|D1|H8|H4|H2|H1|M30|M15|M5|M1|1w|1d|8h|4h|2h|1h|30m|15m|5m|1m)\b/gi;
  const found = [];
  let m;
  while ((m = re.exec(String(text || ''))) !== null) {
    const n = normalizeTf(m[1]);
    if (n && !found.includes(n)) found.push(n);
  }
  return found;
}

/**
 * Parses natural-language trader instructions into a strict Strategy Timeframe Profile.
 * Example: "J'utilise le CRT. Mon analyse se fait sur H4 et mes confirmations sur M15. Je n'utilise pas M5."
 */
function parseNaturalTimeframeInstruction(text = '') {
  const raw = String(text || '').trim();
  if (!raw) throw Error('Instruction requise');

  const upper = raw.toUpperCase();
  let strategy = 'CUSTOM';
  if (/\bCRT\b|CANDLE RANGE THEORY/.test(upper)) strategy = 'CRT';
  else if (/\bICT\b/.test(upper)) strategy = 'ICT';
  else if (/\bSMC\b/.test(upper)) strategy = 'SMC';
  else if (/SUPPLY\s*(&|ET)?\s*DEMAND/.test(upper)) strategy = 'SUPPLY_DEMAND';
  else if (/ORDER\s*BLOCK|\bOB\b/.test(upper)) strategy = 'ORDER_BLOCK';
  else if (/LIQUIDITY\s*SWEEP/.test(upper)) strategy = 'LIQUIDITY_SWEEP';
  else if (/BREAKOUT/.test(upper)) strategy = 'BREAKOUT_RETEST';
  else if (/\bEMA\b/.test(upper)) strategy = 'EMA';
  else if (/SCALP/.test(upper)) strategy = 'SCALPING';
  else if (/SWING/.test(upper)) strategy = 'SWING';

  const sentences = raw.split(/[.;\n]+/).map((s) => s.trim()).filter(Boolean);
  const excluded = [];
  const contextTfs = [];
  const confirmTfs = [];
  const triggerTfs = [];
  const otherTfs = [];

  for (const s of sentences) {
    const tfs = detectAllTfsInText(s);
    if (!tfs.length) continue;
    const lower = s.toLowerCase();
    if (/(n['’]utilise\s+pas|sans\s+utiliser|sans|pas\s+de|exclu|jamais|ignore|without|exclude|no\s+)/.test(lower)) {
      for (const t of tfs) excluded.push(t);
      continue;
    }
    // Sentence may have both analysis and confirmation clauses separated by "et" or ","
    const clauses = s.split(/\b(?:et|and|,)\b/i);
    for (const cl of clauses) {
      const clTfs = detectAllTfsInText(cl);
      if (!clTfs.length) continue;
      const clLow = cl.toLowerCase();
      if (/confirmation|confirme|confirm|rejet/.test(clLow)) {
        confirmTfs.push(...clTfs);
      } else if (/déclench|declench|entrée|entree|entry|trigger|exécution|execution/.test(clLow)) {
        triggerTfs.push(...clTfs);
      } else if (/analyse|contexte|biais|référence|reference|range|structure|tendance|zone/.test(clLow)) {
        contextTfs.push(...clTfs);
      } else {
        otherTfs.push(...clTfs);
      }
    }
  }

  const exclSet = new Set(excluded);
  const allPos = sortTfsDesc([...contextTfs, ...confirmTfs, ...triggerTfs, ...otherTfs].filter((t) => !exclSet.has(t)));
  if (!allPos.length) {
    throw Error('Aucune unité de temps exploitable détectée dans l’instruction');
  }

  const primaryCtx = contextTfs.find((t) => !exclSet.has(t)) || allPos[0];
  const primaryConf = confirmTfs.find((t) => !exclSet.has(t)) || allPos[allPos.length - 1];
  const primaryTrig = triggerTfs.find((t) => !exclSet.has(t)) || primaryConf;

  const profile = createStrategyTimeframeProfile({
    id: `${strategy}_${allPos.map((t) => t.toUpperCase()).join('_')}`,
    label: `${strategy} · ${allPos.map((t) => t.toUpperCase()).join(' → ')}`,
    strategy,
    roles: {
      context: primaryCtx,
      reference: strategy === 'CRT' ? primaryCtx : null,
      structure: primaryCtx,
      zones: primaryCtx,
      liquidity: primaryConf,
      confirmation: primaryConf,
      trigger: primaryTrig,
      tracking: primaryTrig
    },
    required: allPos,
    excluded: sortTfsDesc(excluded)
  });

  return {
    profile,
    requiresConfirmation: true,
    sourceText: raw
  };
}

/**
 * Extracts explicit timeframes from imported strategy rules without mutating the source.
 * Missing roles become separate researchHypotheses rather than silently imposed defaults.
 */
function extractTimeframesFromSource(sourceText = '') {
  const raw = String(sourceText || '').trim();
  const explicitTimeframes = sortTfsDesc(detectAllTfsInText(raw));
  const researchHypotheses = [];

  if (!explicitTimeframes.length) {
    researchHypotheses.push('Aucun timeframe explicite trouvé dans la source ; tester séparément des variantes (ex: H4→M15 ou H1→M5) en recherche.');
    return { explicitTimeframes: [], profile: null, researchHypotheses, originalMutated: false };
  }

  if (explicitTimeframes.length === 1) {
    const tf = explicitTimeframes[0];
    researchHypotheses.push(`Un seul timeframe explicite (${tf.toUpperCase()}) : hypothèse mono-timeframe conservée ; toute sous-unité doit être testée comme variante distincte.`);
    const profile = createStrategyTimeframeProfile({
      id: `IMPORTED_${tf.toUpperCase()}`,
      label: `Source · ${tf.toUpperCase()}`,
      roles: { context: tf, structure: tf, confirmation: tf, trigger: tf },
      required: [tf]
    });
    return { explicitTimeframes, profile, researchHypotheses, originalMutated: false };
  }

  const htf = explicitTimeframes[0];
  const ltf = explicitTimeframes[explicitTimeframes.length - 1];
  const profile = createStrategyTimeframeProfile({
    id: `IMPORTED_${explicitTimeframes.map((t) => t.toUpperCase()).join('_')}`,
    label: `Source · ${explicitTimeframes.map((t) => t.toUpperCase()).join(' → ')}`,
    roles: {
      context: htf,
      structure: htf,
      zones: explicitTimeframes.length >= 3 ? explicitTimeframes[1] : htf,
      confirmation: ltf,
      trigger: ltf
    },
    required: explicitTimeframes
  });

  return { explicitTimeframes, profile, researchHypotheses, originalMutated: false };
}

module.exports = {
  TF_ORDER,
  ROLE_KEYS,
  ROLE_LABELS,
  PRESET_PROFILES,
  normalizeTf,
  createStrategyTimeframeProfile,
  parseNaturalTimeframeInstruction,
  extractTimeframesFromSource
};
