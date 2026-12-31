'use strict';

/**
 * Missing Capability Resolver (5Trade V3).
 * Decomposes any strategy description into ordered concepts/operators,
 * reuses validated operators from OperatorMemory, or builds/validates new declarative operators.
 */
const CONCEPT_CATALOG = [
  { pattern: /\b(crt|candle\s+range\s+theory)\b/i, operatorId: 'CRT_RANGE', primitive: 'crt_range', role: 'context', stage: 1 },
  { pattern: /\b(hh\s*\/?\s*hl|lh\s*\/?\s*ll|higher\s+high|lower\s+low|structure\s+de\s+march[eé])\b/i, operatorId: 'HH_HL_LH_LL', primitive: 'market_structure_sequence', role: 'context', stage: 1 },
  { pattern: /\b(ema\s*9\s*\/?\s*21|ema\s+cross|croisement\s+ema|moyenne\s+mobile|\bema\b)\b/i, operatorId: 'EMA_9_21', primitive: 'ema_cross', role: 'context', stage: 1 },
  { pattern: /\b(vwap)\b/i, operatorId: 'VWAP', primitive: 'vwap_band', role: 'context', stage: 1 },
  { pattern: /\b(poc|tpo|vah|val|volume\s+profile|market\s+profile)\b/i, operatorId: 'POC_TPO_VAH_VAL', primitive: 'volume_profile', role: 'context', stage: 1 },
  { pattern: /\b(wyckoff\s+spring)\b/i, operatorId: 'WYCKOFF_SPRING', primitive: 'sweep_reclaim', role: 'liquidity', stage: 2 },
  { pattern: /\b(turtle\s+soup)\b/i, operatorId: 'TURTLE_SOUP', primitive: 'sweep_reclaim', role: 'liquidity', stage: 2 },
  { pattern: /\b(bsl|ssl|buy\s+side\s+liquidity|sell\s+side\s+liquidity)\b/i, operatorId: 'BSL_SSL', primitive: 'liquidity_levels', role: 'liquidity', stage: 2 },
  { pattern: /\b(liquidity\s+sweep|sweep|balayage|eqh|eql)\b/i, operatorId: 'TURTLE_SOUP', primitive: 'sweep_reclaim', role: 'liquidity', stage: 2 },
  { pattern: /\b(choch|change\s+of\s+character|changement\s+de\s+caract[eè]re)\b/i, operatorId: 'CHOCH', primitive: 'structure_shift', role: 'structure', stage: 3 },
  { pattern: /\b(mss|market\s+structure\s+shift)\b/i, operatorId: 'MSS', primitive: 'structure_shift', role: 'structure', stage: 3 },
  { pattern: /\b(bos|break\s+of\s+structure|cassure\s+de\s+structure)\b/i, operatorId: 'BOS', primitive: 'structure_break', role: 'structure', stage: 3 },
  { pattern: /\b(displacement|d[eé]placement|impulsion\s+forte)\b/i, operatorId: 'DISPLACEMENT', primitive: 'displacement', role: 'structure', stage: 3 },
  { pattern: /\b(breakout\s+retest|cassure\s*[-+]?\s*retest)\b/i, operatorId: 'BREAKOUT_RETEST', primitive: 'breakout_retest', role: 'structure', stage: 3 },
  { pattern: /\b(ifvg|inverse\s+fvg|inverse\s+fair\s+value\s+gap)\b/i, operatorId: 'IFVG', primitive: 'imbalance_flip', role: 'zones', stage: 4 },
  { pattern: /\b(breaker\s+block)\b/i, operatorId: 'BREAKER_BLOCK', primitive: 'order_block', role: 'zones', stage: 4 },
  { pattern: /\b(mitigation\s+block)\b/i, operatorId: 'MITIGATION_BLOCK', primitive: 'order_block', role: 'zones', stage: 4 },
  { pattern: /\b(supply\s*\/?\s*demand|offre\s+et\s+demande)\b/i, operatorId: 'SUPPLY_DEMAND', primitive: 'supply_demand', role: 'zones', stage: 4 },
  { pattern: /\b(s\s*\/\s*r|support\s*\/?\s*r[eé]sistance)\b/i, operatorId: 'SR_LEVEL', primitive: 'sr_level', role: 'zones', stage: 4 },
  { pattern: /\b(order\s+block|\bob\b)\b/i, operatorId: 'OB', primitive: 'order_block', role: 'zones', stage: 4 },
  { pattern: /\b(fvg|fair\s+value\s+gap)\b/i, operatorId: 'FVG', primitive: 'imbalance_gap', role: 'zones', stage: 4 },
  { pattern: /\b(premium\s*\/?\s*discount|zone\s+discount|zone\s+premium)\b/i, operatorId: 'PREMIUM_DISCOUNT', primitive: 'premium_discount', role: 'confirmation', stage: 5 },
  { pattern: /\b(fibonacci\s+ote|\bote\b|optimal\s+trade\s+entry|fibonacci)\b/i, operatorId: 'FIB_OTE', primitive: 'fib_retracement_zone', role: 'confirmation', stage: 5 },
  { pattern: /\b(rsi|relative\s+strength\s+index)\b/i, operatorId: 'RSI', primitive: 'rsi', role: 'confirmation', stage: 5 },
  { pattern: /\b(macd)\b/i, operatorId: 'MACD', primitive: 'macd', role: 'confirmation', stage: 5 },
  { pattern: /\b(bollinger(\s+bands?)?|bandes\s+de\s+bollinger)\b/i, operatorId: 'BOLLINGER_BANDS', primitive: 'bollinger', role: 'confirmation', stage: 5 },
  { pattern: /\b(donchian(\s+channels?)?|canal\s+donchian)\b/i, operatorId: 'DONCHIAN_CHANNELS', primitive: 'donchian', role: 'confirmation', stage: 5 },
  { pattern: /\b(atr|average\s+true\s+range)\b/i, operatorId: 'ATR', primitive: 'atr', role: 'confirmation', stage: 5 },
  { pattern: /\b(stochastique|stochastic|\bstoch\b)\b/i, operatorId: 'STOCHASTIC', primitive: 'stochastic_operator', role: 'confirmation', stage: 5 },
  { pattern: /\b(adx|average\s+directional\s+index)\b/i, operatorId: 'ADX', primitive: 'adx_operator', role: 'confirmation', stage: 5 },
  { pattern: /\b(ichimoku|kumo|tenkan|kijun)\b/i, operatorId: 'ICHIMOKU', primitive: 'ichimoku_operator', role: 'context', stage: 1 },
  { pattern: /\b(supertrend|super\s+trend)\b/i, operatorId: 'SUPERTREND', primitive: 'supertrend_operator', role: 'context', stage: 1 },
  { pattern: /\b(points?\s+pivots?|pivot\s+points?)\b/i, operatorId: 'PIVOT_POINTS', primitive: 'pivot_points_operator', role: 'zones', stage: 4 },
  { pattern: /\b(cci|commodity\s+channel\s+index)\b/i, operatorId: 'CCI', primitive: 'cci_operator', role: 'confirmation', stage: 5 },
  { pattern: /\b(divergence[s]?)\b/i, operatorId: 'DIVERGENCE', primitive: 'rsi_divergence', role: 'confirmation', stage: 5 },
  { pattern: /\b(trendline[s]?|ligne\s+de\s+tendance|droite\s+de\s+tendance)\b/i, operatorId: 'TRENDLINE', primitive: 'trendline_break_retest', role: 'structure', stage: 3 },
  { pattern: /\b(equal\s+highs?|equal\s+lows?|eqh|eql)\b/i, operatorId: 'EQUAL_HIGHS_LOWS', primitive: 'eqh_eql_pool', role: 'liquidity', stage: 2 },
  { pattern: /\b(killzone[s]?|london\s+session|new\s+york\s+session|asia\s+session)\b/i, operatorId: 'KILLZONE', primitive: 'session_killzone', role: 'context', stage: 1 },
  { pattern: /\b(opening\s+gap|\bgap\b)\b/i, operatorId: 'GAP_OPENING', primitive: 'opening_gap', role: 'liquidity', stage: 2 },
  { pattern: /\b(volume\s+spike|pic\s+de\s+volume)\b/i, operatorId: 'VOLUME_SPIKE', primitive: 'volume_spike', role: 'confirmation', stage: 5 },
  { pattern: /\b(engulfing|avalement)\b/i, operatorId: 'ENGULFING', primitive: 'engulfing_pattern', role: 'execution', stage: 6 },
  { pattern: /\b(pin\s*bar|marteau|hammer|shooting\s+star|[ée]toile\s+filante)\b/i, operatorId: 'PIN_BAR', primitive: 'pin_bar_pattern', role: 'execution', stage: 6 },
  { pattern: /\b(double\s+top|double\s+bottom|double\s+sommet|double\s+creux)\b/i, operatorId: 'DOUBLE_TOP_BOTTOM', primitive: 'double_top_bottom', role: 'structure', stage: 3 },
  { pattern: /\b(inside\s+bar|bougie\s+int[eé]rieure)\b/i, operatorId: 'INSIDE_BAR', primitive: 'inside_bar', role: 'execution', stage: 6 },
  { pattern: /\b(continuation(?:\s+de\s+tendance)?|trend\s+continuation)\b/i, operatorId: 'CONTINUATION', primitive: 'continuation_trend', role: 'execution', stage: 6 },
  { pattern: /\b(retest|rejet|rebond|pullback|confirmation)\b/i, operatorId: 'RETEST', primitive: 'zone_retest', role: 'execution', stage: 6 }
];

