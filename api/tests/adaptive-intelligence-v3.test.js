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
    assert.equal(compiled.executable, false);
    assert.equal(compiled.researchExecutable, true);
    assert.equal(compiled.exactContract.verified, false);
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

    assert.equal(second.researchExecutable, true);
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

  it('recognizes three incomplete imports as research without qualifying their exact rules', () => {
    const compiler = new AdaptiveCompiler({ memory: new AdaptiveMemory({ storePath }) });

    const smc = compiler.compile({
      id: 'smc-sweep-ob-fvg',
      title: 'SMC Liquidity Sweep + OB + FVG Retest',
      content: 'Contexte H4, Liquidity Sweep puis OB et FVG Retest sur M15.'
    }, { provider: 'deriv' });
    assert.equal(smc.executable, false);
    assert.equal(smc.researchExecutable, true);

    const sr = compiler.compile({
      id: 'sr-retest-h4-m15',
      title: 'S/R Retest',
      content: 'Zone H4 et Retest sur M15.'
    }, { provider: 'deriv' });
    assert.equal(sr.executable, false);
    assert.equal(sr.researchExecutable, true);

    const sd = compiler.compile({
      id: 'sd-h1-m5',
      title: 'Supply / Demand',
      content: 'Zone Supply Demand H1 et confirmation Retest sur M5.'
    }, { provider: 'deriv' });
    assert.equal(sd.executable, false);
    assert.equal(sd.researchExecutable, true);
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
    // This formerly positive fixture incorrectly copied M15 bars into H4.
    // The last purported H4 candles have not closed at the evaluation time.
    assert.equal(okRes.confirmed, false);
    assert.equal(okRes.status, 'AWAITING_OB');
    assert.equal(okRes.noRealOrders, true);

    // A separately declared single-timeframe research fixture remains positive.
    const single=compiler.compile({id:'eval-sweep-ob-retest-m15',
      title:'Liquidity Sweep + OB + Retest',content:'Sweep, OB et Retest sur M15.'},{provider:'deriv'});
    const singleRes=compiler.evaluate(single.plan,{seriesByTf:{'15m':candles},symbol:'R_75',provider:'deriv',nowMs});
    assert.equal(singleRes.confirmed,true);
    assert.equal(singleRes.noRealOrders,true);
    assert.equal(singleRes.researchOnly,true);
    assert.equal(singleRes.qualificationEligible,false);
    assert.ok(singleRes.entry > singleRes.invalidation);
    assert.ok(singleRes.tp1 > singleRes.entry);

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
    assert.equal(compileResp.executable, false);
    assert.equal(compileResp.researchExecutable, true);

    let memResp = null;
    await routes.get['/api/adaptive/memory'](
      {},
      { status() { return this; }, json(d) { memResp = d; return this; } }
    );
    assert.equal(memResp.success, true);
    assert.equal(memResp.summary.version, 3);
    assert.ok(memResp.operators.length >= 8);
  });

  it('does not let a known keyword cover an unknown mandatory clause or omit required-only operators', () => {
    const compiler = new AdaptiveCompiler({ memory: new AdaptiveMemory({ storePath: null }) });
    const both = compiler.compile({ title: 'H4 Order Block sur M15', requiredConditions: ['OB + filtro Z inconnu'] });
    assert.equal(both.researchExecutable, false);
    assert.ok(both.resolution.unresolved.some(x => x.operatorId === 'OB + filtro Z inconnu'));
    const requiredOnly = compiler.compile({ title: 'H4 vers M15 : confirmation', requiredConcepts: ['OB'] });
    assert.equal(requiredOnly.researchExecutable, true);
    assert.ok(requiredOnly.plan.stages.some(x => x.operatorId === 'OB'));
    assert.equal(requiredOnly.exactContract.verified, false);

    const blocked = compiler.compile({ title: 'H4 Order Block sur M15',
      structured: { conditionsNonImplementees: ['Ignorer le setup pendant Z'] },
      sourceAnalysis: { incertitudes: ['Valeur de Z inconnue'] } });
    assert.equal(blocked.researchExecutable, false);
    const evaluation = compiler.evaluate(blocked.plan);
    assert.match(evaluation.reason, /pendant Z/);
    assert.match(evaluation.reason, /Valeur de Z/);
  });

  it('does not substitute missing roles in a declared MTF profile or crash without any timeframe', () => {
    const compiler = new AdaptiveCompiler({ memory: new AdaptiveMemory({ storePath: null }) });
    const plan = compiler.compile({ title: 'OB et Retest',
      timeframeProfile: { required: ['4h', '15m'], roles: { context: '4h', trigger: '15m' } } });
    assert.equal(plan.researchExecutable, false);
    assert.ok(plan.plan.contractErrors.some(x => x.includes('OB (zones)')));
    const unspecified = compiler.compile({ title: 'Order Block' });
    assert.equal(unspecified.plan.timeframeProfile, null);
    assert.equal(unspecified.researchExecutable, false);
  });

  it('rejects an executable plan supplied by the API client', () => {
    const post = {};
    registerAdaptiveIntelligenceRoutes({ get() {}, post(p, handler) { post[p] = handler; } },
      { compiler: new AdaptiveCompiler({ memory: new AdaptiveMemory({ storePath: null }) }) });
    let status, response;
    post['/api/adaptive/evaluate']({ body: { plan: { executable: true, researchExecutable: true } } }, {
      status(code) { status = code; return this; },
      json(value) { response = value; return this; }
    });
    assert.equal(status, 400);
    assert.equal(response.success, false);
  });

  it('P0 audit regressions: distinct S/R vs S/D vs OB, blocks unknown concepts, forbids TF substitution, requires CRT sweep, custom targets', () => {
    const compiler = new AdaptiveCompiler({ memory: new AdaptiveMemory({ storePath }) });

    // P0.1: S/R, Supply/Demand, and OB resolve to distinct operators
    const sr = compiler.compile({ title: 'S/R Retest', content: 'H4 Support / Résistance, M15 Retest' });
    const sd = compiler.compile({ title: 'Supply / Demand', content: 'H1 Supply / Demand, M5 Retest' });
    const ob = compiler.compile({ title: 'Order Block', content: 'H4 Order Block, M15 Retest' });
    assert.ok(sr.plan.stages.some((s) => s.operatorId === 'SR_LEVEL'));
    assert.ok(sd.plan.stages.some((s) => s.operatorId === 'SUPPLY_DEMAND'));
    assert.ok(ob.plan.stages.some((s) => s.operatorId === 'OB'));

    // P0.2: Unknown concept blocks executable=true
    const unknown = compiler.compile({
      title: 'Partial Strategy',
      content: 'H4 Order Block, M15 Retest',
      requiredConcepts: ['QUANTUM_WAVE_UNKNOWN']
    });
    assert.equal(unknown.executable, false);
    assert.equal(unknown.researchExecutable, false);
    assert.ok(unknown.resolution.unresolved.some((u) => u.operatorId === 'QUANTUM_WAVE_UNKNOWN'));

    // P0.5: Missing required TF data fails closed with MISSING_TIMEFRAME_DATA (no silent substitution)
    const mtfPlan = compiler.compile({
      title: 'MTF Strict',
      content: 'H4 Order Block, M15 Retest',
      targets: [2, 4]
    }).plan;
    const candles = makeBullishSequence();
    const missingTfRes = compiler.evaluate(mtfPlan, {
      seriesByTf: { '15m': candles }, // 4h missing!
      nowMs: candles[candles.length - 1].t + 900_000
    });
    assert.equal(missingTfRes.confirmed, false);
    assert.equal(missingTfRes.status, 'MISSING_TIMEFRAME_DATA');
    assert.equal(missingTfRes.missingTimeframe, '4h');

    // P0.7: Custom targets [2, 4] are respected instead of hardcoded [1.5, 2.5]
    assert.deepEqual(mtfPlan.targets, [2, 4]);
  });
});
