'use strict';
/**
 * 5TRADE PRO V2.0 — Télémétrie Performance & Latence API (Lot 23).
 *
 * Buffer circulaire borné (zéro fuite mémoire) pour mesurer P50 / P95 / P99
 * sur les routes API non-IA et relever l'empreinte RAM du processus.
 */

function createLatencyTracker({ maxSamples = 1000 } = {}) {
  const samples = [];
  let cursor = 0;

  function record(durationMs) {
    const val = Number(durationMs);
    if (!Number.isFinite(val) || val < 0) return;
    if (samples.length < maxSamples) {
      samples.push(val);
    } else {
      samples[cursor] = val;
      cursor = (cursor + 1) % maxSamples;
    }
  }

  function percentile(sorted, p) {
    if (!sorted.length) return null;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return Number(sorted[idx].toFixed(2));
  }

  function snapshot() {
    const sorted = samples.slice().sort((a, b) => a - b);
    const mem = process.memoryUsage();
    return {
      count: sorted.length,
      p50Ms: percentile(sorted, 50),
      p95Ms: percentile(sorted, 95),
      p99Ms: percentile(sorted, 99),
      withinSlo300ms: sorted.length ? percentile(sorted, 95) <= 300 : null,
      memoryMb: {
        rss: Number((mem.rss / 1048576).toFixed(1)),
        heapUsed: Number((mem.heapUsed / 1048576).toFixed(1)),
        heapTotal: Number((mem.heapTotal / 1048576).toFixed(1))
      }
    };
  }

  return { record, snapshot };
}

module.exports = { createLatencyTracker };
