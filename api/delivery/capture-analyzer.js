'use strict';

const TF_ALIASES = {
  M1: '1m', '1M': '1m',
  M5: '5m', '5M': '5m',
  M15: '15m', '15M': '15m',
  M30: '30m', '30M': '30m',
  H1: '1h', '1H': '1h', '60': '1h',
  H2: '2h', '2H': '2h', '120': '2h',
  H4: '4h', '4H': '4h', '240': '4h',
  H8: '8h', '8H': '8h', '480': '8h',
  D1: '1d', '1D': '1d', D: '1d'
};

const MARKET_TO_LABEL = {
  '1m': 'M1',
  '5m': 'M5',
  '15m': 'M15',
  '30m': 'M30',
  '1h': 'H1',
  '2h': 'H2',
  '4h': 'H4',
  '8h': 'H8',
  '1d': 'D1'
};

function normalizeTimeframe(raw) {
  const key = String(raw || '').trim().toUpperCase();
  const marketTf = TF_ALIASES[key] || null;
  return marketTf ? { label: MARKET_TO_LABEL[marketTf], marketTf } : null;
}

function resolvePairSymbol(pair) {
  const clean = String(pair || 'XAUUSD').trim().toUpperCase().replace(/[^A-Z0-9_.-]/g, '');
  if (!clean) return 'frxXAUUSD';
  if (/^(FRX|R_|1HZ|BOOM|CRASH)/.test(clean)) return clean;
  if (/^(XAUUSD|XAGUSD|EURUSD|GBPUSD|USDJPY|AUDUSD|USDCHF|EURJPY|GBPJPY)$/.test(clean)) {
    return 'frx' + clean;
  }
  return clean;
}

function buildVisionPrompt({ pair, timeframes = [], autoDetect = false, notes = '', fileCount = 1 } = {}) {
  const tfLine = autoDetect || !timeframes.length || timeframes.includes('AUTO')
    ? `AUTO-DÉTECTION REQUISE : lis le symbole exact et l'unité de temps (M1, M5, M15, M30, H1, H2, H4, H8, D1) affichés dans l'en-tête de CHAQUE capture (dans l'ordre des ${fileCount} image(s)).`
    : `Timeframes fournis (dans l'ordre des images) : ${timeframes.join(', ')}`;

  const headerBlock = autoDetect || !timeframes.length || timeframes.includes('AUTO')
    ? `Commence OBLIGATOIREMENT ta réponse par ce bloc exact :
[AUTO_DETECT]
PAIR: <symbole lu sur le graphique, ex: XAUUSD>
TIMEFRAMES: <liste séparée par des virgules dans l'ordre des images, ex: M15, H1>
[/AUTO_DETECT]

`
    : '';

  return `${headerBlock}Tu es un analyste trading institutionnel senior (Price Action, SMC/ICT, Liquidité et Structure).
Analyse en profondeur les ${fileCount} capture(s) de graphique fournie(s).

Paire indicative : ${pair || 'XAUUSD'}
${tfLine}
${notes ? 'Contexte du trader : ' + notes : ''}

Pour CHAQUE capture, fournis une analyse technique complète et chiffrée :
1. Identification exacte : paire, timeframe, prix actuel visible, session/heure si visible.
2. Tendance et structure : HH/HL, LH/LL, range ou compression, phase (impulsion / correction / distribution / accumulation).
3. Niveaux clés et liquidité : prix exacts des supports, résistances, Equal Highs/Lows, buy-side / sell-side liquidity.
4. Zones institutionnelles : Order Blocks, Fair Value Gaps (FVG / imbalances), Premium vs Discount.
5. Cassures et motifs : dernier BOS / CHoCH, avalements (engulfing), pin bar, doji, double top/bottom visibles.
6. Biais directionnel (BULLISH / BEARISH / NEUTRE), scénario prioritaire, zone d'entrée, Stop Loss, TP1/TP2 et invalidation exacte.

Termine par une synthèse multi-timeframe (alignement ou conflit entre unités de temps).
Sois factuel : ne cite que les prix et éléments réellement visibles sur les images.`;
}

