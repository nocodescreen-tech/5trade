'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');

const { AdaptiveMemory, MEMORY_NAMESPACES } = require('../engine/adaptive-memory');
const { OperatorRegistry } = require('../engine/operator-registry');
const { AdaptiveCompiler } = require('../engine/adaptive-compiler');
const { registerAdaptiveIntelligenceRoutes } = require('../routes/adaptive-intelligence');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), '5trade-v3-'));
const storePath = path.join(tmpDir, 'adaptive-memory-v3.json');

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function makeBullishSequence() {
  const baseT = 1_700_000_000_000;
  const step = 900_000;
  const candles = [];
  for (let i = 0; i < 14; i++) {
    const p = 104 - (i === 6 ? 4 : i * 0.2);
    candles.push({ t: baseT + i * step, o: p, h: p + 0.7, l: p - 0.5, c: p + 0.1, closed: true });
  }
  // Sweep below prior low (idx 6 low = 99.5) and reclaim
  candles.push({ t: baseT + 14 * step, o: 100.8, h: 101.1, l: 98.9, c: 100.4, closed: true });
  // Bearish OB origin
  candles.push({ t: baseT + 15 * step, o: 100.5, h: 100.7, l: 99.6, c: 99.8, closed: true });
  // Bullish displacement + FVG
  candles.push({ t: baseT + 16 * step, o: 99.9, h: 103.6, l: 99.8, c: 103.3, closed: true });
  candles.push({ t: baseT + 17 * step, o: 103.3, h: 104.2, l: 101.8, c: 104.0, closed: true });
  // Retest & rejection
  candles.push({ t: baseT + 18 * step, o: 101.9, h: 102.8, l: 100.2, c: 102.5, closed: true });
  return candles;
}

