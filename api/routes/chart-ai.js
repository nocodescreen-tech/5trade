'use strict';

const EventBus = require('../core/event-bus');

const store = new Map();

function keyOf(symbol, tf) {
  return `${String(symbol || '').trim().toUpperCase()}::${String(tf || '5m').trim()}`;
}

function ema(values, period) {
  if (!Array.isArray(values) || values.length < period) return null;
  const k = 2 / (period + 1);
  let v = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < values.length; i++) v = values[i] * k + v * (1 - k);
  return v;
}

function computeChartAnnotations(candles, { symbol, tf, Patterns } = {}) {
  const closed = (Array.isArray(candles) ? candles : [])
    .filter((c) => c && c.closed !== false && Number.isFinite(c.t) && [c.o, c.h, c.l, c.c].every(Number.isFinite))
    .sort((a, b) => a.t - b.t);
  if (closed.length < 20) {
    throw Error('Historique insuffisant pour tracer les niveaux IA (< 20 bougies)');
  }

  const recent = closed.slice(-60);
  const last = recent[recent.length - 1];
  const lastSec = Math.floor(last.t / 1000);
  const closes = closed.map((c) => c.c);
  const e20 = ema(closes, 20);
  const e50 = ema(closes, 50);
  const bias = e20 != null && e50 != null ? (e20 > e50 ? 'BULLISH' : e20 < e50 ? 'BEARISH' : 'NEUTRE') : 'NEUTRE';

  const swingHigh = Math.max(...recent.slice(-40).map((c) => c.h));
  const swingLow = Math.min(...recent.slice(-40).map((c) => c.l));

  let atrVal = null;
  let patternMarkers = [];
  let patternNames = [];
  if (Patterns && typeof Patterns.analyse === 'function') {
    try {
      const p = Patterns.analyse(closed);
      if (Number.isFinite(p?.atr)) atrVal = p.atr;
      const retenus = (p?.retenus || []).slice(0, 4);
      patternNames = retenus.map((m) => m.nom || m.id);
      patternMarkers = retenus.map((m) => {
        const isLong = m.sens === 'long';
        const isShort = m.sens === 'short';
        return {
          time: lastSec,
          position: isShort ? 'aboveBar' : 'belowBar',
          color: isLong ? '#22d38a' : isShort ? '#f2545b' : '#38bdf8',
          shape: isLong ? 'arrowUp' : isShort ? 'arrowDown' : 'circle',
          text: `IA: ${m.nom || m.id}`
        };
      });
    } catch {}
  }

  const zones = [];
  for (let i = Math.max(2, recent.length - 30); i < recent.length; i++) {
    const a = recent[i - 2];
    const b = recent[i];
    if (b.l > a.h) {
      zones.push({
        fromTime: Math.floor(a.t / 1000),
        toTime: lastSec,
        high: b.l,
        low: a.h,
        label: 'FVG Haussier IA',
        fill: 'rgba(34, 211, 138, 0.14)',
        border: 'rgba(34, 211, 138, 0.65)'
      });
    } else if (b.h < a.l) {
      zones.push({
        fromTime: Math.floor(a.t / 1000),
        toTime: lastSec,
        high: a.l,
        low: b.h,
        label: 'FVG Baissier IA',
        fill: 'rgba(242, 84, 91, 0.14)',
        border: 'rgba(242, 84, 91, 0.65)'
      });
    }
  }

  const lines = [
    { price: swingHigh, title: 'Résistance IA', color: '#f2545b', style: 'dashed' },
    { price: swingLow, title: 'Support IA', color: '#22d38a', style: 'dashed' }
  ];
  if (atrVal && bias !== 'NEUTRE') {
    const isBull = bias === 'BULLISH';
    lines.push({
      price: isBull ? +(last.c - 1.5 * atrVal).toFixed(4) : +(last.c + 1.5 * atrVal).toFixed(4),
      title: 'SL IA (1.5 ATR)',
      color: '#fb923c',
      style: 'dotted'
    });
    lines.push({
      price: isBull ? +(last.c + 2.5 * atrVal).toFixed(4) : +(last.c - 2.5 * atrVal).toFixed(4),
      title: 'TP IA (2.5 ATR)',
      color: '#38bdf8',
      style: 'dotted'
    });
  }

  const summary = `${symbol} ${tf} · Biais ${bias} (prix ${last.c}) · Support ${swingLow} / Résistance ${swingHigh}`
    + (patternNames.length ? ` · Motifs: ${patternNames.join(', ')}` : '')
    + (zones.length ? ` · ${zones.slice(-3).length} FVG détecté(s)` : '');

  return {
    symbol,
    tf,
    bias,
    price: last.c,
    atr14: atrVal != null ? +atrVal.toFixed(4) : null,
    lines,
    zones: zones.slice(-3),
    markers: patternMarkers,
    summary,
    updatedAt: new Date().toISOString()
  };
}