function parseAutoDetect(visionText, fallbackPair = 'XAUUSD', fallbackTimeframes = ['H1'], fileCount = 1) {
  const text = String(visionText || '');
  const block = text.match(/\[AUTO_DETECT\]([\s\S]*?)\[\/AUTO_DETECT\]/i);
  let detectedPair = null;
  let detectedTfs = [];

  if (block) {
    const pairMatch = block[1].match(/PAIR\s*:\s*([A-Za-z0-9_./-]{3,20})/i);
    if (pairMatch) detectedPair = pairMatch[1].trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
    const tfMatch = block[1].match(/TIMEFRAMES?\s*:\s*([^\r\n]+)/i);
    if (tfMatch) {
      detectedTfs = tfMatch[1]
        .split(/[,;|/]+/)
        .map((t) => normalizeTimeframe(t))
        .filter(Boolean)
        .map((x) => x.label);
    }
  }

  if (!detectedTfs.length) {
    const found = text.match(/\b(M1|M5|M15|M30|H1|H2|H4|H8|D1|1m|5m|15m|30m|1h|2h|4h|8h|1d)\b/g) || [];
    const seen = [];
    for (const tok of found) {
      const norm = normalizeTimeframe(tok);
      if (norm && !seen.includes(norm.label)) seen.push(norm.label);
      if (seen.length >= Math.max(1, fileCount)) break;
    }
    detectedTfs = seen;
  }

  const cleanFallback = (Array.isArray(fallbackTimeframes) ? fallbackTimeframes : [])
    .map((t) => normalizeTimeframe(t))
    .filter(Boolean)
    .map((x) => x.label);

  const timeframes = detectedTfs.length
    ? detectedTfs.slice(0, Math.max(1, fileCount))
    : (cleanFallback.length ? cleanFallback : ['H1']);

  return {
    pair: detectedPair || String(fallbackPair || 'XAUUSD').toUpperCase(),
    timeframes,
    autoDetected: !!(detectedPair || detectedTfs.length)
  };
}

function ema(values, period) {
  if (!Array.isArray(values) || values.length < period) return null;
  const k = 2 / (period + 1);
  let val = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < values.length; i++) val = values[i] * k + val * (1 - k);
  return val;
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

function extractVisualBias(visionText) {
  const txt = String(visionText || '').toLowerCase();
  const bullMatches = (txt.match(/\b(bullish|haussier|haussière|achat|buy)\b/g) || []).length;
  const bearMatches = (txt.match(/\b(bearish|baissier|baissière|vente|sell)\b/g) || []).length;
  if (bullMatches > bearMatches + 1) return 'bullish';
  if (bearMatches > bullMatches + 1) return 'bearish';
  if (bullMatches === 0 && bearMatches === 0) return 'unknown';
  return 'neutral';
}

async function gatherMarketAndFundamentalContext({
  pair,
  timeframes = ['M15', 'H1'],
  Market,
  Patterns,
  filtreCalendrier
} = {}) {
  const marketSymbol = resolvePairSymbol(pair);
  const tfTargets = [];
  for (const label of timeframes) {
    const norm = normalizeTimeframe(label);
    if (norm && !tfTargets.some((x) => x.marketTf === norm.marketTf)) {
      tfTargets.push(norm);
    }
  }
  if (!tfTargets.length) tfTargets.push({ label: 'H1', marketTf: '1h' });

  const perTimeframe = [];
  let lastPrice = null;
  let bullCount = 0;
  let bearCount = 0;

  if (Market && typeof Market.getCandles === 'function') {
    for (const target of tfTargets.slice(0, 3)) {
      try {
        const data = await Market.getCandles(marketSymbol, target.marketTf, 180);
        const closed = (data?.candles || []).filter((c) => c && c.closed !== false);
        if (closed.length < 30) {
          perTimeframe.push({ timeframe: target.label, available: false, reason: 'Bougies insuffisantes' });
          continue;
        }
        const closes = closed.map((c) => c.c);
        const price = closes[closes.length - 1];
        if (lastPrice === null) lastPrice = price;
        const e9 = ema(closes, 9);
        const e21 = ema(closes, 21);
        const e50 = ema(closes, 50);
        const rsi14 = rsi(closes, 14);
        const bias = e9 != null && e21 != null ? (e9 > e21 ? 'bullish' : e9 < e21 ? 'bearish' : 'neutral') : 'neutral';
        if (bias === 'bullish') bullCount++;
        if (bias === 'bearish') bearCount++;

        let detectedPatterns = [];
        let atrVal = null;
        if (Patterns && typeof Patterns.analyse === 'function') {
          try {
            const p = Patterns.analyse(closed);
            atrVal = Number.isFinite(p?.atr) ? +p.atr.toFixed(4) : null;
            detectedPatterns = (p?.retenus || []).slice(0, 6).map((m) => ({
              id: m.id || m.catalogueId,
              nom: m.nom || m.id,
              sens: m.sens || 'neutre',
              preuves: m.preuves || ''
            }));
          } catch {}
        }

        const recentHigh = Math.max(...closed.slice(-24).map((c) => c.h));
        const recentLow = Math.min(...closed.slice(-24).map((c) => c.l));
        perTimeframe.push({
          timeframe: target.label,
          available: true,
          provider: data.provider || 'unknown',
          source: data.source || 'live',
          candlesCount: closed.length,
          price,
          ema9: e9 != null ? +e9.toFixed(4) : null,
          ema21: e21 != null ? +e21.toFixed(4) : null,
          ema50: e50 != null ? +e50.toFixed(4) : null,
          rsi14: rsi14 != null ? +rsi14.toFixed(2) : null,
          atr14: atrVal,
          recentHigh,
          recentLow,
          bias,
          patterns: detectedPatterns
        });
      } catch (e) {
        perTimeframe.push({
          timeframe: target.label,
          available: false,
          reason: String(e?.message || e).slice(0, 120)
        });
      }
    }
  }

  let overallBias = 'neutral';
  if (bullCount > bearCount) overallBias = 'bullish';
  else if (bearCount > bullCount) overallBias = 'bearish';
  else if (!perTimeframe.some((x) => x.available)) overallBias = 'unknown';

  const marketSnapshot = {
    symbol: marketSymbol,
    pair: String(pair || 'XAUUSD').toUpperCase(),
    available: perTimeframe.some((x) => x.available),
    lastPrice,
    overallBias,
    timeframes: perTimeframe
  };

  let fundamental = { calendarOk: true, calendarDetail: 'Aucune alerte critique détectée', macroBias: null };
  try {
    if (typeof filtreCalendrier === 'function') {
      const cal = await filtreCalendrier(pair);
      fundamental.calendarOk = !!cal?.ok;
      fundamental.calendarDetail = cal?.detail || (cal?.ok ? 'Calendrier libre' : 'Événement à fort impact');
    }
    const { evaluateMacroPolicy, loadMacroEvents } = require('../market-intelligence/macro-policy');
    const events = typeof loadMacroEvents === 'function' ? await loadMacroEvents() : [];
    const mp = evaluateMacroPolicy({ events, instrument: String(pair || 'XAUUSD').replace(/^frx/i, '').toUpperCase() });
    if (mp) {
      fundamental.macroBias = mp.bias || mp.summary || null;
      fundamental.macroRisk = mp.riskLevel || null;
    }
  } catch {}

  return { marketSnapshot, fundamental };
}

