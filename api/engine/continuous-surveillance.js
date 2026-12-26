'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { volumeProfile } = require('./volumeProfile');
const { analyzeCandles, analyzeMarketStructure, analyzeLiquidityAndSmc } = require('./market-structure-intelligence');

const TF_MS = Object.freeze({
  '1m': 60_000, '5m': 300_000, '15m': 900_000, '30m': 1_800_000,
  '1h': 3_600_000, '2h': 7_200_000, '4h': 14_400_000, '8h': 28_800_000, '1d': 86_400_000, '1w': 604_800_000
});

const DEFAULT_STORE_PATH = path.join(__dirname, '..', '..', 'data', 'continuous-surveillance.json');

function computeVolumeProfile(candles = [], bins = 20) {
  const unavailable = reason => ({ available: false, reason, poc: null, vah: null, val: null, hvn: [], lvn: [], developingPoc: null, nakedPoc: null });
  if (!Array.isArray(candles)) return unavailable('Série indisponible');
  // Both the standalone endpoint and surveillance use the same OHLCV estimator.
  // A provider's numerical volume does not by itself prove executed trade volume.
  const profile = volumeProfile(candles.map(c => ({ ...c, v: c?.v ?? c?.volume })), { nbBuckets: bins });
  if (!profile.disponible) return unavailable(profile.raison);
  const total = profile.profile.reduce((sum, b) => sum + b.volume, 0);
  const avg = total / profile.profile.length;
  const price = b => b.low + (b.high - b.low) / 2;
  return {
    available: true, poc: profile.poc, vah: profile.vah, val: profile.val,
    hvn: profile.profile.filter(b => b.volume >= avg * 1.4).map(price),
    lvn: profile.profile.filter(b => b.volume > 0 && b.volume <= avg * 0.5).map(price),
    developingPoc: profile.poc,
    nakedPoc: null, // Requires a completed earlier session and separate revisit tracking.
    lastPrice: candles.at(-1)?.c ?? null,
    method: profile.methode, note: profile.note
  };
}

function computeTpoProfile(candles = [], bins = 16) {
  const unavailable = reason => ({ available: false, reason, poc: null, vah: null, val: null });
  if (!Array.isArray(candles) || candles.length < 4) return unavailable('Historique insuffisant');
  if (!candles.every(c => c?.closed === true && Number.isSafeInteger(c.t) &&
      Number.isFinite(c.h) && Number.isFinite(c.l) && c.h >= c.l)) {
    return unavailable('Clôtures ou prix invalides');
  }
  if (candles.some((c, i) => i && c.t <= candles[i - 1].t)) return unavailable('Clôtures en double ou désordonnées');
  if (!Number.isInteger(bins) || bins < 2 || bins > 200) return unavailable('Découpage invalide');
  const minP = Math.min(...candles.map(c => c.l));
  const maxP = Math.max(...candles.map(c => c.h));
  const span = maxP - minP;
  if (!(span > 0) || !Number.isFinite(span)) return unavailable('Amplitude nulle ou invalide');
  const step = span / bins;
  const buckets = Array.from({ length: bins }, (_, i) => ({
    low: minP + i * step,
    high: i === bins - 1 ? maxP : minP + (i + 1) * step,
    count: 0
  }));
  if (buckets.some(b => !(b.high > b.low))) return unavailable('Précision insuffisante pour ce découpage');
  // One presence per covered price bin per closed bar. This is a temporal
  // OHLC approximation, not a tick-by-tick reconstruction or traded volume.
  for (const c of candles) {
    for (let i = 0; i < bins; i++) {
      const b = buckets[i];
      if (c.h >= b.low && (c.l < b.high || (i === bins - 1 && c.l === b.high))) b.count++;
    }
  }
  let pocIdx = 0;
  for (let i = 1; i < bins; i++) if (buckets[i].count > buckets[pocIdx].count) pocIdx = i;
  const total = buckets.reduce((sum, b) => sum + b.count, 0);
  let lo = pocIdx, hi = pocIdx, covered = buckets[pocIdx].count;
  while (covered < Math.ceil(total * 0.7) && (lo > 0 || hi < bins - 1)) {
    const below = lo > 0 ? buckets[lo - 1].count : -1;
    const above = hi < bins - 1 ? buckets[hi + 1].count : -1;
    if (above >= below) covered += buckets[++hi].count;
    else covered += buckets[--lo].count;
  }
  const peak = buckets[pocIdx];
  return {
    available: true, method: 'time_at_price_ohlc_estimate', sampleCandles: candles.length,
    poc: peak.low + (peak.high - peak.low) / 2, vah: buckets[hi].high, val: buckets[lo].low,
    targetCoverage: 0.7, actualCoverage: covered / total, totalOccurrences: total, buckets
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
