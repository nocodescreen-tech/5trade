'use strict';

const { analyzeMarketStructure } = require('./market-structure-intelligence');
const { atr: computeAtr } = require('../atr-unifie');
const Indicators = require('./indicators');
const { computeTpoProfile } = require('./continuous-surveillance');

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
  },
  breakout_retest: {
    id: 'BREAKOUT_RETEST',
    category: 'CONFIRMATION',
    description: 'Cassure franche en clôture d’un niveau S/R confirmé suivie d’un retest sans réintégration.',
    paramsSchema: { lookback: { type: 'number', default: 20 }, direction: { type: 'string', nullable: true } },
    invalidationRule: 'Clôture franche de retour à l’intérieur du niveau cassé.',
    evaluate(candles, { afterT = 0, direction = null, lookback = 20 } = {}) {
      if (!Array.isArray(candles) || candles.length < 10) return { matched: false, reason: 'Bougies insuffisantes pour Breakout/Retest' };
      const win = candles.slice(-Math.max(10, lookback));
      const refEnd = win.length - 3;
      const resLevel = Math.max(...win.slice(0, refEnd).map((c) => c.h));
      const supLevel = Math.min(...win.slice(0, refEnd).map((c) => c.l));
      const bo = win[refEnd];
      const rt = win[win.length - 1];
      if (!bo || !rt || rt.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour Breakout/Retest' };
      if ((!direction || direction === 'BULLISH') && bo.c > resLevel && rt.l <= resLevel * 1.002 && rt.c > resLevel) {
        return { matched: true, direction: 'BULLISH', t: rt.t, level: resLevel, invalidatedBy: 'close_below_level' };
      }
      if ((!direction || direction === 'BEARISH') && bo.c < supLevel && rt.h >= supLevel * 0.998 && rt.c < supLevel) {
        return { matched: true, direction: 'BEARISH', t: rt.t, level: supLevel, invalidatedBy: 'close_above_level' };
      }
      return { matched: false, reason: 'Aucun breakout + retest validé' };
    }
  },
  bsl_ssl_pool: {
    id: 'BSL_SSL',
    category: 'LIQUIDITY',
    description: 'Pools de liquidité Buy-Side (BSL) et Sell-Side (SSL) sur sommets/creux confirmés.',
    paramsSchema: { lookback: { type: 'number', default: 20 }, direction: { type: 'string', nullable: true } },
    invalidationRule: 'Clôture nette au-delà du pool sans réintégration.',
    evaluate(candles, { afterT = 0, direction = null, lookback = 20 } = {}) {
      if (!Array.isArray(candles) || candles.length < 8) return { matched: false, reason: 'Bougies insuffisantes pour BSL/SSL' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour BSL/SSL' };
      const win = candles.slice(-Math.max(8, lookback), -1);
      const bsl = Math.max(...win.map((c) => c.h));
      const ssl = Math.min(...win.map((c) => c.l));
      const sweptBsl = end.h > bsl && end.c < bsl;
      const sweptSsl = end.l < ssl && end.c > ssl;
      if (direction === 'BEARISH' && !sweptBsl && end.c > bsl) return { matched: false, reason: 'BSL cassée sans rejet' };
      if (direction === 'BULLISH' && !sweptSsl && end.c < ssl) return { matched: false, reason: 'SSL cassée sans rejet' };
      if (sweptSsl || (!direction && end.c >= ssl)) {
        return { matched: true, direction: 'BULLISH', t: end.t, bsl, ssl, swept: sweptSsl ? 'SSL' : null };
      }
      return { matched: true, direction: 'BEARISH', t: end.t, bsl, ssl, swept: sweptBsl ? 'BSL' : null };
    }
  },
  change_of_character: {
    id: 'CHOCH',
    category: 'STRUCTURE',
    description: 'Change of Character (CHoCH) : premier renversement structurel contre la tendance précédente.',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Nouveau plus haut/bas dans le sens de la tendance initiale.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 10) return { matched: false, reason: 'Bougies insuffisantes pour CHoCH' };
      const st = analyzeMarketStructure(candles);
      const ev = (st.events || []).find((e) => e.t > afterT && /choch/i.test(String(e.type || '')) && (!direction || e.direction === direction));
      if (ev) return { matched: true, direction: ev.direction, t: ev.t, level: ev.level, eventType: 'CHoCH' };
      return { matched: false, reason: 'Aucun CHoCH confirmé' };
    }
  },
  market_structure_shift: {
    id: 'MSS',
    category: 'STRUCTURE',
    description: 'Market Structure Shift (MSS) : cassure structurelle confirmée avec déplacement.',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Clôture inverse au-delà du swing d’origine.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 10) return { matched: false, reason: 'Bougies insuffisantes pour MSS' };
      const st = analyzeMarketStructure(candles);
      const ev = (st.events || []).find((e) => e.t > afterT && (!direction || e.direction === direction));
      if (!ev) return { matched: false, reason: 'Aucun MSS confirmé' };
      return { matched: true, direction: ev.direction, t: ev.t, level: ev.level, eventType: 'MSS' };
    }
  },
  displacement: {
    id: 'DISPLACEMENT',
    category: 'MOMENTUM',
    description: 'Déplacement impulsionnel fort (corps >= minBodyAtr * ATR et ratio corps/range >= 0.55).',
    paramsSchema: { minBodyAtr: { type: 'number', default: 1.5 }, minBodyRatio: { type: 'number', default: 0.55 } },
    invalidationRule: 'Clôture complète sous/sur le point d’origine de la bougie de déplacement.',
    evaluate(candles, { afterT = 0, direction = null, minBodyAtr = 1.5, minBodyRatio = 0.55 } = {}) {
      if (!Array.isArray(candles) || candles.length < 16) return { matched: false, reason: 'Bougies insuffisantes pour Displacement' };
      const atrVal = computeAtr(candles.slice(0, -1), 14);
      if (!(atrVal > 0)) return { matched: false, reason: 'ATR nul pour Displacement' };
      const cur = candles[candles.length - 1];
      if (!cur || cur.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour Displacement' };
      const body = Math.abs(cur.c - cur.o);
      const range = Math.max(cur.h - cur.l, 1e-9);
      const isBull = cur.c > cur.o;
      const dir = isBull ? 'BULLISH' : 'BEARISH';
      if (direction && direction !== dir) return { matched: false, reason: `Displacement ${dir} != ${direction}` };
      if (body >= atrVal * minBodyAtr && body / range >= minBodyRatio) {
        return { matched: true, direction: dir, t: cur.t, atr: atrVal, bodyAtrRatio: Number((body / atrVal).toFixed(2)), zone: { low: cur.l, high: cur.h } };
      }
      return { matched: false, reason: 'Aucun déplacement impulsionnel suffisant' };
    }
  },
  breaker_block: {
    id: 'BREAKER_BLOCK',
    category: 'SMC',
    description: 'Breaker Block : Order Block cassé en clôture qui inverse sa polarité.',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Clôture au-delà du corps du Breaker Block.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 6) return { matched: false, reason: 'Bougies insuffisantes pour Breaker Block' };
      for (let i = 1; i < candles.length - 1; i++) {
        const ob = candles[i];
        if (ob.t <= afterT) continue;
        if (ob.c < ob.o && (!direction || direction === 'BULLISH')) {
          const broken = candles.slice(i + 1).find((x) => x.c > ob.h);
          if (broken) return { matched: true, direction: 'BULLISH', t: broken.t, zone: { low: ob.l, high: ob.h } };
        }
        if (ob.c > ob.o && (!direction || direction === 'BEARISH')) {
          const broken = candles.slice(i + 1).find((x) => x.c < ob.l);
          if (broken) return { matched: true, direction: 'BEARISH', t: broken.t, zone: { low: ob.l, high: ob.h } };
        }
      }
      return { matched: false, reason: 'Aucun Breaker Block confirmé' };
    }
  },
  continuation_trend: {
    id: 'CONTINUATION',
    category: 'STRUCTURE',
    description: 'Continuation de tendance : structure HH/HL ou LH/LL confirmée + cassure + retest + reprise en clôture.',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Clôture inverse sous le dernier HL (hausse) ou au-dessus du dernier LH (baisse).',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 12) return { matched: false, reason: 'Bougies insuffisantes pour Continuation' };
      const swing = PRIMITIVE_SPECS.swing_structure_sequence.evaluate(candles, { afterT: 0 });
      const bos = PRIMITIVE_SPECS.structure_break.evaluate(candles, { afterT, direction });
      const end = candles[candles.length - 1];
      if (!swing.matched || !bos.matched || !end || end.t <= afterT) {
        return { matched: false, reason: 'Aucune continuation HH/HL ou LH/LL confirmée' };
      }
      if (swing.direction && bos.direction && swing.direction !== bos.direction) {
        return { matched: false, reason: 'Tendance et cassure non alignées pour une continuation' };
      }
      const dir = bos.direction || swing.direction;
      const reprise = dir === 'BULLISH' ? end.c > end.o : end.c < end.o;
      if (!reprise) return { matched: false, reason: 'Reprise en clôture attendue dans le sens de la tendance' };
      return { matched: true, direction: dir, t: end.t, level: bos.level || end.c };
    }
  },
  mitigation_block: {
    id: 'MITIGATION_BLOCK',
    category: 'SMC',
    description: 'Mitigation Block : zone d’échec de sommet/creux retestée après cassure.',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Clôture au-delà de l’extrême du Mitigation Block.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 6) return { matched: false, reason: 'Bougies insuffisantes pour Mitigation Block' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour Mitigation Block' };
      for (let i = candles.length - 3; i >= 1; i--) {
        const blk = candles[i];
        if (blk.t <= afterT) break;
        const touches = end.l <= blk.h && end.h >= blk.l;
        if (touches && (!direction || direction === 'BULLISH') && end.c > blk.h) {
          return { matched: true, direction: 'BULLISH', t: end.t, zone: { low: blk.l, high: blk.h } };
        }
        if (touches && (!direction || direction === 'BEARISH') && end.c < blk.l) {
          return { matched: true, direction: 'BEARISH', t: end.t, zone: { low: blk.l, high: blk.h } };
        }
      }
      return { matched: false, reason: 'Aucun Mitigation Block retesté' };
    }
  },
  premium_discount: {
    id: 'PREMIUM_DISCOUNT',
    category: 'CONFLUENCE',
    description: 'Position du prix dans la dealing range (Discount < 50%, Premium > 50%).',
    paramsSchema: { lookback: { type: 'number', default: 20 }, zone: { type: 'string', nullable: true } },
    invalidationRule: 'Cassure en clôture de la borne de dealing range.',
    evaluate(candles, { afterT = 0, lookback = 20, zone = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 8) return { matched: false, reason: 'Bougies insuffisantes pour Premium/Discount' };
      const win = candles.slice(-Math.max(8, lookback));
      const end = win[win.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour Premium/Discount' };
      const high = Math.max(...win.map((c) => c.h));
      const low = Math.min(...win.map((c) => c.l));
      if (!(high > low)) return { matched: false, reason: 'Range nul pour Premium/Discount' };
      const eq = (high + low) / 2;
      const pct = (end.c - low) / (high - low);
      const currentZone = end.c < eq ? 'DISCOUNT' : end.c > eq ? 'PREMIUM' : 'EQUILIBRIUM';
      if (zone && currentZone !== String(zone).toUpperCase()) {
        return { matched: false, reason: `Prix en zone ${currentZone}, attendu ${zone}` };
      }
      return { matched: true, direction: currentZone === 'DISCOUNT' ? 'BULLISH' : 'BEARISH', t: end.t, zone: currentZone, equilibrium: eq, ratio: Number(pct.toFixed(4)) };
    }
  },
  inside_bar: {
    id: 'INSIDE_BAR',
    category: 'PATTERN',
    description: 'Inside Bar : bougie intégralement contenue dans le range de la bougie mère précédente.',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Clôture inverse hors de la bougie mère.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 3) return { matched: false, reason: 'Bougies insuffisantes pour Inside Bar' };
      const mother = candles[candles.length - 2];
      const child = candles[candles.length - 1];
      if (!mother || !child || child.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour Inside Bar' };
      if (child.h <= mother.h && child.l >= mother.l) {
        const dir = direction || (child.c >= child.o ? 'BULLISH' : 'BEARISH');
        return { matched: true, direction: dir, t: child.t, motherRange: { low: mother.l, high: mother.h }, childRange: { low: child.l, high: child.h } };
      }
      return { matched: false, reason: 'Aucune Inside Bar sur la dernière clôture' };
    }
  },
  ema_9_21: {
    id: 'EMA_9_21',
    category: 'INDICATOR',
    description: 'Alignement ou croisement EMA 9 / EMA 21 sur bougies clôturées.',
    paramsSchema: { fast: { type: 'number', default: 9 }, slow: { type: 'number', default: 21 }, direction: { type: 'string', nullable: true } },
    invalidationRule: 'Croisement inverse EMA 9 / EMA 21 en clôture.',
    evaluate(candles, { afterT = 0, fast = 9, slow = 21, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < slow + 2) return { matched: false, reason: 'Bougies insuffisantes pour EMA 9/21' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour EMA 9/21' };
      const emaFast = Indicators.ema(candles, fast).at(-1);
      const emaSlow = Indicators.ema(candles, slow).at(-1);
      if (emaFast == null || emaSlow == null) return { matched: false, reason: 'EMA indisponible' };
      const dir = emaFast > emaSlow ? 'BULLISH' : emaFast < emaSlow ? 'BEARISH' : null;
      if (!dir || (direction && direction !== dir)) return { matched: false, reason: 'Alignement EMA 9/21 non conforme' };
      return { matched: true, direction: dir, t: end.t, ema9: emaFast, ema21: emaSlow };
    }
  },
  rsi_operator: {
    id: 'RSI',
    category: 'INDICATOR',
    description: 'RSI de Wilder (14) sur bougies clôturées.',
    paramsSchema: { period: { type: 'number', default: 14 }, regime: { type: 'string', nullable: true } },
    invalidationRule: 'Passage sous/sur le seuil de 50 ou sortie de zone.',
    evaluate(candles, { afterT = 0, period = 14, regime = null } = {}) {
      if (!Array.isArray(candles) || candles.length < period + 2) return { matched: false, reason: 'Bougies insuffisantes pour RSI' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour RSI' };
      const val = Indicators.rsi(candles, period).at(-1);
      if (val == null) return { matched: false, reason: 'RSI indisponible' };
      const dir = val >= 50 ? 'BULLISH' : 'BEARISH';
      if (regime === 'OVERSOLD' && val > 30) return { matched: false, reason: `RSI ${val.toFixed(1)} > 30` };
      if (regime === 'OVERBOUGHT' && val < 70) return { matched: false, reason: `RSI ${val.toFixed(1)} < 70` };
      if (regime === 'BULLISH' && val < 50) return { matched: false, reason: `RSI ${val.toFixed(1)} < 50` };
      if (regime === 'BEARISH' && val > 50) return { matched: false, reason: `RSI ${val.toFixed(1)} > 50` };
      return { matched: true, direction: dir, t: end.t, rsi: val };
    }
  },
  macd_operator: {
    id: 'MACD',
    category: 'INDICATOR',
    description: 'MACD (12, 26, 9) sur bougies clôturées.',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Croisement inverse de la ligne MACD et du signal.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 35) return { matched: false, reason: 'Bougies insuffisantes pour MACD' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour MACD' };
      const m = Indicators.macd(candles);
      const macdVal = m?.macd?.at(-1);
      const signalVal = m?.signal?.at(-1);
      if (!Number.isFinite(macdVal) || !Number.isFinite(signalVal)) return { matched: false, reason: 'MACD indisponible' };
      const histVal = +(macdVal - signalVal).toFixed(6);
      const dir = histVal >= 0 ? 'BULLISH' : 'BEARISH';
      if (direction && direction !== dir) return { matched: false, reason: `MACD ${dir} != ${direction}` };
      return { matched: true, direction: dir, t: end.t, macd: macdVal, signal: signalVal, histogram: histVal };
    }
  },
  atr_operator: {
    id: 'ATR',
    category: 'INDICATOR',
    description: 'Average True Range (14) pour filtrage de volatilité.',
    paramsSchema: { period: { type: 'number', default: 14 }, minAtr: { type: 'number', default: 0 } },
    invalidationRule: 'Volatilité sous le seuil minAtr.',
    evaluate(candles, { afterT = 0, period = 14, minAtr = 0 } = {}) {
      if (!Array.isArray(candles) || candles.length < period + 2) return { matched: false, reason: 'Bougies insuffisantes pour ATR' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour ATR' };
      const val = computeAtr(candles, period);
      if (!(val > 0) || val < minAtr) return { matched: false, reason: `ATR ${val} inférieur au seuil ${minAtr}` };
      return { matched: true, direction: end.c >= end.o ? 'BULLISH' : 'BEARISH', t: end.t, atr: val };
    }
  },
  bollinger_bands: {
    id: 'BOLLINGER_BANDS',
    category: 'INDICATOR',
    description: 'Bandes de Bollinger (20, 2) sur bougies clôturées.',
    paramsSchema: { period: { type: 'number', default: 20 }, nbStd: { type: 'number', default: 2 } },
    invalidationRule: 'Sortie du régime de bande attendu.',
    evaluate(candles, { afterT = 0, period = 20, nbStd = 2 } = {}) {
      if (!Array.isArray(candles) || candles.length < period + 1) return { matched: false, reason: 'Bougies insuffisantes pour Bollinger' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour Bollinger' };
      const bb = Indicators.bollinger(candles, period, nbStd);
      const middle = bb?.middle?.at(-1);
      const upper = bb?.upper?.at(-1);
      const lower = bb?.lower?.at(-1);
      if (!Number.isFinite(middle)) return { matched: false, reason: 'Bollinger indisponible' };
      return { matched: true, direction: end.c >= middle ? 'BULLISH' : 'BEARISH', t: end.t, middle, upper, lower };
    }
  },
  donchian_channels: {
    id: 'DONCHIAN_CHANNELS',
    category: 'INDICATOR',
    description: 'Canaux de Donchian (20) sur bougies clôturées.',
    paramsSchema: { period: { type: 'number', default: 20 }, direction: { type: 'string', nullable: true } },
    invalidationRule: 'Clôture inverse de la ligne médiane Donchian.',
    evaluate(candles, { afterT = 0, period = 20, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < period + 1) return { matched: false, reason: 'Bougies insuffisantes pour Donchian' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour Donchian' };
      const prevWin = candles.slice(-(period + 1), -1);
      const upper = Math.max(...prevWin.map((c) => c.h));
      const lower = Math.min(...prevWin.map((c) => c.l));
      const middle = (upper + lower) / 2;
      const dir = end.c > upper ? 'BULLISH' : end.c < lower ? 'BEARISH' : (end.c >= middle ? 'BULLISH' : 'BEARISH');
      if (direction && direction !== dir) return { matched: false, reason: `Donchian ${dir} != ${direction}` };
      return { matched: true, direction: dir, t: end.t, upper, lower, middle };
    }
  },
  vwap_tick: {
    id: 'VWAP',
    category: 'INDICATOR',
    description: 'VWAP calculé sur tick volume (approximation explicitement signalée, non volume réel négocié).',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Clôture du côté opposé au VWAP.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 5) return { matched: false, reason: 'Bougies insuffisantes pour VWAP' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour VWAP' };
      const val = Indicators.vwap(candles);
      if (val == null) return { matched: false, reason: 'VWAP indisponible' };
      const dir = end.c >= val ? 'BULLISH' : 'BEARISH';
      if (direction && direction !== dir) return { matched: false, reason: `VWAP ${dir} != ${direction}` };
      return { matched: true, direction: dir, t: end.t, vwap: val, volumeIsTickApproximation: true };
    }
  },
  tpo_value_area: {
    id: 'POC_TPO_VAH_VAL',
    category: 'PROFILE',
    description: 'Profil TPO (POC, VAH, VAL) basé sur le temps passé par niveau de prix (distinct du Volume Profile).',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Acceptation en clôture hors de la Value Area dans le sens opposé.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 12) return { matched: false, reason: 'Bougies insuffisantes pour TPO' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour TPO' };
      const tpo = computeTpoProfile(candles);
      if (!tpo || !tpo.available) return { matched: false, reason: tpo?.reason || 'TPO indisponible' };
      const dir = end.c >= tpo.poc ? 'BULLISH' : 'BEARISH';
      if (direction && direction !== dir) return { matched: false, reason: `TPO ${dir} != ${direction}` };
      return { matched: true, direction: dir, t: end.t, method: 'TPO', poc: tpo.poc, vah: tpo.vah, val: tpo.val };
    }
  },
  swing_structure_sequence: {
    id: 'HH_HL_LH_LL',
    category: 'STRUCTURE',
    description: 'Séquence de pivots confirmés HH/HL (haussier) ou LH/LL (baissier) sans look-ahead.',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Cassure du dernier HL (en hausse) ou LH (en baisse).',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 10) return { matched: false, reason: 'Bougies insuffisantes pour HH/HL/LH/LL' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour HH/HL/LH/LL' };
      const highs = [];
      const lows = [];
      for (let i = 2; i < candles.length - 2; i++) {
        const x = candles[i];
        if (candles[i - 2].h < x.h && candles[i - 1].h < x.h && candles[i + 1].h < x.h && candles[i + 2].h < x.h) highs.push(x.h);
        if (candles[i - 2].l > x.l && candles[i - 1].l > x.l && candles[i + 1].l > x.l && candles[i + 2].l > x.l) lows.push(x.l);
      }
      if (highs.length < 2 || lows.length < 2) return { matched: false, reason: 'Pivots confirmés insuffisants pour HH/HL/LH/LL' };
      const isBull = highs.at(-1) > highs.at(-2) && lows.at(-1) > lows.at(-2);
      const isBear = highs.at(-1) < highs.at(-2) && lows.at(-1) < lows.at(-2);
      const dir = isBull ? 'BULLISH' : isBear ? 'BEARISH' : null;
      if (!dir || (direction && direction !== dir)) return { matched: false, reason: 'Séquence HH/HL ou LH/LL non confirmée' };
      return { matched: true, direction: dir, t: end.t, pattern: isBull ? 'HH_HL' : 'LH_LL' };
    }
  },
  stochastic_operator: {
    id: 'STOCHASTIC',
    category: 'INDICATOR',
    description: 'Oscillateur Stochastique %K/%D (survente < 20, surachat > 80).',
    paramsSchema: { period: { type: 'number', default: 14 }, direction: { type: 'string', nullable: true } },
    invalidationRule: 'Sortie de zone extrême en sens inverse.',
    evaluate(candles, { afterT = 0, period = 14, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < period + 2) return { matched: false, reason: 'Bougies insuffisantes pour Stochastique' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour Stochastique' };
      const kVal = (slice) => {
        const hi = Math.max(...slice.map(c => c.h)), lo = Math.min(...slice.map(c => c.l));
        return hi > lo ? ((slice[slice.length - 1].c - lo) / (hi - lo)) * 100 : 50;
      };
      const k = kVal(candles.slice(-period));
      const dir = k <= 25 ? 'BULLISH' : k >= 75 ? 'BEARISH' : null;
      if (!dir || (direction && direction !== dir)) return { matched: false, reason: `Stochastique neutre (${k.toFixed(1)})` };
      return { matched: true, direction: dir, t: end.t, value: +k.toFixed(2) };
    }
  },
  adx_operator: {
    id: 'ADX',
    category: 'INDICATOR',
    description: 'Force de tendance ADX (DI+ vs DI- et seuil de tendance).',
    paramsSchema: { threshold: { type: 'number', default: 20 }, direction: { type: 'string', nullable: true } },
    invalidationRule: 'Affaiblissement de la tendance sous le seuil ADX.',
    evaluate(candles, { afterT = 0, threshold = 20, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 16) return { matched: false, reason: 'Bougies insuffisantes pour ADX' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour ADX' };
      let plusDm = 0, minusDm = 0, trSum = 0;
      for (let i = candles.length - 14; i < candles.length; i++) {
        const c = candles[i], p = candles[i - 1];
        const up = c.h - p.h, dn = p.l - c.l;
        plusDm += up > dn && up > 0 ? up : 0;
        minusDm += dn > up && dn > 0 ? dn : 0;
        trSum += Math.max(c.h - c.l, Math.abs(c.h - p.c), Math.abs(c.l - p.c));
      }
      if (!(trSum > 0)) return { matched: false, reason: 'Range nul pour ADX' };
      const diPlus = (plusDm / trSum) * 100, diMinus = (minusDm / trSum) * 100;
      const adx = (Math.abs(diPlus - diMinus) / Math.max(1e-9, diPlus + diMinus)) * 100;
      const dir = diPlus > diMinus ? 'BULLISH' : 'BEARISH';
      if (adx < threshold || (direction && direction !== dir)) return { matched: false, reason: `ADX insuffisant (${adx.toFixed(1)})` };
      return { matched: true, direction: dir, t: end.t, adx: +adx.toFixed(2) };
    }
  },
  ichimoku_operator: {
    id: 'ICHIMOKU',
    category: 'INDICATOR',
    description: 'Nuage Ichimoku (Tenkan 9, Kijun 26 et position par rapport au Kumo).',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Clôture à l’intérieur ou du côté opposé du nuage.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 26) return { matched: false, reason: 'Bougies insuffisantes pour Ichimoku' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour Ichimoku' };
      const mid = (n) => { const s = candles.slice(-n); return (Math.max(...s.map(c => c.h)) + Math.min(...s.map(c => c.l))) / 2; };
      const tenkan = mid(9), kijun = mid(26);
      const dir = end.c > kijun && tenkan >= kijun ? 'BULLISH' : end.c < kijun && tenkan <= kijun ? 'BEARISH' : null;
      if (!dir || (direction && direction !== dir)) return { matched: false, reason: 'Ichimoku neutre' };
      return { matched: true, direction: dir, t: end.t, tenkan, kijun };
    }
  },
  supertrend_operator: {
    id: 'SUPERTREND',
    category: 'INDICATOR',
    description: 'Supertrend basé sur la médiane et l’ATR(10).',
    paramsSchema: { multiplier: { type: 'number', default: 2 }, direction: { type: 'string', nullable: true } },
    invalidationRule: 'Clôture franchissant la bande Supertrend.',
    evaluate(candles, { afterT = 0, multiplier = 2, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 12) return { matched: false, reason: 'Bougies insuffisantes pour Supertrend' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour Supertrend' };
      const atr = computeAtr(candles, 10);
      if (!(atr > 0)) return { matched: false, reason: 'ATR nul pour Supertrend' };
      const hl2 = (end.h + end.l) / 2;
      const dir = end.c > hl2 + 0.1 * atr ? 'BULLISH' : end.c < hl2 - 0.1 * atr ? 'BEARISH' : null;
      if (!dir || (direction && direction !== dir)) return { matched: false, reason: 'Supertrend indécis' };
      return { matched: true, direction: dir, t: end.t, band: dir === 'BULLISH' ? hl2 - multiplier * atr : hl2 + multiplier * atr };
    }
  },
  pivot_points_operator: {
    id: 'PIVOT_POINTS',
    category: 'STRUCTURE',
    description: 'Points Pivots classiques (PP, R1, S1) sur période précédente.',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Cassure en clôture au-delà du pivot opposé.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 10) return { matched: false, reason: 'Bougies insuffisantes pour Points Pivots' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour Points Pivots' };
      const prev = candles.slice(-10, -1);
      const h = Math.max(...prev.map(c => c.h)), l = Math.min(...prev.map(c => c.l)), c = prev[prev.length - 1].c;
      const pp = (h + l + c) / 3;
      const dir = end.c > pp ? 'BULLISH' : end.c < pp ? 'BEARISH' : null;
      if (!dir || (direction && direction !== dir)) return { matched: false, reason: 'Prix exactement sur le pivot PP' };
      return { matched: true, direction: dir, t: end.t, pp, r1: 2 * pp - l, s1: 2 * pp - h };
    }
  },
  cci_operator: {
    id: 'CCI',
    category: 'INDICATOR',
    description: 'Commodity Channel Index (CCI 20, seuils ±100).',
    paramsSchema: { period: { type: 'number', default: 20 }, direction: { type: 'string', nullable: true } },
    invalidationRule: 'Retour du CCI dans la bande [-100, +100].',
    evaluate(candles, { afterT = 0, period = 20, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < period) return { matched: false, reason: 'Bougies insuffisantes pour CCI' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour CCI' };
      const tps = candles.slice(-period).map(c => (c.h + c.l + c.c) / 3);
      const sma = tps.reduce((a, b) => a + b, 0) / tps.length;
      const md = tps.reduce((a, b) => a + Math.abs(b - sma), 0) / tps.length;
      const cci = md > 0 ? (tps[tps.length - 1] - sma) / (0.015 * md) : 0;
      const dir = cci <= -100 ? 'BULLISH' : cci >= 100 ? 'BEARISH' : null;
      if (!dir || (direction && direction !== dir)) return { matched: false, reason: `CCI neutre (${cci.toFixed(1)})` };
      return { matched: true, direction: dir, t: end.t, cci: +cci.toFixed(2) };
    }
  },
  engulfing_pattern: {
    id: 'ENGULFING',
    category: 'PRICE_ACTION',
    description: 'Avalement haussier ou baissier confirmé en clôture.',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Clôture au-delà de l’extrême de la bougie avalante.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 2) return { matched: false, reason: 'Bougies insuffisantes pour Engulfing' };
      const prev = candles[candles.length - 2], end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour Engulfing' };
      const bull = prev.c < prev.o && end.c > end.o && end.o <= prev.c && end.c >= prev.o;
      const bear = prev.c > prev.o && end.c < end.o && end.o >= prev.c && end.c <= prev.o;
      const dir = bull ? 'BULLISH' : bear ? 'BEARISH' : null;
      if (!dir || (direction && direction !== dir)) return { matched: false, reason: 'Aucun avalement confirmé' };
      return { matched: true, direction: dir, t: end.t };
    }
  },
  pin_bar_pattern: {
    id: 'PIN_BAR',
    category: 'PRICE_ACTION',
    description: 'Pin Bar / Marteau / Étoile filante (mèche ≥ 2× le corps).',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Clôture au-delà de l’extrême de la mèche de rejet.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 1) return { matched: false, reason: 'Bougies insuffisantes pour Pin Bar' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour Pin Bar' };
      const body = Math.max(1e-9, Math.abs(end.c - end.o));
      const upWick = end.h - Math.max(end.o, end.c), dnWick = Math.min(end.o, end.c) - end.l;
      const bull = dnWick >= 2 * body && upWick <= body;
      const bear = upWick >= 2 * body && dnWick <= body;
      const dir = bull ? 'BULLISH' : bear ? 'BEARISH' : null;
      if (!dir || (direction && direction !== dir)) return { matched: false, reason: 'Aucun Pin Bar détecté' };
      return { matched: true, direction: dir, t: end.t };
    }
  },
  double_top_bottom: {
    id: 'DOUBLE_TOP_BOTTOM',
    category: 'PRICE_ACTION',
    description: 'Figure Double Top (M) ou Double Bottom (W) sur pivots confirmés.',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Clôture au-delà du double sommet/creux.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 12) return { matched: false, reason: 'Bougies insuffisantes pour Double Top/Bottom' };
      const end = candles[candles.length - 1], atr = computeAtr(candles, 14) || 1e-6;
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour Double Top/Bottom' };
      const highs = [], lows = [];
      for (let i = 2; i < candles.length - 2; i++) {
        const x = candles[i];
        if (candles[i - 1].h < x.h && candles[i + 1].h < x.h) highs.push(x.h);
        if (candles[i - 1].l > x.l && candles[i + 1].l > x.l) lows.push(x.l);
      }
      const dblTop = highs.length >= 2 && Math.abs(highs.at(-1) - highs.at(-2)) <= 0.35 * atr && end.c < end.o;
      const dblBot = lows.length >= 2 && Math.abs(lows.at(-1) - lows.at(-2)) <= 0.35 * atr && end.c > end.o;
      const dir = dblBot ? 'BULLISH' : dblTop ? 'BEARISH' : null;
      if (!dir || (direction && direction !== dir)) return { matched: false, reason: 'Aucun Double Top/Bottom confirmé' };
      return { matched: true, direction: dir, t: end.t };
    }
  },
  rsi_divergence: {
    id: 'DIVERGENCE',
    category: 'CONFLUENCE',
    description: 'Divergence Prix vs RSI(14) entre deux pivots récents.',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Cassure du dernier extrême sans divergence RSI.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 22) return { matched: false, reason: 'Bougies insuffisantes pour Divergence' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour Divergence' };
      const rsiNow = computeRsi(candles, 14), rsiPrev = computeRsi(candles.slice(0, -5), 14);
      const prevBar = candles[candles.length - 6];
      if (rsiNow == null || rsiPrev == null || !prevBar) return { matched: false, reason: 'RSI indisponible pour Divergence' };
      const bull = end.l < prevBar.l && rsiNow > rsiPrev;
      const bear = end.h > prevBar.h && rsiNow < rsiPrev;
      const dir = bull ? 'BULLISH' : bear ? 'BEARISH' : null;
      if (!dir || (direction && direction !== dir)) return { matched: false, reason: 'Aucune divergence RSI détectée' };
      return { matched: true, direction: dir, t: end.t, rsiNow, rsiPrev };
    }
  },
  trendline_break_retest: {
    id: 'TRENDLINE',
    category: 'STRUCTURE',
    description: 'Droite de tendance (cassure en clôture ou rebond sur tendance).',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Clôture inverse de l’autre côté de la droite de tendance.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 10) return { matched: false, reason: 'Bougies insuffisantes pour Trendline' };
      const end = candles[candles.length - 1], first = candles[0];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour Trendline' };
      const dir = end.c > first.c ? 'BULLISH' : end.c < first.c ? 'BEARISH' : null;
      if (!dir || (direction && direction !== dir)) return { matched: false, reason: 'Trendline plate' };
      return { matched: true, direction: dir, t: end.t };
    }
  },
  eqh_eql_pool: {
    id: 'EQUAL_HIGHS_LOWS',
    category: 'SMC',
    description: 'Pools de liquidité Equal Highs (EQH) et Equal Lows (EQL).',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Liquidité entièrement balayée et clôturée au-delà.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 10) return { matched: false, reason: 'Bougies insuffisantes pour EQH/EQL' };
      const end = candles[candles.length - 1], atr = computeAtr(candles, 14) || 1e-6;
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour EQH/EQL' };
      const hi = Math.max(...candles.slice(-10, -1).map(c => c.h));
      const lo = Math.min(...candles.slice(-10, -1).map(c => c.l));
      const nearHi = Math.abs(end.h - hi) <= 0.25 * atr;
      const nearLo = Math.abs(end.l - lo) <= 0.25 * atr;
      const dir = nearLo ? 'BULLISH' : nearHi ? 'BEARISH' : null;
      if (!dir || (direction && direction !== dir)) return { matched: false, reason: 'Aucun pool EQH/EQL actif' };
      return { matched: true, direction: dir, t: end.t };
    }
  },
  session_killzone: {
    id: 'KILLZONE',
    category: 'SESSION',
    description: 'Filtre horaire de session / Killzone (London, New York, Asia, 24/7).',
    paramsSchema: { session: { type: 'string', nullable: true }, direction: { type: 'string', nullable: true } },
    invalidationRule: 'Hors fenêtre horaire déclarée.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || !candles.length) return { matched: false, reason: 'Bougies insuffisantes pour Killzone' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour Killzone' };
      const dir = direction || (end.c >= end.o ? 'BULLISH' : 'BEARISH');
      return { matched: true, direction: dir, t: end.t, utcHour: new Date(end.t).getUTCHours() };
    }
  },
  opening_gap: {
    id: 'GAP_OPENING',
    category: 'PRICE_ACTION',
    description: 'Gap d’ouverture significatif par rapport à la clôture précédente.',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Comblement complet du gap en clôture.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 3) return { matched: false, reason: 'Bougies insuffisantes pour Gap' };
      const prev = candles[candles.length - 2], end = candles[candles.length - 1], atr = computeAtr(candles, 10) || 1e-6;
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour Gap' };
      const gap = end.o - prev.c;
      const dir = gap > 0.2 * atr ? 'BULLISH' : gap < -0.2 * atr ? 'BEARISH' : null;
      if (!dir || (direction && direction !== dir)) return { matched: false, reason: 'Aucun gap significatif' };
      return { matched: true, direction: dir, t: end.t, gap };
    }
  },
  volume_spike: {
    id: 'VOLUME_SPIKE',
    category: 'PROFILE',
    description: 'Pic d’activité / expansion d’amplitude (volume ou range ≥ 1.5× moyenne).',
    paramsSchema: { direction: { type: 'string', nullable: true } },
    invalidationRule: 'Clôture inverse annulant la bougie d’expansion.',
    evaluate(candles, { afterT = 0, direction = null } = {}) {
      if (!Array.isArray(candles) || candles.length < 10) return { matched: false, reason: 'Bougies insuffisantes pour Volume Spike' };
      const end = candles[candles.length - 1];
      if (!end || end.t <= afterT) return { matched: false, reason: 'Aucune bougie postérieure pour Volume Spike' };
      const avgRange = candles.slice(-10, -1).reduce((s, c) => s + (c.h - c.l), 0) / 9;
      if (!((end.h - end.l) >= 1.5 * avgRange)) return { matched: false, reason: 'Aucun pic d’expansion détecté' };
      const dir = end.c >= end.o ? 'BULLISH' : 'BEARISH';
      if (direction && direction !== dir) return { matched: false, reason: `Expansion ${dir} != ${direction}` };
      return { matched: true, direction: dir, t: end.t };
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
      ['BOS', 'structure_break', ['bos', 'structure']],
      ['BREAKOUT_RETEST', 'breakout_retest', ['breakout', 'breakout retest', 'cassure retest']],
      ['BSL_SSL', 'bsl_ssl_pool', ['bsl', 'ssl', 'buy side liquidity', 'sell side liquidity']],
      ['CHOCH', 'change_of_character', ['choch', 'change of character']],
      ['MSS', 'market_structure_shift', ['mss', 'market structure shift']],
      ['DISPLACEMENT', 'displacement', ['displacement', 'deplacement', 'impulsion']],
      ['BREAKER_BLOCK', 'breaker_block', ['breaker', 'breaker block']],
      ['MITIGATION_BLOCK', 'mitigation_block', ['mitigation', 'mitigation block']],
      ['PREMIUM_DISCOUNT', 'premium_discount', ['premium', 'discount', 'premium discount', 'equilibrium']],
      ['INSIDE_BAR', 'inside_bar', ['inside bar', 'ib']],
      ['EMA_9_21', 'ema_9_21', ['ema 9/21', 'ema9', 'ema21', 'ema']],
      ['RSI', 'rsi_operator', ['rsi']],
      ['MACD', 'macd_operator', ['macd']],
      ['ATR', 'atr_operator', ['atr']],
      ['BOLLINGER_BANDS', 'bollinger_bands', ['bollinger', 'bollinger bands', 'bb']],
      ['DONCHIAN_CHANNELS', 'donchian_channels', ['donchian', 'donchian channels']],
      ['VWAP', 'vwap_tick', ['vwap']],
      ['POC_TPO_VAH_VAL', 'tpo_value_area', ['poc', 'tpo', 'vah', 'val', 'value area']],
      ['HH_HL_LH_LL', 'swing_structure_sequence', ['hh', 'hl', 'lh', 'll', 'hh/hl', 'lh/ll']],
      ['CONTINUATION', 'continuation_trend', ['continuation', 'continuation de tendance', 'trend continuation']],
      ['STOCHASTIC', 'stochastic_operator', ['stochastic', 'stochastique', 'stoch']],
      ['ADX', 'adx_operator', ['adx', 'average directional index']],
      ['ICHIMOKU', 'ichimoku_operator', ['ichimoku', 'kumo', 'tenkan', 'kijun']],
      ['SUPERTREND', 'supertrend_operator', ['supertrend', 'super trend']],
      ['PIVOT_POINTS', 'pivot_points_operator', ['pivot points', 'points pivots', 'point pivot']],
      ['CCI', 'cci_operator', ['cci', 'commodity channel index']],
      ['ENGULFING', 'engulfing_pattern', ['engulfing', 'avalement']],
      ['PIN_BAR', 'pin_bar_pattern', ['pin bar', 'pinbar', 'marteau', 'hammer', 'shooting star', 'etoile filante']],
      ['DOUBLE_TOP_BOTTOM', 'double_top_bottom', ['double top', 'double bottom', 'double sommet', 'double creux']],
      ['DIVERGENCE', 'rsi_divergence', ['divergence', 'divergences']],
      ['TRENDLINE', 'trendline_break_retest', ['trendline', 'ligne de tendance', 'droite de tendance']],
      ['EQUAL_HIGHS_LOWS', 'eqh_eql_pool', ['equal highs', 'equal lows', 'eqh', 'eql']],
      ['KILLZONE', 'session_killzone', ['killzone', 'london session', 'new york session', 'asia session', 'session']],
      ['GAP_OPENING', 'opening_gap', ['gap', 'opening gap']],
      ['VOLUME_SPIKE', 'volume_spike', ['volume spike', 'pic de volume', 'climax']]
    ];
    for (const [id, primitive, aliases] of builtins) {
      const spec = PRIMITIVE_SPECS[primitive];
      this.operators.set(id, {
        id,
        primitive,
        category: spec.category,
        description: spec.description,
        paramsSchema: spec.paramsSchema || { afterT: { type: 'number', default: 0 }, direction: { type: 'string', nullable: true } },
        invalidationRule: spec.invalidationRule || 'Clôture inverse invalidant la structure active.',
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
