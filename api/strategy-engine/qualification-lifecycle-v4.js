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

class QualificationLifecycleEngineV4 {
  constructor({ storePath = DEFAULT_STORE_PATH, compiler = null, eventBus = null } = {}) {
    this.storePath = storePath;
    this.compiler = compiler || new AdaptiveCompiler();
    this.eventBus = eventBus;
    this.records = {};
    this.queueCursor = 0;
    this.load();
  }

  load() {
    try {
      if (this.storePath && fs.existsSync(this.storePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.storePath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          this.records = parsed.records || {};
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

  _emit(event, payload) {
    if (this.eventBus && typeof this.eventBus.emit === 'function') {
      this.eventBus.emit(event, payload);
    }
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
    const rec = this.records[key];
    if (!rec) return null;
    rec.manualDisabled = !enabled;
    rec.monitoringState = enabled && rec.compilationState === 'COMPILED' ? 'MONITORING_ACTIVE' : 'SUSPENDED';
    if (!enabled) rec.state = 'SUSPENDED';
    else if (rec.operationalQualified) rec.state = rec.publicationAuthorized ? 'PUBLICATION_READY' : 'MONITORING_ACTIVE';
    this.save();
    return rec;
  }

  /**
   * Full V4 pipeline: IMPORTED -> COMPILING -> COMPILED -> SYNCING_DATA -> BACKTESTING
   * -> WALK_FORWARD -> ROBUSTNESS_TESTING -> QUALIFIED -> MONITORING_ACTIVE -> PUBLICATION_READY (or REJECTED).
   */
  runPipeline({
    strategy,
    symbol,
    provider = 'deriv',
    assetClass = 'synthetique',
    style = 'intraday',
    candlesCount = 2400,
    oosMetrics = null,
    robustness = null,
    publicationAuthorized = false,
    manualDisabled = null
  }) {
    const styleCfg = STYLE_CONFIGS[String(style || 'intraday').toLowerCase()] || STYLE_CONFIGS.intraday;
    const compiled = this.compiler.compile(strategy, { provider });
    const ruleHash = compiled.plan?.planHash || crypto.createHash('sha256').update(JSON.stringify(strategy || {})).digest('hex').slice(0, 16);
    const version = String(strategy?.version || '1.0.0');
    const timeframeProfileHash = compiled.plan?.timeframeProfile?.profileHash || 'default';
    const key = bindingKey({
      strategyId: compiled.plan?.strategyId || strategy?.id || 'unknown',
      version,
      ruleHash,
      symbol,
      provider,
      timeframeProfileHash
    });

    const prev = this.records[key];
    const isManualDisabled = manualDisabled !== null ? Boolean(manualDisabled) : Boolean(prev?.manualDisabled);
    const ruleChanged = Boolean(prev && prev.ruleHash !== ruleHash);

    const rec = {
      key,
      strategyId: compiled.plan?.strategyId || strategy?.id,
      version,
      ruleHash,
      symbol,
      provider,
      assetClass,
      timeframeProfileHash,
      style: String(style || 'intraday').toLowerCase(),
      state: ruleChanged ? 'REQUALIFYING' : 'IMPORTED',
      compilationState: compiled.executable ? 'COMPILED' : 'REJECTED',
      qualificationProgress: 0,
      preliminaryQualified: false,
      operationalQualified: false,
      monitoringState: 'INACTIVE',
      publicationState: 'BLOCKED',
      publicationAuthorized: Boolean(publicationAuthorized),
      manualDisabled: isManualDisabled,
      noRealOrders: true,
      profitFactor: oosMetrics?.profitFactor ?? null,
      winRate: oosMetrics?.winRate ?? null,
      expectancy: oosMetrics?.expectancy ?? null,
      drawdown: oosMetrics?.drawdown ?? null,
      trades: oosMetrics?.trades ?? 0,
      oosResults: oosMetrics || null,
      robustness: robustness || null,
      lastEvaluatedAt: new Date().toISOString(),
      nextRequalificationAt: new Date(Date.now() + 6 * 3600_000).toISOString(),
      blockingReasons: []
    };

    if (!compiled.executable) {
      rec.state = 'REJECTED';
      rec.blockingReasons.push('Compilation adaptative échouée ou conditions inconnues');
      this.records[key] = rec;
      this.save();
      return rec;
    }

    // Auto-start research surveillance for compilable strategies unless manually disabled
    if (!isManualDisabled) {
      rec.monitoringState = 'MONITORING_ACTIVE';
    } else {
      rec.monitoringState = 'SUSPENDED';
    }

    if (candlesCount < styleCfg.minBars) {
      rec.state = 'SYNCING_DATA';
      rec.qualificationProgress = 30;
      rec.blockingReasons.push(`Historique insuffisant (${candlesCount} < ${styleCfg.minBars} bougies requises pour ${rec.style})`);
      this.records[key] = rec;
      this.save();
      return rec;
    }

    rec.qualificationProgress = 60;
    const trades = Number(oosMetrics?.trades || 0);
    const pf = Number(oosMetrics?.profitFactor || 0);
    const netR = Number(oosMetrics?.netR ?? oosMetrics?.expectancy ?? 0);
    const dd = Number(oosMetrics?.drawdown ?? 999);

    const prelimOk = trades >= styleCfg.minTrades && pf >= styleCfg.minPf && netR > 0 && dd <= styleCfg.maxDdR;
    rec.preliminaryQualified = prelimOk;

    if (!prelimOk) {
      rec.state = 'REJECTED';
      rec.qualificationProgress = 75;
      rec.blockingReasons.push(`Critères OOS non atteints (trades=${trades}/${styleCfg.minTrades}, PF=${pf}/${styleCfg.minPf}, DD=${dd}/${styleCfg.maxDdR}R)`);
      this.records[key] = rec;
      this.save();
      return rec;
    }

    rec.qualificationProgress = 85;
    const robustOk = Boolean(
      robustness &&
      robustness.monteCarloPassed === true &&
      robustness.stabilityPassed === true &&
      robustness.costStressPassed === true
    );
    rec.operationalQualified = prelimOk && robustOk;

    if (!rec.operationalQualified) {
      rec.state = 'QUALIFIED'; // Preliminary historical qualification only
      rec.blockingReasons.push('Robustesse complète (Monte-Carlo / Stabilité / Stress coûts) requise pour qualification opérationnelle');
      this.records[key] = rec;
      this.save();
      return rec;
    }

    rec.qualificationProgress = 100;
    if (isManualDisabled) {
      rec.state = 'SUSPENDED';
      rec.monitoringState = 'SUSPENDED';
      rec.blockingReasons.push('Surveillance désactivée manuellement par l’utilisateur');
    } else if (rec.publicationAuthorized) {
      rec.state = 'PUBLICATION_READY';
      rec.monitoringState = 'MONITORING_ACTIVE';
      rec.publicationState = 'READY';
    } else {
      rec.state = 'MONITORING_ACTIVE';
      rec.monitoringState = 'MONITORING_ACTIVE';
      rec.publicationState = 'AWAITING_AUTHORIZATION';
    }

    this.records[key] = rec;
    this.save();
    this._emit('STRATEGY_QUALIFIED_V4', rec);
    return rec;
  }

  getByKey(key) {
    return this.records[key] || null;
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
