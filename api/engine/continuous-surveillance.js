'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { analyzeCandles, analyzeMarketStructure, analyzeLiquidityAndSmc } = require('./market-structure-intelligence');

const TF_MS = Object.freeze({
  '1m': 60_000, '5m': 300_000, '15m': 900_000, '30m': 1_800_000,
  '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000, '1w': 604_800_000
});

const DEFAULT_STORE_PATH = path.join(__dirname, '..', '..', 'data', 'continuous-surveillance.json');

function computeVolumeProfile(candles = [], bins = 20) {
  const valid = (candles || []).filter((c) => c && Number.isFinite(c.h) && Number.isFinite(c.l) && Number.isFinite(c.c));
  const hasRealVolume = valid.some((c) => Number.isFinite(c.v || c.volume) && (c.v || c.volume) > 0);
  if (!valid.length || !hasRealVolume) {
    return { available: false, reason: 'Volume réel indisponible sur ce flux', poc: null, vah: null, val: null, hvn: [], lvn: [], developingPoc: null, nakedPoc: null };
  }
  const minP = Math.min(...valid.map((c) => c.l));
  const maxP = Math.max(...valid.map((c) => c.h));
  const span = Math.max(maxP - minP, 1e-9);
  const step = span / bins;
  const buckets = Array.from({ length: bins }, (_, i) => ({
    price: Number((minP + (i + 0.5) * step).toFixed(5)),
    low: minP + i * step,
    high: minP + (i + 1) * step,
    vol: 0
  }));
  for (const c of valid) {
    const v = Number(c.v || c.volume || 0);
    const idx = Math.min(bins - 1, Math.max(0, Math.floor((c.c - minP) / step)));
    buckets[idx].vol += v;
  }
  const totalVol = buckets.reduce((s, b) => s + b.vol, 0);
  if (!(totalVol > 0)) return { available: false, reason: 'Volume nul', poc: null, vah: null, val: null, hvn: [], lvn: [] };

  let pocIdx = 0;
  for (let i = 1; i < buckets.length; i++) {
    if (buckets[i].vol > buckets[pocIdx].vol) pocIdx = i;
  }
  const poc = buckets[pocIdx].price;
  let acc = buckets[pocIdx].vol;
  let lo = pocIdx;
  let hi = pocIdx;
  while (acc < totalVol * 0.7 && (lo > 0 || hi < bins - 1)) {
    const leftVol = lo > 0 ? buckets[lo - 1].vol : -1;
    const rightVol = hi < bins - 1 ? buckets[hi + 1].vol : -1;
    if (rightVol >= leftVol && hi < bins - 1) { hi++; acc += buckets[hi].vol; }
    else if (lo > 0) { lo--; acc += buckets[lo].vol; }
    else break;
  }
  const avgVol = totalVol / bins;
  const hvn = buckets.filter((b) => b.vol >= avgVol * 1.4).map((b) => b.price);
  const lvn = buckets.filter((b) => b.vol > 0 && b.vol <= avgVol * 0.5).map((b) => b.price);
  const lastPrice = valid[valid.length - 1].c;
  const nakedPoc = valid.slice(0, -1).every((c) => c.l > poc || c.h < poc) ? poc : null;

  return {
    available: true,
    poc,
    vah: Number(buckets[hi].high.toFixed(5)),
    val: Number(buckets[lo].low.toFixed(5)),
    hvn,
    lvn,
    developingPoc: poc,
    nakedPoc,
    lastPrice
  };
}

function computeTpoProfile(candles = [], bins = 16) {
  const valid = (candles || []).filter((c) => c && Number.isFinite(c.h) && Number.isFinite(c.l));
  if (valid.length < 4) return { available: false, poc: null, vah: null, val: null };
  const minP = Math.min(...valid.map((c) => c.l));
  const maxP = Math.max(...valid.map((c) => c.h));
  const step = Math.max((maxP - minP) / bins, 1e-9);
  const counts = Array.from({ length: bins }, (_, i) => ({
    price: Number((minP + (i + 0.5) * step).toFixed(5)),
    count: 0
  }));
  for (const c of valid) {
    const i0 = Math.max(0, Math.floor((c.l - minP) / step));
    const i1 = Math.min(bins - 1, Math.floor((c.h - minP) / step));
    for (let i = i0; i <= i1; i++) counts[i].count++;
  }
  let pocIdx = 0;
  for (let i = 1; i < counts.length; i++) {
    if (counts[i].count > counts[pocIdx].count) pocIdx = i;
  }
  return {
    available: true,
    poc: counts[pocIdx].price,
    vah: Number((minP + Math.min(bins, pocIdx + 3) * step).toFixed(5)),
    val: Number((minP + Math.max(0, pocIdx - 2) * step).toFixed(5))
  };
}

class ContinuousSurveillanceEngine {
  constructor({ storePath = DEFAULT_STORE_PATH, eventBus = null } = {}) {
    this.storePath = storePath;
    this.eventBus = eventBus;
    this.state = {
      running: false,
      connectionState: 'READY',
      monitoredInstruments: [],
      monitoredTimeframes: ['15m', '1h', '4h'],
      ticks: {},
      closures: {},
      dedupKeys: [],
      formingSetups: [],
      priorityZones: [],
      confirmations: [],
      invalidations: [],
      errors: []
    };
    this.load();
  }