async function enrichWithAI(base, { instruction, analyserIA } = {}) {
  if (typeof analyserIA !== 'function' || !instruction || !String(instruction).trim()) {
    return base;
  }
  try {
    const minValid = base.price * 0.7;
    const maxValid = base.price * 1.3;
    const prompt = `Tu es un assistant graphique TradingView. L'utilisateur demande : "${String(instruction).slice(0, 300)}".
Données réelles actuelles : ${base.summary}.
Lignes actuelles : ${JSON.stringify(base.lines)}.
Réponds en JSON strict: { "summary": "analyse concise en 1-2 phrases", "extraLines": [{ "price": number, "title": "label court", "color": "#38bdf8" }] }`;
    const out = await analyserIA([{ role: 'user', content: prompt }], { maxTokens: 500, json: true, route: 'chart-ai' });
    const parsed = JSON.parse(out);
    const extraLines = Array.isArray(parsed?.extraLines)
      ? parsed.extraLines
        .filter((l) => l && Number.isFinite(Number(l.price)) && Number(l.price) >= minValid && Number(l.price) <= maxValid && l.title)
        .slice(0, 3)
        .map((l) => ({
          price: Number(l.price),
          title: String(l.title).slice(0, 28),
          color: typeof l.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(l.color) ? l.color : '#a78bfa',
          style: 'dashed'
        }))
      : [];
    return {
      ...base,
      lines: [...base.lines, ...extraLines].slice(0, 8),
      summary: typeof parsed?.summary === 'string' && parsed.summary.trim() ? parsed.summary.trim() : base.summary,
      instruction: String(instruction).trim()
    };
  } catch {
    return base;
  }
}

function registerChartAiRoutes(app, { requireAuth, Market, Patterns, analyserIA } = {}) {
  if (!app || typeof app.get !== 'function' || typeof app.post !== 'function') {
    throw Error('Express app requis');
  }
  const auth = typeof requireAuth === 'function' ? requireAuth : (_req, _res, next) => next();

  app.get('/api/chart/annotations', auth, (req, res) => {
    const symbol = String(req.query.symbol || '').trim();
    const tf = String(req.query.tf || '5m').trim();
    if (!symbol) return res.status(400).json({ success: false, error: 'Symbole requis' });
    const data = store.get(keyOf(symbol, tf)) || null;
    return res.json({ success: true, annotations: data });
  });

  app.post('/api/chart/ai-annotate', auth, async (req, res) => {
    const b = req.body || {};
    const symbol = String(b.symbol || '').trim();
    const tf = String(b.tf || '5m').trim();
    const provider = typeof b.provider === 'string' && b.provider.trim() ? b.provider.trim() : undefined;
    const instruction = typeof b.instruction === 'string' ? b.instruction.trim() : '';
    if (!symbol || !Object.hasOwn(Market.TF_MS, tf)) {
      return res.status(400).json({ success: false, error: 'Symbole et unité de temps valides requis' });
    }
    try {
      const feed = await Market.getCandles(symbol, tf, 180, provider);
      const base = computeChartAnnotations(feed?.candles || [], { symbol, tf, Patterns });
      const finalAnnotations = await enrichWithAI(base, { instruction, analyserIA });
      store.set(keyOf(symbol, tf), finalAnnotations);
      try {
        EventBus.publish(EventBus.EVENTS.CHART_ANNOTATED, {
          symbol,
          tf,
          summary: finalAnnotations.summary,
          linesCount: finalAnnotations.lines.length,
          zonesCount: finalAnnotations.zones.length,
          markersCount: finalAnnotations.markers.length,
          annotations: finalAnnotations
        });
      } catch {}
      return res.json({ success: true, annotations: finalAnnotations });
    } catch (e) {
      return res.status(422).json({ success: false, error: String(e?.message || e).slice(0, 200) });
    }
  });

  if (typeof app.delete === 'function') {
    app.delete('/api/chart/annotations', auth, (req, res) => {
      const symbol = String(req.query.symbol || req.body?.symbol || '').trim();
      const tf = String(req.query.tf || req.body?.tf || '5m').trim();
      if (!symbol) return res.status(400).json({ success: false, error: 'Symbole requis' });
      store.delete(keyOf(symbol, tf));
      try {
        EventBus.publish(EventBus.EVENTS.CHART_ANNOTATED, { symbol, tf, cleared: true, annotations: null });
      } catch {}
      return res.json({ success: true, cleared: true });
    });
  }
}

module.exports = { computeChartAnnotations, registerChartAiRoutes };