describe('5Trade Autonomous Adaptive Intelligence V3', () => {
  it('auto-compiles unseen strategy "CRT + Turtle Soup + IFVG + Fibonacci OTE + Retest" without manual coding', () => {
    const memory = new AdaptiveMemory({ storePath });
    const registry = new OperatorRegistry({ memory });
    const compiler = new AdaptiveCompiler({ memory, registry });

    const compiled = compiler.compile({
      id: 'unseen-crt-ts-ifvg-ote',
      title: 'CRT + Turtle Soup + IFVG + Fibonacci OTE + Retest',
      content: "Analyse CRT sur H4, Turtle Soup puis IFVG et Fibonacci OTE avec Retest sur M15. Je n'utilise pas M5.",
      invalidation: 'Sous le plus bas du Turtle Soup'
    }, { provider: 'deriv' });

    assert.equal(compiled.compiled, true);
    assert.equal(compiled.executable, true);
    assert.equal(compiled.plan.originalMutated, false);
    assert.equal(compiled.plan.noRealOrders, true);
    assert.deepEqual(compiled.plan.timeframeProfile.activeTimeframes, ['4h', '15m']);
    assert.ok(!compiled.plan.timeframeProfile.activeTimeframes.includes('5m'));
    const ops = compiled.plan.stages.map((s) => s.operatorId);
    assert.ok(ops.includes('CRT_RANGE'));
    assert.ok(ops.includes('TURTLE_SOUP'));
    assert.ok(ops.includes('IFVG'));
    assert.ok(ops.includes('FIB_OTE'));
    assert.ok(ops.includes('RETEST'));
  });

  it('builds new declarative operators, reuses IFVG from OperatorMemory, and persists across restart', () => {
    const memory1 = new AdaptiveMemory({ storePath });
    const compiler1 = new AdaptiveCompiler({ memory: memory1 });

    // Second unseen strategy using Wyckoff Spring (auto-built) + IFVG (reused from previous test) + BOS
    const second = compiler1.compile({
      id: 'unseen-wyckoff-ifvg',
      title: 'Wyckoff Spring + IFVG + BOS',
      content: 'Contexte H1, Wyckoff Spring puis IFVG et BOS sur M5.'
    }, { provider: 'deriv' });

    assert.equal(second.executable, true);
    assert.ok(second.resolution.reused.includes('IFVG'));
    assert.ok(second.resolution.newlyBuilt.includes('WYCKOFF_SPRING'));

    // Simulate process restart with a fresh AdaptiveMemory + OperatorRegistry + AdaptiveCompiler
    const memory2 = new AdaptiveMemory({ storePath });
    const registry2 = new OperatorRegistry({ memory: memory2 });
    const summary = memory2.summary();
    assert.equal(MEMORY_NAMESPACES.length, 10);
    assert.ok(summary.counts.operator >= 5);
    assert.ok(summary.counts.strategy >= 2);
    assert.equal(registry2.has('WYCKOFF_SPRING'), true);
    assert.ok(memory2.get('operator', 'IFVG').reusedCount >= 1);
  });

  it('compiles the 3 previously blocked strategies into executable plans across MTF profiles', () => {
    const compiler = new AdaptiveCompiler({ memory: new AdaptiveMemory({ storePath }) });

    const smc = compiler.compile({
      id: 'smc-sweep-ob-fvg',
      title: 'SMC Liquidity Sweep + OB + FVG Retest',
      content: 'Contexte H4, Liquidity Sweep puis OB et FVG Retest sur M15.'
    }, { provider: 'deriv' });
    assert.equal(smc.executable, true);

    const sr = compiler.compile({
      id: 'sr-retest-h4-m15',
      title: 'S/R Retest',
      content: 'Zone H4 et Retest sur M15.'
    }, { provider: 'deriv' });
    assert.equal(sr.executable, true);

    const sd = compiler.compile({
      id: 'sd-h1-m5',
      title: 'Supply / Demand',
      content: 'Zone Supply Demand H1 et confirmation Retest sur M5.'
    }, { provider: 'deriv' });
    assert.equal(sd.executable, true);
  });

  it('evaluates chronologically without fabricating signals on flat/insufficient data', () => {
    const compiler = new AdaptiveCompiler({ memory: new AdaptiveMemory({ storePath }) });
    const compiled = compiler.compile({
      id: 'eval-sweep-ob-retest',
      title: 'Liquidity Sweep + OB + Retest',
      content: 'Contexte H4, Sweep, OB et Retest sur M15.'
    }, { provider: 'deriv' });

    const candles = makeBullishSequence();
    const nowMs = candles[candles.length - 1].t + 900_000;
    const okRes = compiler.evaluate(compiled.plan, {
      seriesByTf: { '4h': candles, '15m': candles },
      symbol: 'R_75',
      provider: 'deriv',
      nowMs
    });
    assert.equal(okRes.evaluated, true);
    assert.equal(okRes.confirmed, true);
    assert.equal(okRes.noRealOrders, true);
    assert.ok(okRes.entry > okRes.invalidation);
    assert.ok(okRes.tp1 > okRes.entry);

    const emptyRes = compiler.evaluate(compiled.plan, { seriesByTf: { '15m': [] }, nowMs });
    assert.equal(emptyRes.confirmed, false);
    assert.equal(emptyRes.status, 'INSUFFICIENT_DATA');
  });

  it('exposes /api/adaptive/compile, /api/adaptive/evaluate and /api/adaptive/memory routes', async () => {
    const routes = { get: {}, post: {} };
    registerAdaptiveIntelligenceRoutes({
      get(p, ...h) { routes.get[p] = h[h.length - 1]; },
      post(p, ...h) { routes.post[p] = h[h.length - 1]; }
    }, { compiler: new AdaptiveCompiler({ memory: new AdaptiveMemory({ storePath }) }) });

    let compileResp = null;
    await routes.post['/api/adaptive/compile'](
      { body: { title: 'CRT + Turtle Soup + IFVG + Retest', content: 'H4 CRT, M15 Turtle Soup, IFVG, Retest' } },
      { status() { return this; }, json(d) { compileResp = d; return this; } }
    );
    assert.equal(compileResp.success, true);
    assert.equal(compileResp.executable, true);

    let memResp = null;
    await routes.get['/api/adaptive/memory'](
      {},
      { status() { return this; }, json(d) { memResp = d; return this; } }
    );
    assert.equal(memResp.success, true);
    assert.equal(memResp.summary.version, 3);
    assert.ok(memResp.operators.length >= 8);
  });
});