function compareVisionWithMarket({ visionAnalysis, marketSnapshot, fundamental, strategies = [] } = {}) {
  const visualBias = extractVisualBias(visionAnalysis);
  const marketBias = marketSnapshot?.overallBias || 'unknown';
  let alignment = 'UNVERIFIED';
  let summary = 'Données marché indisponibles pour confronter la capture.';

  if (marketSnapshot?.available && visualBias !== 'unknown' && marketBias !== 'unknown') {
    if (visualBias === marketBias) {
      alignment = 'ALIGNED';
      summary = `Capture (${visualBias}) alignée avec les données marché en direct (${marketBias}).`;
    } else if (visualBias === 'neutral' || marketBias === 'neutral') {
      alignment = 'PARTIAL';
      summary = `Alignement partiel : capture=${visualBias}, données marché=${marketBias}.`;
    } else {
      alignment = 'CONFLICT';
      summary = `Conflit détecté : la capture indique ${visualBias} alors que le flux réel indique ${marketBias}.`;
    }
  }

  return {
    visualBias,
    marketBias,
    alignment,
    summary,
    calendarOk: fundamental?.calendarOk !== false,
    strategiesEvaluated: (strategies || []).map((s) => ({
      id: s.id,
      title: s.title,
      relevanceScore: s.relevanceScore,
      executable: !!(s.structured?.rules && Object.keys(s.structured.rules).length)
    }))
  };
}

function formatContextForPlan({ marketSnapshot, fundamental, comparison } = {}) {
  const tfLines = (marketSnapshot?.timeframes || []).map((t) => {
    if (!t.available) return `- ${t.timeframe}: indisponible (${t.reason})`;
    const patNames = (t.patterns || []).map((p) => `${p.nom} (${p.sens})`).join(', ') || 'aucun motif majeur';
    return `- ${t.timeframe} (${t.provider}): prix=${t.price}, biais=${t.bias}, EMA9=${t.ema9}, EMA21=${t.ema21}, RSI14=${t.rsi14}, ATR14=${t.atr14}, range24=[${t.recentLow}..${t.recentHigh}], motifs=[${patNames}]`;
  }).join('\n');

  return `=== DONNÉES MARCHÉ EN DIRECT (${marketSnapshot?.symbol || 'N/A'}) ===
${tfLines || 'Aucune série live disponible.'}

=== CONTEXTE FONDAMENTAL & CALENDRIER ===
Calendrier: ${fundamental?.calendarOk ? 'OK' : 'BLOQUÉ'} (${fundamental?.calendarDetail || 'N/A'})
Macro: ${fundamental?.macroBias || 'neutre / non renseigné'}

=== COMPARAISON CAPTURE VS MARCHÉ ===
Alignement: ${comparison?.alignment} — ${comparison?.summary}`;
}

module.exports = {
  normalizeTimeframe,
  resolvePairSymbol,
  buildVisionPrompt,
  parseAutoDetect,
  gatherMarketAndFundamentalContext,
  compareVisionWithMarket,
  formatContextForPlan
};
