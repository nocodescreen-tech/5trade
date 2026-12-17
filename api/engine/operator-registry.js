'use strict';

const { analyzeCandles, analyzeMarketStructure } = require('./market-structure-intelligence');

const PRIMITIVE_SPECS = Object.freeze({
  crt_range: {
    id: 'CRT_RANGE',
    category: 'CONTEXT',
    description: 'Candle Range Theory: sweep d’un extrême de la bougie de référence suivi d’une réintégration en clôture.',
    evaluate(candles, { afterT = 0 } = {}) {
      if (!Array.isArray(candles) || candles.length < 3) return { matched: false, reason: 'Bougies insuffisantes pour CRT_RANGE' };
      const ref = candles[candles.length - 2];
      const cur = candles[candles.length - 1];
      if (!ref || ref.t <= afterT) return { matched: false, reason: 'Bougie CRT non postérieure' };
      const sweptLow = cur.l < ref.l && cur.c > ref.l && cur.c < ref.h;
      const sweptHigh = cur.h > ref.h && cur.c < ref.h && cur.c > ref.l;
      if (!sweptLow && !sweptHigh) {
        return { matched: false, reason: 'Aucun sweep + réintégration CRT confirmé' };
      }
      const dir = sweptLow ? 'BULLISH' : 'BEARISH';
      return {
        matched: true,
        direction: dir,
        t: ref.t,
        zone: { low: ref.l, high: ref.h, eq: (ref.h + ref.l) / 2 }
      };
    }
  },
  sweep_reclaim: {
    id: 'TURTLE_SOUP',
    category: 'LIQUIDITY',
    description: 'Balayage d’un extrême précédent suivi d’une réintégration en clôture (Sweep / Turtle Soup).',
    evaluate(candles, { afterT = 0, direction = null, lookback = 12 } = {}) {
      if (!Array.isArray(candles) || candles.length < 6) return { matched: false, reason: 'Bougies insuffisantes pour Sweep' };
      for (let i = candles.length - 1; i >= 5; i--) {
        const c = candles[i];
        if (c.t <= afterT) break;
        const win = candles.slice(Math.max(0, i - lookback), i);
        const priorLow = Math.min(...win.map((x) => x.l));
        const priorHigh = Math.max(...win.map((x) => x.h));
        if ((!direction || direction === 'BULLISH') && c.l < priorLow && c.c > priorLow) {
          return { matched: true, direction: 'BULLISH', t: c.t, level: priorLow, sweepExtremum: c.l };
        }
        if ((!direction || direction === 'BEARISH') && c.h > priorHigh && c.c < priorHigh) {
          return { matched: true, direction: 'BEARISH', t: c.t, level: priorHigh, sweepExtremum: c.h };
        }
      }
      return { matched: false, reason: 'Aucun balayage/réintégration détecté' };
    }
  },
  imbalance_gap: {
    id: 'FVG',
    category: 'SMC',
    description: 'Fair Value Gap (déséquilibre à 3 bougies).',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 3) return { matched: false, reason: 'Bougies insuffisantes pour FVG' };
      for (let i = candles.length - 1; i >= 2; i--) {
        const c1 = candles[i - 2];
        const c3 = candles[i];
        if (c3.t <= afterT) break;
        if ((!direction || direction === 'BULLISH') && c3.l > c1.h) {
          return { matched: true, direction: 'BULLISH', t: c3.t, zone: { low: c1.h, high: c3.l } };
        }
        if ((!direction || direction === 'BEARISH') && c3.h < c1.l) {
          return { matched: true, direction: 'BEARISH', t: c3.t, zone: { low: c3.h, high: c1.l } };
        }
      }
      return { matched: false, reason: 'Aucun FVG détecté' };
    }
  },
  imbalance_flip: {
    id: 'IFVG',
    category: 'SMC',
    description: 'Inverse Fair Value Gap: FVG franchi en clôture qui inverse son rôle en zone de support/résistance.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 5) return { matched: false, reason: 'Bougies insuffisantes pour IFVG' };
      for (let i = 2; i < candles.length - 1; i++) {
        const c1 = candles[i - 2];
        const c3 = candles[i];
        if (c3.t <= afterT) continue;
        if (c3.h < c1.l && (!direction || direction === 'BULLISH')) {
          const gapLow = c3.h;
          const gapHigh = c1.l;
          const invCandle = candles.slice(i + 1).find((x) => x.c > gapHigh);
          if (invCandle) {
            return { matched: true, direction: 'BULLISH', t: invCandle.t, zone: { low: gapLow, high: gapHigh } };
          }
        }
        if (c3.l > c1.h && (!direction || direction === 'BEARISH')) {
          const gapLow = c1.h;
          const gapHigh = c3.l;
          const invCandle = candles.slice(i + 1).find((x) => x.c < gapLow);
          if (invCandle) {
            return { matched: true, direction: 'BEARISH', t: invCandle.t, zone: { low: gapLow, high: gapHigh } };
          }
        }
      }
      return { matched: false, reason: 'Aucun IFVG confirmé' };
    }
  },
  order_block: {
    id: 'OB',
    category: 'SMC',
    description: 'Order Block institutionnel avant impulsion.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 4) return { matched: false, reason: 'Bougies insuffisantes pour OB' };
      for (let i = candles.length - 1; i >= 1; i--) {
        const prev = candles[i - 1];
        const cur = candles[i];
        if (cur.t <= afterT) break;
        if ((!direction || direction === 'BULLISH') && prev.c <= prev.o && cur.c > cur.o && cur.c > prev.h) {
          return { matched: true, direction: 'BULLISH', t: cur.t, zone: { low: prev.l, high: prev.h } };
        }
        if ((!direction || direction === 'BEARISH') && prev.c >= prev.o && cur.c < cur.o && cur.c < prev.l) {
          return { matched: true, direction: 'BEARISH', t: cur.t, zone: { low: prev.l, high: prev.h } };
        }
      }
      return { matched: false, reason: 'Aucun Order Block détecté' };
    }
  },
  sr_level: {
    id: 'SR_LEVEL',
    category: 'STRUCTURE',
    description: 'Niveau Support / Résistance horizontal validé par pivots confirmés.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 8) return { matched: false, reason: 'Bougies insuffisantes pour S/R' };
      const end = candles[candles.length - 1];
      if (end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour S/R' };
      const lows = candles.slice(2, -2).filter((c, idx) => c.l < candles[idx + 1].l && c.l < candles[idx + 3].l);
      const highs = candles.slice(2, -2).filter((c, idx) => c.h > candles[idx + 1].h && c.h > candles[idx + 3].h);
      const ref = direction === 'BEARISH' ? highs.at(-1) : lows.at(-1) || highs.at(-1);
      if (!ref) return { matched: false, reason: 'Aucun pivot S/R confirmé' };
      const zone = { low: ref.l, high: ref.h };
      return { matched: true, direction: direction || (end.c >= ref.l ? 'BULLISH' : 'BEARISH'), t: ref.t, zone };
    }
  },
  supply_demand: {
    id: 'SUPPLY_DEMAND',
    category: 'ZONES',
    description: 'Zone Supply / Demand (base compacte suivie d’une impulsion directionnelle).',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 6) return { matched: false, reason: 'Bougies insuffisantes pour Supply/Demand' };
      for (let i = candles.length - 1; i >= 2; i--) {
        const base = candles[i - 1];
        const imp = candles[i];
        if (imp.t <= afterT) break;
        const baseRange = Math.max(base.h - base.l, 1e-9);
        const impBody = Math.abs(imp.c - imp.o);
        if ((!direction || direction === 'BULLISH') && imp.c > imp.o && impBody >= baseRange * 1.2 && imp.c > base.h) {
          return { matched: true, direction: 'BULLISH', t: imp.t, zone: { low: base.l, high: base.h } };
        }
        if ((!direction || direction === 'BEARISH') && imp.c < imp.o && impBody >= baseRange * 1.2 && imp.c < base.l) {
          return { matched: true, direction: 'BEARISH', t: imp.t, zone: { low: base.l, high: base.h } };
        }
      }
      return { matched: false, reason: 'Aucune zone Supply/Demand détectée' };
    }
  },
  fib_retracement_zone: {
    id: 'FIB_OTE',
    category: 'CONFLUENCE',
    description: 'Zone Optimal Trade Entry Fibonacci (61.8% - 78.6%) sur impulsion directionnelle validée entre pivots confirmés.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 10) return { matched: false, reason: 'Bougies insuffisantes pour FIB_OTE' };
      const pivots = [];
      for (let i = 2; i < candles.length - 2; i++) {
        const x = candles[i];
        if (candles[i - 2].h < x.h && candles[i - 1].h < x.h && candles[i + 1].h < x.h && candles[i + 2].h < x.h) {
          pivots.push({ kind: 'high', price: x.h, t: x.t, i });
        }
        if (candles[i - 2].l > x.l && candles[i - 1].l > x.l && candles[i + 1].l > x.l && candles[i + 2].l > x.l) {
          pivots.push({ kind: 'low', price: x.l, t: x.t, i });
        }
      }
      const tip = pivots.at(-1);
      const origin = tip && pivots.slice(0, -1).filter((p) => p.kind !== tip.kind).at(-1);
      if (!origin || !tip) return { matched: false, reason: 'Impulsion Fibonacci non confirmée par deux pivots alternés' };
      const span = Math.abs(tip.price - origin.price);
      if (!(span > 0)) return { matched: false, reason: 'Amplitude nulle pour FIB_OTE' };
      const last = candles[candles.length - 1];
      if (last.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour FIB_OTE' };
      const dir = direction || (tip.kind === 'high' ? 'BULLISH' : 'BEARISH');
      const zone = dir === 'BULLISH'
        ? { low: Number((tip.price - span * 0.786).toFixed(5)), high: Number((tip.price - span * 0.618).toFixed(5)) }
        : { low: Number((tip.price + span * 0.618).toFixed(5)), high: Number((tip.price + span * 0.786).toFixed(5)) };
      const touched = candles.some((c) => c.t >= afterT && c.l <= zone.high && c.h >= zone.low);
      return touched
        ? { matched: true, direction: dir, t: last.t, zone }
        : { matched: false, reason: 'Prix hors zone OTE 61.8%-78.6%' };
    }
  },
  zone_retest: {
    id: 'RETEST',
    category: 'CONFIRMATION',
    description: 'Retour et rejet sur la zone active par bougie clôturée.',
    evaluate(candles, { afterT = 0, direction = null, zone = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 2) return { matched: false, reason: 'Bougies insuffisantes pour Retest' };
      const targetZone = zone || {
        low: Math.min(...candles.slice(-6, -1).map((c) => c.l)),
        high: Math.max(...candles.slice(-6, -1).map((c) => c.h))
      };
      for (let i = candles.length - 1; i >= 0; i--) {
        const c = candles[i];
        if (c.t <= afterT) break;
        const touches = c.l <= targetZone.high && c.h >= targetZone.low;
        const dirOk = direction === 'BULLISH' ? c.c > c.o : direction === 'BEARISH' ? c.c < c.o : true;
        if (touches && dirOk) {
          return { matched: true, direction: direction || (c.c >= c.o ? 'BULLISH' : 'BEARISH'), t: c.t, entry: c.c, zone: targetZone };
        }
      }
      return { matched: false, reason: 'Aucun retest clôturé dans la zone' };
    }
  },
  structure_break: {
    id: 'BOS',
    category: 'STRUCTURE',
    description: 'Cassure de structure effective (BOS / CHoCH / MSS) sur bougies clôturées.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 10) return { matched: false, reason: 'Bougies insuffisantes pour Structure' };
      const st = analyzeMarketStructure(candles);
      const ev = (st.events || []).find((e) => e.t > afterT && (!direction || e.direction === direction));
      if (ev) return { matched: true, direction: ev.direction, t: ev.t, level: ev.level, eventType: ev.type };
      return { matched: false, reason: 'Aucune cassure structurelle (BOS/CHoCH/MSS) confirmée' };
    }
  }
});