function extractConceptsFromText(text = '') {
  const src = String(text || '');
  const found = [];
  const seen = new Set();
  for (const spec of CONCEPT_CATALOG) {
    if (spec.pattern.test(src) && !seen.has(spec.operatorId)) {
      seen.add(spec.operatorId);
      found.push({
        operatorId: spec.operatorId,
        primitive: spec.primitive,
        role: spec.role,
        stage: spec.stage
      });
    }
  }
  found.sort((a, b) => a.stage - b.stage);
  return found;
}

class MissingCapabilityResolver {
  constructor({ registry, memory } = {}) {
    this.registry = registry;
    this.memory = memory;
  }

  resolve(doc = {}) {
    const rawText = [doc.title, doc.content, doc.description, Array.isArray(doc.concepts) ? doc.concepts.join(' ') : '']
      .filter(Boolean)
      .join(' ');
    const extracted = extractConceptsFromText(rawText);
    const ids = new Set(extracted.map(item => item.operatorId));

    const resolvedOperators = [];
    const newlyBuilt = [];
    const reused = [];
    const unresolved = [];

    // A declared condition is an atomic operator identifier or alias, never a
    // substring match. "OB + threshold X" is not faithfully covered by OB.
    const declaredList = ['concepts', 'requiredConcepts', 'requiredConditions'].flatMap(key => {
      const declared = doc[key];
      if (declared == null) return [];
      if (Array.isArray(declared)) return declared;
      unresolved.push({ operatorId: key, reason: `${key} doit être une liste de conditions atomiques.` });
      return [];
    });
    for (const c of declaredList) {
      const cText = typeof c === 'string' ? c.trim() : '';
      const item = cText && CONCEPT_CATALOG.find(spec => spec.operatorId === cText.toUpperCase() ||
        new RegExp(`^(?:${spec.pattern.source})$`, spec.pattern.flags).test(cText));
      if (!item) {
        unresolved.push({ operatorId: cText || '(condition invalide)',
          reason: `Condition ou concept non couvert intégralement : ${cText || '(condition invalide)'}` });
        continue;
      }
      if (!ids.has(item.operatorId)) {
        ids.add(item.operatorId);
        extracted.push({ operatorId: item.operatorId, primitive: item.primitive, role: item.role, stage: item.stage });
      }
    }

    const knownSourceBlockers = [
      doc.structured?.conditionsNonImplementees,
      doc.sourceAnalysis?.conditionsNonImplementees,
      doc.sourceAnalysis?.incertitudes
    ];
    for (const list of knownSourceBlockers) {
      if (!Array.isArray(list)) continue;
      for (const reason of new Set(list.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()))) {
        // These server-owned markers concern exact-contract certification, not
        // operator availability. Only the research compiler may ignore them;
        // every real unresolved condition and every ambiguity stays blocked.
        if(reason==='Contrat exact des conditions sources non démontré (analyse indexée).'
          &&doc.sourceAnalysis?.preuvesProvenance==='sections-indexees-source-v1')continue;
        unresolved.push({ operatorId: 'SOURCE', reason });
      }
    }
    extracted.sort((a, b) => a.stage - b.stage);

