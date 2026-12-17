'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');

const { LIFECYCLE_STATES, QualificationLifecycleEngineV4 } = require('../strategy-engine/qualification-lifecycle-v4');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), '5trade-v4-'));
const storePath = path.join(tmpDir, 'qualification-lifecycle-v4.json');

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('5Trade Autonomous Strategy Qualification & Activation Engine V4', () => {
  it('promotes a qualified & robust synthetic strategy to MONITORING_ACTIVE / PUBLICATION_READY and persists across restart', () => {
    const eng1 = new QualificationLifecycleEngineV4({ storePath });
    assert.equal(LIFECYCLE_STATES.length, 13);

    const strategy = { id: 'crt-ts-v4', version: '1.0.0', title: 'CRT + Turtle Soup + Retest', content: 'H4 CRT, M15 Turtle Soup, Retest' };
    const rec = eng1.runPipeline({
      strategy,
      symbol: 'R_75',
      provider: 'deriv',
      assetClass: 'synthetique',
      style: 'crt',
      candlesCount: 2400,
      oosMetrics: { trades: 32, profitFactor: 1.65, winRate: 58, expectancy: 0.42, netR: 13.4, drawdown: 4.5 },
      robustness: { monteCarloPassed: true, stabilityPassed: true, costStressPassed: true },
      publicationAuthorized: true
    });

    assert.equal(rec.state, 'PUBLICATION_READY');
    assert.equal(rec.monitoringState, 'MONITORING_ACTIVE');
    assert.equal(rec.publicationState, 'READY');
    assert.equal(rec.noRealOrders, true);

    // Restart persistence
    const eng2 = new QualificationLifecycleEngineV4({ storePath });
    const reloaded = eng2.getByKey(rec.key);
    assert.ok(reloaded);
    assert.equal(reloaded.state, 'PUBLICATION_READY');
    assert.equal(reloaded.monitoringState, 'MONITORING_ACTIVE');
  });

  it('rejects unprofitable strategies, blocks insufficient data, respects manual disable, and uses fair round-robin queue', () => {
    const eng = new QualificationLifecycleEngineV4({ storePath });
    const strategy = { id: 'unprofitable-v4', version: '1.0.0', title: 'S/R Retest', content: 'H4 Support / Résistance, M15 Retest' };

    const bad = eng.runPipeline({
      strategy,
      symbol: 'EURUSD',
      provider: 'deriv',
      assetClass: 'forex',
      candlesCount: 2400,
      oosMetrics: { trades: 25, profitFactor: 0.85, netR: -3.2, drawdown: 8 }
    });
    assert.equal(bad.state, 'REJECTED');
    assert.equal(bad.operationalQualified, false);

    const lowData = eng.runPipeline({
      strategy,
      symbol: 'GBPUSD',
      provider: 'deriv',
      assetClass: 'forex',
      candlesCount: 300
    });
    assert.equal(lowData.state, 'SYNCING_DATA');
    assert.ok(lowData.blockingReasons.some((r) => /Historique insuffisant/.test(r)));

    const manualOff = eng.runPipeline({
      strategy: { id: 'manual-off', version: '1.0.0', title: 'Supply / Demand', content: 'H1 Supply / Demand, M5 Retest' },
      symbol: 'R_100',
      provider: 'deriv',
      candlesCount: 2400,
      oosMetrics: { trades: 25, profitFactor: 1.5, netR: 6.0, drawdown: 4.0 },
      robustness: { monteCarloPassed: true, stabilityPassed: true, costStressPassed: true },
      manualDisabled: true
    });
    assert.equal(manualOff.state, 'SUSPENDED');
    assert.equal(manualOff.monitoringState, 'SUSPENDED');

    // Fair round-robin queue prevents 4-target starvation
    const targets = ['A', 'B', 'C', 'D', 'E', 'F'];
    const b1 = eng.nextFairBatch(targets, 4);
    const b2 = eng.nextFairBatch(targets, 4);
    assert.deepEqual(b1, ['A', 'B', 'C', 'D']);
    assert.deepEqual(b2, ['E', 'F', 'A', 'B']);
  });
});