  load() {
    try {
      if (this.storePath && fs.existsSync(this.storePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.storePath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          this.state = { ...this.state, ...parsed };
        }
      }
    } catch {
      // Keep clean state
    }
    return this.state;
  }

  save() {
    if (!this.storePath) return false;
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    const tmp = `${this.storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmp, this.storePath);
    return true;
  }

  registerInstruments(instruments = [], timeframes = ['15m', '1h', '4h']) {
    this.state.monitoredInstruments = (instruments || []).filter((i) => i && i.actif !== false);
    this.state.monitoredTimeframes = [...new Set(timeframes)];
    this.state.running = true;
    this.save();
    return this.state.monitoredInstruments.length;
  }

  markConnectionState(status, reason = null) {
    this.state.connectionState = status;
    if (reason) {
      this.state.errors = [{ at: new Date().toISOString(), status, reason }, ...this.state.errors].slice(0, 20);
    }
    this.save();
  }

  onTick({ symbol, provider = 'deriv', price, volume = null, ts = Date.now() }) {
    if (!symbol || !Number.isFinite(price)) return null;
    const key = `${provider}:${symbol}`;
    const prev = this.state.ticks[key] || { tickCount: 0 };
    const next = {
      symbol,
      provider,
      price,
      volume: Number.isFinite(volume) && volume > 0 ? volume : null,
      lastTickAt: new Date(ts).toISOString(),
      ts,
      tickCount: prev.tickCount + 1
    };
    this.state.ticks[key] = next;
    if (this.eventBus && typeof this.eventBus.emit === 'function') {
      this.eventBus.emit('surveillance:tick', next);
    }
    return next;
  }

  onCandleClose({ symbol, provider = 'deriv', tf = '15m', candle, closedCandles = [] }) {
    if (!symbol || !candle || candle.closed !== true || !Number.isFinite(candle.t)) {
      return { processed: false, reason: 'Bougie non clôturée ou invalide' };
    }
    const dedupKey = `${provider}:${symbol}:${tf}:${candle.t}`;
    if (this.state.dedupKeys.includes(dedupKey)) {
      return { processed: false, deduplicated: true, dedupKey };
    }

    const stepMs = TF_MS[tf] || 900_000;
    const series = closedCandles.length ? closedCandles : [candle];
    const candleAnalysis = analyzeCandles(series, tf, candle.t + stepMs);
    const closed = candleAnalysis.closedCandles;
    const structure = analyzeMarketStructure(closed);
    const liquidity = analyzeLiquidityAndSmc(closed, structure, candleAnalysis.atr14);
    const volumeProfile = computeVolumeProfile(closed);
    const tpoProfile = computeTpoProfile(closed);

    const key = `${provider}:${symbol}:${tf}`;
    const closureInfo = {
      symbol,
      provider,
      tf,
      lastClosedAt: new Date(candle.t).toISOString(),
      nextCloseAt: new Date(candle.t + stepMs).toISOString(),
      dominantTrend: structure.dominantTrend,
      bosCount: structure.bosCount,
      chochCount: structure.chochCount,
      mssDetected: structure.mssDetected,
      objectsCount: liquidity.objects.length,
      volumeProfile,
      tpoProfile
    };

    this.state.closures[key] = closureInfo;
    this.state.dedupKeys = [...this.state.dedupKeys.slice(-499), dedupKey];
    if (liquidity.objects.length) {
      this.state.priorityZones = [
        ...liquidity.objects.slice(-4).map((o) => ({ ...o, symbol, provider, tf })),
        ...this.state.priorityZones
      ].slice(0, 20);
    }
    if (structure.mssDetected || structure.bosCount > 0) {
      this.state.confirmations = [
        { symbol, provider, tf, at: closureInfo.lastClosedAt, type: structure.mssDetected ? 'MSS' : 'BOS', trend: structure.dominantTrend },
        ...this.state.confirmations
      ].slice(0, 20);
    }
    this.save();

    if (this.eventBus && typeof this.eventBus.emit === 'function') {
      this.eventBus.emit('surveillance:candle_close', closureInfo);
    }
    return { processed: true, dedupKey, closureInfo };
  }

  async recoverMissingCandles({ symbol, provider = 'deriv', tf = '15m', fetchCandles }) {
    if (typeof fetchCandles !== 'function') return { recovered: 0 };
    const candles = await fetchCandles(symbol, tf);
    let recovered = 0;
    for (const c of (candles || [])) {
      if (c && c.closed === true) {
        const res = this.onCandleClose({ symbol, provider, tf, candle: c, closedCandles: candles });
        if (res.processed) recovered++;
      }
    }
    return { recovered };
  }

  getSnapshot() {
    return {
      running: this.state.running,
      connectionState: this.state.connectionState,
      monitoredInstruments: this.state.monitoredInstruments,
      monitoredTimeframes: this.state.monitoredTimeframes,
      ticks: Object.values(this.state.ticks),
      closures: Object.values(this.state.closures),
      formingSetups: this.state.formingSetups,
      priorityZones: this.state.priorityZones,
      confirmations: this.state.confirmations,
      invalidations: this.state.invalidations,
      errors: this.state.errors
    };
  }
}

module.exports = {
  ContinuousSurveillanceEngine,
  computeVolumeProfile,
  computeTpoProfile
};