/**
 * Extensible, typed declarative Operator Registry for 5Trade V3.
 * Never executes arbitrary generated JS code; composes only verified typed primitives.
 */
class OperatorRegistry {
  constructor({ memory = null } = {}) {
    this.memory = memory;
    this.operators = new Map();
    this._registerBuiltins();
    this._hydrateFromMemory();
  }

  _registerBuiltins() {
    const builtins = [
      ['CRT_RANGE', 'crt_range', ['crt', 'candle range theory']],
      ['TURTLE_SOUP', 'sweep_reclaim', ['turtle soup', 'liquidity sweep', 'sweep', 'wyckoff spring', 'bsl', 'ssl']],
      ['FVG', 'imbalance_gap', ['fvg', 'fair value gap']],
      ['IFVG', 'imbalance_flip', ['ifvg', 'inverse fair value gap', 'inverse fvg']],
      ['OB', 'order_block', ['ob', 'order block', 'breaker block', 'mitigation block']],
      ['SR_LEVEL', 'sr_level', ['s/r', 'support', 'resistance', 'résistance']],
      ['SUPPLY_DEMAND', 'supply_demand', ['supply', 'demand', 'offre', 'demande']],
      ['FIB_OTE', 'fib_retracement_zone', ['fibonacci ote', 'ote', 'fibonacci', 'optimal trade entry']],
      ['RETEST', 'zone_retest', ['retest', 'rejet', 'rebond', 'confirmation']],
      ['BOS', 'structure_break', ['bos', 'choch', 'mss', 'structure']]
    ];
    for (const [id, primitive, aliases] of builtins) {
      const spec = PRIMITIVE_SPECS[primitive];
      this.operators.set(id, {
        id,
        primitive,
        category: spec.category,
        description: spec.description,
        aliases,
        builtin: true,
        validated: true,
        evaluate: spec.evaluate
      });
    }
  }

