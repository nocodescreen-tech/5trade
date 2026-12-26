'use strict';

const EventBus = require('../core/event-bus');

const store = new Map();

function keyOf(symbol, tf, provider) {
  return JSON.stringify([String(symbol||'').trim().toUpperCase(),String(tf||'5m').trim(),String(provider||'').trim().toLowerCase()]);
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

const unitLabel=tf=>({'1m':'M1','5m':'M5','15m':'M15','30m':'M30','1h':'H1','2h':'H2','4h':'H4','8h':'H8','1d':'D1'})[tf]||String(tf).toUpperCase();
function higherTimeframesFor(tf) {
  const order = require('../core/timeframes').TIMEFRAMES;
  const idx = order.indexOf(tf);
  if (idx < 0) return ['15m', '1h', '4h'];
  const picks = [];
  for (const candidate of ['15m', '1h', '4h', '1d']) {
    if (candidate !== tf && order.indexOf(candidate) > idx) picks.push(candidate);
    if (picks.length >= 2) break;
  }
  return picks;
}

function rsi(values, period = 14) {
  if (!Array.isArray(values) || values.length <= period) return null;
  let gains = 0;
  let losses = 0;
  for (let i = values.length - period; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  if (losses === 0) return 100;
  const rs = (gains / period) / (losses / period);
  return 100 - 100 / (1 + rs);
}

function summarizeSeries(candles, tf, { Patterns } = {}) {
  const closed = (Array.isArray(candles) ? candles : [])
    .filter((c) => c && c.closed !== false && Number.isFinite(c.t) && [c.o, c.h, c.l, c.c].every(Number.isFinite))
    .sort((a, b) => a.t - b.t);
  if (closed.length < 20) return null;
  const recent = closed.slice(-40);
  const closes = closed.map((c) => c.c);
  const e20 = ema(closes, 20);
  const e50 = ema(closes, 50);
  const rsi14 = rsi(closes, 14);
  const bias = e20 != null && e50 != null ? (e20 > e50 ? 'BULLISH' : e20 < e50 ? 'BEARISH' : 'NEUTRE') : 'NEUTRE';
  const swingHigh = Math.max(...recent.map((c) => c.h));
  const swingLow = Math.min(...recent.map((c) => c.l));
  let patternsCount = 0;
  if (Patterns && typeof Patterns.analyse === 'function') {
    try { patternsCount = (Patterns.analyse(closed)?.retenus || []).length; } catch {}
  }
  return {
    tf,
    bias,
    price: closed[closed.length - 1].c,
    rsi14: rsi14 != null ? +rsi14.toFixed(1) : null,
    swingHigh,
    swingLow,
    patternsCount
  };
}

function registerChartAiRoutes(app, { requireAuth, Market, Patterns, analyserIA, filtreCalendrier, loadAllStrategies } = {}) {
  if (!app || typeof app.get !== 'function' || typeof app.post !== 'function') {
    throw Error('Express app requis');
  }
  const auth = typeof requireAuth === 'function' ? requireAuth : (_req, _res, next) => next();

  app.get('/api/chart/annotations', auth, (req, res) => {
    const symbol = String(req.query.symbol || '').trim();
    const tf = String(req.query.tf || '5m').trim();
    if (!symbol) return res.status(400).json({ success: false, error: 'Symbole requis' });
    const provider=String(req.query.provider||'').trim();
    const data = store.get(keyOf(symbol, tf, provider)) || null;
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
      if(!feed||feed.offline||feed.source==='cache'||(provider&&feed.provider!==provider))throw Error('Flux exact indisponible pour les annotations.');
      const base = computeChartAnnotations(feed.candles || [], { symbol, tf, Patterns });
      base.provider=provider||feed.provider||null;
      const label=unitLabel(tf);
      base.lines=base.lines.map(l=>({...l,title:l.title+' '+label,tf}));
      base.zones=base.zones.map(z=>({...z,label:z.label+' '+label,tf}));
      base.markers=base.markers.map(m=>({...m,text:m.text+' '+label,tf}));

      // Multi-timeframe analysis & HTF projection onto active chart
      const htfList = Array.isArray(b.timeframes) && b.timeframes.length
        ? b.timeframes.filter((t) => t !== tf && Object.hasOwn(Market.TF_MS, t)).slice(0, 3)
        : higherTimeframesFor(tf);
      const mtfMatrix = [{
        tf,
        bias: base.bias,
        price: base.price,
        rsi14: summarizeSeries(feed?.candles || [], tf, { Patterns })?.rsi14 ?? null,
        swingHigh: base.lines.find((l) => l.title.startsWith('Résistance IA'))?.price ?? null,
        swingLow: base.lines.find((l) => l.title.startsWith('Support IA'))?.price ?? null,
        patternsCount: base.markers.length
      }];
      const htfLines = [];
      for (const htf of htfList) {
        try {
          const hFeed = await Market.getCandles(symbol, htf, 120, provider);
          if(!hFeed||hFeed.offline||hFeed.source==='cache'||(base.provider&&hFeed.provider!==base.provider))continue;
          const s = summarizeSeries(hFeed.candles || [], htf, { Patterns });
          if (s) {
            mtfMatrix.push(s);
            htfLines.push(
              { price: s.swingHigh, title: `Résistance ${unitLabel(htf)} · projection`, color: '#ec4899', style: 'dashed',tf:htf },
              { price: s.swingLow, title: `Support ${unitLabel(htf)} · projection`, color: '#14b8a6', style: 'dashed',tf:htf }
            );
          }
        } catch {}
      }
      const bullTfs = mtfMatrix.filter((m) => m.bias === 'BULLISH').length;
      const bearTfs = mtfMatrix.filter((m) => m.bias === 'BEARISH').length;
      const mtfAlignment = mtfMatrix.length===htfList.length+1&&mtfMatrix.length>1&&(bullTfs === mtfMatrix.length || bearTfs === mtfMatrix.length)
        ? 'ALIGNED'
        : (bullTfs > 0 && bearTfs > 0 ? 'CONFLICT' : 'PARTIAL');

      // Fundamental & qualified strategies context
      let fundamental = { calendarOk: true, detail: 'Calendrier libre' };
      try {
        if (typeof filtreCalendrier === 'function') {
          const cal = await filtreCalendrier(symbol);
          fundamental = { calendarOk: !!cal?.ok, detail: cal?.detail || (cal?.ok ? 'Calendrier libre' : 'Événement critique') };
        }
      } catch {}

      let qualifiedStrategies = [];
      try {
        if (typeof loadAllStrategies === 'function') {
          const docs = await loadAllStrategies();
          qualifiedStrategies = (docs || [])
            .filter((d) => d && (d.qualifieeOOS === true || d.actif !== false))
            .slice(0, 5)
            .map((d) => ({ id: d.id, title: d.title || d.id, qualifieeOOS: !!d.qualifieeOOS }));
        }
      } catch {}

      base.lines = [...base.lines, ...htfLines].slice(0, 10);
      base.mtf = { alignment: mtfAlignment, timeframes: mtfMatrix };
      base.fundamental = fundamental;
      base.strategies = qualifiedStrategies;
      base.summary = `${base.summary} · MTF ${mtfAlignment} (${mtfMatrix.map((m) => `${m.tf}:${m.bias}`).join(', ')}) · News: ${fundamental.calendarOk ? 'OK' : 'BLOQUÉ'}`;

      const finalAnnotations = await enrichWithAI(base, { instruction, analyserIA });
      store.set(keyOf(symbol, tf, provider||feed.provider), finalAnnotations);
      try {
        EventBus.publish(EventBus.EVENTS.CHART_ANNOTATED, {
          symbol,
          tf,provider:base.provider,
          summary: finalAnnotations.summary,
          linesCount: finalAnnotations.lines.length,
          zonesCount: finalAnnotations.zones.length,
          markersCount: finalAnnotations.markers.length,
          mtfAlignment,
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
      const provider=String(req.query.provider||req.body?.provider||'').trim();
      store.delete(keyOf(symbol, tf, provider));
      try {
        EventBus.publish(EventBus.EVENTS.CHART_ANNOTATED, { symbol, tf, provider, cleared: true, annotations: null });
      } catch {}
      return res.json({ success: true, cleared: true });
    });
  }
}

module.exports = { computeChartAnnotations, higherTimeframesFor, summarizeSeries, registerChartAiRoutes };