    for (const item of extracted) {
      const memOp = this.memory ? this.memory.get('operator', item.operatorId) : null;
      if (memOp && memOp.validated) {
        this.memory.markReused('operator', item.operatorId);
        reused.push(item.operatorId);
        resolvedOperators.push({ ...item, source: 'operator_memory', reused: true, version: memOp.version });
        continue;
      }

      const existing = this.registry.get(item.operatorId);
      if (existing && existing.builtin) {
        // Persist builtin usage in OperatorMemory so future strategies track reuse
        if (this.memory) {
          this.memory.put('operator', item.operatorId, {
            id: item.operatorId,
            primitive: item.primitive,
            category: existing.category,
            description: existing.description,
            aliases: existing.aliases,
            validated: true
          }, { validated: true });
        }
        resolvedOperators.push({ ...item, source: 'builtin_registry', reused: false });
        continue;
      }

      // Build & self-test missing declarative operator
      const built = this.registry.registerDeclarativeOperator({
        id: item.operatorId,
        primitive: item.primitive,
        aliases: [item.operatorId.toLowerCase()]
      });
      if (built.ok) {
        newlyBuilt.push(item.operatorId);
        resolvedOperators.push({ ...item, source: 'auto_built_declarative', reused: false });
      } else {
        unresolved.push({ operatorId: item.operatorId, reason: built.reason });
      }

      if (this.memory) {
        this.memory.put('concept', item.operatorId, {
          operatorId: item.operatorId,
          primitive: item.primitive,
          role: item.role,
          stage: item.stage
        }, { validated: built.ok });
      }
    }

    const clarificationQuestions = [];
    if (!resolvedOperators.length) {
      clarificationQuestions.push('Précisez au moins un concept technique ou une condition d’entrée/sortie vérifiable.');
    }

    return {
      ok: unresolved.length === 0 && resolvedOperators.length > 0,
      operators: resolvedOperators,
      newlyBuilt,
      reused,
      unresolved,
      clarificationQuestions
    };
  }
}

module.exports = {
  CONCEPT_CATALOG,
  extractConceptsFromText,
  MissingCapabilityResolver
};
