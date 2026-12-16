'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { computeChartAnnotations, registerChartAiRoutes } = require('../routes/chart-ai');
const EventBus = require('../core/event-bus');

function makeCandlesWithFvg(n = 60) {
  const out = [];
  let p = 2600;
  for (let i = 0; i < n; i++) {
    const o = p;
    const step = i === n - 5 ? 18 : 1.5;
    const c = o + step;
    const l = i === n - 5 ? o + 5 : o - 1;
    const h = c + 1;
    out.push({ t: 1790000000000 + i * 300000, o, h, l, c, v: 50, closed: true });
    p = c;
  }
  return out;
}

describe('Live AI TradingView Chart Annotations', () => {
  it('computes real price lines, FVG zones, and pattern markers', () => {
    assert.throws(() => computeChartAnnotations([], { symbol: 'frxXAUUSD', tf: '5m' }), /Historique insuffisant/);
    const candles = makeCandlesWithFvg(60);
    const mockPatterns = {
      analyse() {
        return { atr: 4.2, retenus: [{ id: 'engulfing', nom: 'Avalement haussier', sens: 'long' }] };
      }
    };
    const out = computeChartAnnotations(candles, { symbol: 'frxXAUUSD', tf: '5m', Patterns: mockPatterns });
    assert.equal(out.bias, 'BULLISH');
    assert.ok(out.lines.some((l) => l.title === 'Résistance IA'));
    assert.ok(out.lines.some((l) => l.title === 'Support IA'));
    assert.ok(out.lines.some((l) => l.title.startsWith('SL IA')));
    assert.ok(out.lines.some((l) => l.title.startsWith('TP IA')));
    assert.ok(out.zones.length >= 1);
    assert.equal(out.markers[0].text, 'IA: Avalement haussier');
  });

  it('handles POST/GET/DELETE /api/chart/* and emits chart.annotated on EventBus', async () => {
    const routes = { get: {}, post: {}, delete: {} };
    const app = {
      get(p, ...h) { routes.get[p] = h[h.length - 1]; },
      post(p, ...h) { routes.post[p] = h[h.length - 1]; },
      delete(p, ...h) { routes.delete[p] = h[h.length - 1]; }
    };
    const candles = makeCandlesWithFvg(60);
    registerChartAiRoutes(app, {
      Market: { TF_MS: { '5m': 300000, '15m': 900000, '1h': 3600000, '4h': 14400000, '1d': 86400000 }, async getCandles() { return { candles }; } },
      Patterns: { analyse: () => ({ atr: 3.5, retenus: [] }) },
      filtreCalendrier: async () => ({ ok: true, detail: 'Calendrier libre' }),
      loadAllStrategies: async () => [{ id: 'bollinger-20', title: 'Bollinger 20', qualifieeOOS: true }]
    });

    const events = [];
    const unsub = EventBus.on(EventBus.EVENTS.CHART_ANNOTATED, (e) => events.push(e));

    let postBody = null;
    await routes.post['/api/chart/ai-annotate'](
      { body: { symbol: 'frxXAUUSD', tf: '5m', instruction: 'Trace FVG' } },
      { status() { return this; }, json(d) { postBody = d; return this; } }
    );
    assert.equal(postBody.success, true);
    assert.ok(postBody.annotations.lines.length >= 2);
    assert.equal(postBody.annotations.mtf.alignment, 'ALIGNED');
    assert.ok(postBody.annotations.mtf.timeframes.length >= 2);
    assert.equal(postBody.annotations.fundamental.calendarOk, true);
    assert.equal(postBody.annotations.strategies[0].qualifieeOOS, true);
    assert.equal(events.length, 1);

    let getBody = null;
    routes.get['/api/chart/annotations'](
      { query: { symbol: 'frxXAUUSD', tf: '5m' } },
      { status() { return this; }, json(d) { getBody = d; return this; } }
    );
    assert.equal(getBody.annotations.symbol, 'frxXAUUSD');

    let otherBody=null;
    routes.get['/api/chart/annotations']({query:{symbol:'frxXAUUSD',tf:'5m',provider:'binance'}},{status(){return this;},json(d){otherBody=d;return this;}});
    assert.equal(otherBody.annotations,null);
    assert.ok(postBody.annotations.lines.some(l=>l.title==='Support IA M5'));
    let delBody = null;
    routes.delete['/api/chart/annotations'](
      { query: { symbol: 'frxXAUUSD', tf: '5m' } },
      { status() { return this; }, json(d) { delBody = d; return this; } }
    );
    unsub();
    assert.equal(delBody.cleared, true);
    assert.equal(events.length, 2);
    assert.equal(events[1].payload.cleared, true);
  });
});
