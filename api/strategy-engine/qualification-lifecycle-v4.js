'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { AdaptiveCompiler } = require('../engine/adaptive-compiler');

const LIFECYCLE_STATES = Object.freeze([
  'IMPORTED',
  'COMPILING',
  'COMPILED',
  'SYNCING_DATA',
  'BACKTESTING',
  'WALK_FORWARD',
  'ROBUSTNESS_TESTING',
  'QUALIFIED',
  'MONITORING_ACTIVE',
  'PUBLICATION_READY',
  'SUSPENDED',
  'REQUALIFYING',
  'REJECTED'
]);

const STYLE_CONFIGS = Object.freeze({
  scalping: { minBars: 1200, defaultBars: 3000, oosRatio: 0.4, minTrades: 25, minPf: 1.2, maxDdR: 12 },
  intraday: { minBars: 1000, defaultBars: 2400, oosRatio: 0.4, minTrades: 20, minPf: 1.2, maxDdR: 12 },
  swing: { minBars: 500, defaultBars: 1200, oosRatio: 0.4, minTrades: 15, minPf: 1.2, maxDdR: 12 },
  crt: { minBars: 1000, defaultBars: 2400, oosRatio: 0.4, minTrades: 20, minPf: 1.2, maxDdR: 12 },
  smc: { minBars: 1000, defaultBars: 2400, oosRatio: 0.4, minTrades: 20, minPf: 1.2, maxDdR: 12 },
  ema: { minBars: 1000, defaultBars: 2400, oosRatio: 0.4, minTrades: 20, minPf: 1.2, maxDdR: 12 }
});

const DEFAULT_STORE_PATH = path.join(__dirname, '..', '..', 'data', 'qualification-lifecycle-v4.json');

function bindingKey({ strategyId, version = '1.0.0', ruleHash, symbol, provider, timeframeProfileHash }) {
  return [strategyId, version, ruleHash, symbol, provider, timeframeProfileHash].map((x) => String(x || '')).join('::');
}

// This retired prototype accepted caller-supplied metrics and flags. Neither
// those values nor any already persisted record can be an operational proof.
const asResearch = rec => ({
  ...rec,
  state: rec.manualDisabled ? 'SUSPENDED' : rec.compilationState === 'REJECTED' ? 'REJECTED' : 'COMPILED',
  preliminaryQualified: false,
  operationalQualified: false,
  monitoringState: rec.manualDisabled ? 'SUSPENDED' : 'INACTIVE',
  publicationState: 'BLOCKED',
  publicationAuthorized: false,
  qualificationProgress: 0,
  profitFactor: null,
  winRate: null,
  expectancy: null,
  drawdown: null,
  trades: 0,
  oosResults: null,
  robustness: null,
  nextRequalificationAt: null,
  noRealOrders: true,
  researchOnly: true,
  blockingReasons: ['Prototype de recherche retiré : utiliser la qualification serveur avec preuve vérifiée.']
});

class QualificationLifecycleEngineV4 {
  constructor({ storePath = DEFAULT_STORE_PATH, compiler = null } = {}) {
    this.storePath = storePath;
    this.compiler = compiler || new AdaptiveCompiler();
    this.records = {};
    this.queueCursor = 0;
    this.load();
  }

  load() {
    try {
      if (this.storePath && fs.existsSync(this.storePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.storePath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          this.records = Object.fromEntries(Object.entries(parsed.records || {})
            .filter(([,rec])=>rec && typeof rec === 'object').map(([key,rec])=>[key,asResearch(rec)]));
          this.queueCursor = Number(parsed.queueCursor || 0);
        }
      }
    } catch {
      this.records = {};
    }
    return this.records;
  }

  save() {
    if (!this.storePath) return false;
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    const tmp = `${this.storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ records: this.records, queueCursor: this.queueCursor }, null, 2), 'utf8');
    fs.renameSync(tmp, this.storePath);
    return true;
  }

  /**
   * Fair round-robin batch selector (prevents 4-target starvation).
   */
  nextFairBatch(targets = [], batchSize = 4) {
    if (!Array.isArray(targets) || !targets.length) return [];
    const n = targets.length;
    const size = Math.min(batchSize, n);
    const out = [];
    for (let i = 0; i < size; i++) {
      out.push(targets[(this.queueCursor + i) % n]);
    }
    this.queueCursor = (this.queueCursor + size) % n;
    this.save();
    return out;
  }

  setManualMonitoring(key, enabled) {
    if (!Object.hasOwn(this.records, key)) return null;
    const rec = asResearch({ ...this.records[key], manualDisabled: !enabled });
    this.records[key] = rec;
    this.save();
    return rec;
  }

  // Retained for inspection of old records and queue rotation only; never
  // evaluates certification, monitoring or publication from caller claims.
  runPipeline({ strategy, symbol, provider = 'deriv', assetClass = 'synthetique', style = 'intraday', manualDisabled = null }) {
    const compiled = this.compiler.compile(strategy, { provider });
    const ruleHash = compiled.plan?.planHash || crypto.createHash('sha256').update(JSON.stringify(strategy || {})).digest('hex').slice(0, 16);
    const version = String(strategy?.version || '1.0.0');
    const timeframeProfileHash = compiled.plan?.timeframeProfile?.profileHash || 'default';
    const strategyId = compiled.plan?.strategyId || strategy?.id || 'unknown';
    const key = bindingKey({ strategyId, version, ruleHash, symbol, provider, timeframeProfileHash });
    const previousDisabled = Object.hasOwn(this.records, key) && Boolean(this.records[key].manualDisabled);

    const rec = asResearch({ key, strategyId, version, ruleHash, symbol, provider, assetClass, timeframeProfileHash,
      style: String(style || 'intraday').toLowerCase(),
      manualDisabled: manualDisabled === null ? previousDisabled : Boolean(manualDisabled),
      compilationState: compiled.researchExecutable ? 'COMPILED' : 'REJECTED',
      lastEvaluatedAt: new Date().toISOString() });
    if (!compiled.researchExecutable) rec.blockingReasons.push('Recherche non compilable ou conditions source non couvertes.');
    this.records[key] = rec;
    this.save();
    return rec;
  }

  getByKey(key) {
    return Object.hasOwn(this.records,key) ? this.records[key] : null;
  }

  list() {
    return Object.values(this.records);
  }
}

module.exports = {
  LIFECYCLE_STATES,
  STYLE_CONFIGS,
  bindingKey,
  QualificationLifecycleEngineV4
};
