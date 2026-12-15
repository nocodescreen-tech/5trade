'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const CaptureAnalyzer = require('../delivery/capture-analyzer');

function makeSeries(n = 80, trend = 1) {
  const out = [];
  let p = 2600;
  for (let i = 0; i < n; i++) {
    const o = p;
    const c = p + trend * 1.5;
    out.push({ t: 1790000000000 + i * 900000, o, h: Math.max(o, c) + 2, l: Math.min(o, c) - 2, c, v: 100, closed: true });
    p = c;
  }
  return out;
}

describe('CaptureAnalyzer (Auto-TF + Live Data + Comparison)', () => {
  it('builds auto-detect prompt when autoDetect=true', () => {
    const prompt = CaptureAnalyzer.buildVisionPrompt({ pair: 'XAUUSD', autoDetect: true, fileCount: 2 });
    assert.match(prompt, /\[AUTO_DETECT\]/);
    assert.match(prompt, /AUTO-DÉTECTION REQUISE/);
  });

  it('parses [AUTO_DETECT] pair and timeframes accurately', () => {
    const visionText = `[AUTO_DETECT]
PAIR: EURUSD
TIMEFRAMES: M15, H1
[/AUTO_DETECT]
Structure haussière sur M15 et H1.`;
    const parsed = CaptureAnalyzer.parseAutoDetect(visionText, 'XAUUSD', ['H1'], 2);
    assert.equal(parsed.pair, 'EURUSD');
    assert.deepEqual(parsed.timeframes, ['M15', 'H1']);
    assert.equal(parsed.autoDetected, true);
  });

  it('gathers live market data, patterns and calendar context, and compares alignment', async () => {
    const mockMarket = {
      async getCandles() {
        return { provider: 'deriv', source: 'live', candles: makeSeries(80, 1) };
      }
    };
    const mockPatterns = {
      analyse() {
        return { atr: 4.5, retenus: [{ id: 'engulfing', nom: 'Avalement haussier', sens: 'long' }] };
      }
    };
    const { marketSnapshot, fundamental } = await CaptureAnalyzer.gatherMarketAndFundamentalContext({
      pair: 'XAUUSD',
      timeframes: ['M15', 'H1'],
      Market: mockMarket,
      Patterns: mockPatterns,
      filtreCalendrier: async () => ({ ok: true, detail: 'Calendrier libre' })
    });

    assert.equal(marketSnapshot.available, true);
    assert.equal(marketSnapshot.overallBias, 'bullish');
    assert.equal(marketSnapshot.timeframes.length, 2);
    assert.equal(marketSnapshot.timeframes[0].patterns[0].nom, 'Avalement haussier');
    assert.equal(fundamental.calendarOk, true);

    const aligned = CaptureAnalyzer.compareVisionWithMarket({
      visionAnalysis: 'Biais bullish confirmé, structure HH/HL haussière, achat sur retest.',
      marketSnapshot,
      fundamental,
      strategies: [{ id: 's1', title: 'Test Strat', relevanceScore: 5, structured: { rules: { r1: true } } }]
    });
    assert.equal(aligned.alignment, 'ALIGNED');
    assert.equal(aligned.strategiesEvaluated.length, 1);

    const conflict = CaptureAnalyzer.compareVisionWithMarket({
      visionAnalysis: 'Biais bearish clair, vente sous résistance, sell setup.',
      marketSnapshot,
      fundamental,
      strategies: []
    });
    assert.equal(conflict.alignment, 'CONFLICT');
  });
});
