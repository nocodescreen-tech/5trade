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

describe('Prototype V4 retiré : isolation du registre opérationnel', () => {
  it('never treats caller OOS metrics or publication flags as proof, even after restart', () => {
    const eng = new QualificationLifecycleEngineV4({ storePath });
    assert.equal(LIFECYCLE_STATES.length, 13);
    const rec = eng.runPipeline({
      strategy: { id: 'crt-ts-v4', version: '1.0.0', title: 'CRT + Turtle Soup + Retest', content: 'H4 CRT, M15 Turtle Soup, Retest' },
      symbol: 'R_75', provider: 'deriv', assetClass: 'synthetique', candlesCount: 2400,
      oosMetrics: { trades: 32, profitFactor: 1.65, winRate: 58, netR: 13.4, drawdown: 4.5 },
      robustness: { monteCarloPassed: true, stabilityPassed: true, costStressPassed: true },
      publicationAuthorized: true
    });
    assert.equal(rec.state, 'COMPILED');
    assert.equal(rec.researchOnly, true);
    assert.equal(rec.monitoringState, 'INACTIVE');
    assert.equal(rec.operationalQualified, false);
    assert.equal(rec.publicationState, 'BLOCKED');
    assert.equal(rec.publicationAuthorized, false);
    assert.equal(rec.oosResults, null);
    assert.equal(rec.noRealOrders, true);
    const reloaded = new QualificationLifecycleEngineV4({ storePath });
    assert.deepEqual(reloaded.getByKey(rec.key), rec);
    assert.equal(reloaded.setManualMonitoring(rec.key, true).monitoringState, 'INACTIVE');
    assert.equal(reloaded.setManualMonitoring(rec.key, false).monitoringState, 'SUSPENDED');
  });

  it('does not re-expose legacy claims as proofs, preserves the original file on read and rotates fairly', () => {
    const legacy = JSON.stringify({ records: { x: { key: 'x', state: 'PUBLICATION_READY', compilationState: 'COMPILED',
      monitoringState: 'MONITORING_ACTIVE', publicationState: 'READY', operationalQualified: true, publicationAuthorized: true } } });
    fs.writeFileSync(storePath, legacy);
    const eng = new QualificationLifecycleEngineV4({ storePath });
    assert.equal(eng.getByKey('x').state, 'COMPILED');
    assert.equal(eng.getByKey('x').operationalQualified, false);
    assert.equal(eng.getByKey('x').publicationAuthorized, false);
    assert.equal(fs.readFileSync(storePath, 'utf8'), legacy);
    const targets = ['A', 'B', 'C', 'D', 'E', 'F'];
    assert.deepEqual(eng.nextFairBatch(targets, 4), ['A', 'B', 'C', 'D']);
    assert.deepEqual(eng.nextFairBatch(targets, 4), ['E', 'F', 'A', 'B']);
  });
});