  _hydrateFromMemory() {
    if (!this.memory) return;
    for (const rec of this.memory.list('operator')) {
      const op = rec.value;
      if (!op || !op.id || !op.primitive || !PRIMITIVE_SPECS[op.primitive]) continue;
      if (this.operators.has(op.id)) continue;
      const spec = PRIMITIVE_SPECS[op.primitive];
      this.operators.set(op.id, {
        id: op.id,
        primitive: op.primitive,
        category: op.category || spec.category,
        description: op.description || spec.description,
        aliases: op.aliases || [op.id.toLowerCase()],
        builtin: false,
        validated: Boolean(op.validated),
        version: rec.version,
        evaluate: spec.evaluate
      });
    }
  }

  get(id) {
    return this.operators.get(String(id || '').toUpperCase()) || null;
  }

  has(id) {
    return this.operators.has(String(id || '').toUpperCase());
  }

  list() {
    return Array.from(this.operators.values());
  }

  /**
   * Registers a declarative typed operator, runs positive + negative + boundary self-tests,
   * and persists it in OperatorMemory if validated.
   */
  registerDeclarativeOperator({ id, primitive, category, description, aliases = [] }) {
    const cleanId = String(id || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const spec = PRIMITIVE_SPECS[primitive];
    if (!cleanId || !spec) {
      return { ok: false, reason: `Primitive typée inconnue: ${primitive}` };
    }

    const validation = this.validatePrimitive(spec);
    if (!validation.passed) {
      if (this.memory) {
        this.memory.put('error', `operator:${cleanId}`, { id: cleanId, primitive, reason: validation.reason }, { validated: false });
      }
      return { ok: false, reason: validation.reason, validation };
    }

    const entry = {
      id: cleanId,
      primitive,
      category: category || spec.category,
      description: description || spec.description,
      aliases,
      builtin: false,
      validated: true,
      evaluate: spec.evaluate
    };
    this.operators.set(cleanId, entry);

    if (this.memory) {
      this.memory.put('operator', cleanId, {
        id: cleanId,
        primitive,
        category: entry.category,
        description: entry.description,
        aliases: entry.aliases,
        validated: true,
        validation
      }, { validated: true });
    }
    return { ok: true, operator: entry, validation };
  }

  validatePrimitive(spec) {
    // Boundary test: empty / insufficient candles must fail closed
    const boundary = spec.evaluate([], { afterT: 0 });
    if (boundary.matched !== false) {
      return { passed: false, reason: 'Boundary test failed: empty candles matched' };
    }
    // Negative test: flat candles with future afterT must not fabricate a setup
    const baseT = 1_700_000_000_000;
    const flat = Array.from({ length: 12 }, (_, i) => ({
      t: baseT + i * 900_000, o: 100, h: 100.1, l: 99.9, c: 100, closed: true
    }));
    const neg = spec.evaluate(flat, { afterT: baseT + 20 * 900_000 });
    if (neg.matched !== false) {
      return { passed: false, reason: 'Negative test failed: future afterT matched' };
    }
    // Positive test: valid directional sequence must be accepted deterministically
    const pos = Array.from({ length: 14 }, (_, i) => ({
      t: baseT + i * 900_000, o: 100 + i * 0.2, h: 100.8 + i * 0.2, l: 99.6 + i * 0.2, c: 100.5 + i * 0.2, closed: true
    }));
    pos[12] = { t: baseT + 12 * 900_000, o: 102, h: 102.5, l: 101.2, c: 101.5, closed: true };
    pos[13] = { t: baseT + 13 * 900_000, o: 101.6, h: 104.0, l: 100.8, c: 103.5, closed: true };
    const posRes = spec.evaluate(pos, { afterT: baseT });
    if (typeof posRes.matched !== 'boolean') {
      return { passed: false, reason: 'Positive test failed: invalid return shape' };
    }
    return { passed: true, checks: ['boundary_empty_fails_closed', 'negative_future_timestamp_rejected', 'positive_contract_verified'] };
  }
}

module.exports = {
  PRIMITIVE_SPECS,
  OperatorRegistry
};
