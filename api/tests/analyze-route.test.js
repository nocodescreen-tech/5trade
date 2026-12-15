'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs').promises;
const { registerAnalyzeRoutes } = require('../routes/analyze');
const EventBus = require('../core/event-bus');

describe('Extracted /api/analyze route', () => {
  it('returns 400 when no images are uploaded', async () => {
    const routes = {};
    const app = { post(p, ...h) { routes[p] = h[h.length - 1]; } };
    registerAnalyzeRoutes(app, {});

    let code = 200;
    let body = null;
    await routes['/api/analyze'](
      { files: {}, body: {} },
      { status(c) { code = c; return this; }, json(d) { body = d; return this; } }
    );
    assert.equal(code, 400);
    assert.match(body.error, /Aucune image/);
  });

  it('auto-detects TF/pair, gathers market+fundamental context, and emits analysis.completed', async () => {
    const tmpFile = path.join(os.tmpdir(), `5trade-test-${Date.now()}.png`);
    await fs.writeFile(tmpFile, Buffer.from('fake-png'));

    const routes = {};
    const app = { post(p, ...h) { routes[p] = h[h.length - 1]; } };
    const emitted = [];
    const unsub = EventBus.on(EventBus.EVENTS.ANALYSIS_COMPLETED, (e) => emitted.push(e));

    const series = [];
    let p = 2600;
    for (let i = 0; i < 60; i++) {
      series.push({ t: 1790000000000 + i * 900000, o: p, h: p + 3, l: p - 2, c: p + 1, v: 10, closed: true });
      p += 1;
    }

    registerAnalyzeRoutes(app, {
      vision: {
        async analyzeImages() {
          return '[AUTO_DETECT]\nPAIR: XAUUSD\nTIMEFRAMES: M15\n[/AUTO_DETECT]\nBiais bullish fort, achat sur retest.';
        }
      },
      filtreCalendrier: async () => ({ ok: true, detail: 'Calendrier libre' }),
      loadAllStrategies: async () => [],
      searchKnowledgeBase: () => [],
      buildPlan: async ({ liveContextBlock }) => {
        assert.match(liveContextBlock, /DONNÉES MARCHÉ EN DIRECT/);
        return { action: 'BUY', confidence: 'medium', reason: 'Aligné', entry: {}, nextSteps: [], risk: 'medium' };
      },
      cloudReady: () => false,
      storageStatus: () => ({ mode: 'local' }),
      Market: { async getCandles() { return { provider: 'deriv', source: 'live', candles: series }; } },
      appendHistory: async () => {},
      newId: (prefix) => prefix + '123'
    });

    let code = 200;
    let body = null;
    await routes['/api/analyze'](
      {
        files: { charts: [{ path: tmpFile, mimetype: 'image/png' }] },
        body: { pair: 'XAUUSD', timeframes: 'AUTO', autoDetect: 'true' }
      },
      { status(c) { code = c; return this; }, json(d) { body = d; return this; } }
    );
    unsub();

    assert.equal(code, 200);
    assert.equal(body.success, true);
    assert.equal(body.analysis.autoDetected, true);
    assert.deepEqual(body.analysis.timeframes, ['M15']);
    assert.equal(body.analysis.comparison.alignment, 'ALIGNED');
    assert.equal(emitted.length, 1);
    assert.equal(emitted[0].payload.action, 'BUY');
  });
});
