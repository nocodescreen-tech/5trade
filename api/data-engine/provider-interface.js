'use strict';
/**
 * 5TRADE PRO V2.0 — Interface fournisseur commune (Lot 03 — Market Data Engine).
 *
 * Garanties :
 * - XAUUSD par défaut, aucun marché secondaire activé automatiquement.
 * - Distinction stricte entre donnée temps réel (`isRealtime: true`) et donnée en cache (`isCached: true`).
 * - Mesure de latence fournisseur (`latencyMs`), fraîcheur (`isStale`) et provenance (`provider`).
 * - Cache borné (maxEntries) avec invalidation explicite.
 */

const DEFAULT_PRIMARY_INSTRUMENT = 'XAUUSD';

function createBoundedCache({ maxEntries = 200, ttlMs = 30_000, now = () => Date.now() } = {}) {
  const store = new Map();

  function get(key) {
    const entry = store.get(key);
    if (!entry) return null;
    if (now() - entry.storedAt > ttlMs) {
      store.delete(key);
      return null;
    }
    return entry;
  }

  function set(key, value) {
    if (store.size >= maxEntries && !store.has(key)) {
      const oldestKey = store.keys().next().value;
      if (oldestKey !== undefined) store.delete(oldestKey);
    }
    store.set(key, { value, storedAt: now() });
  }

  function invalidate(prefix = '') {
    if (!prefix) {
      store.clear();
      return;
    }
    for (const k of store.keys()) {
      if (k.startsWith(prefix)) store.delete(k);
    }
  }

  return { get, set, invalidate, size: () => store.size };
}

function resolveAllowedInstruments(selectedSecondary = []) {
  const allowed = new Set([DEFAULT_PRIMARY_INSTRUMENT]);
  if (Array.isArray(selectedSecondary)) {
    for (const sym of selectedSecondary) {
      if (typeof sym === 'string' && sym.trim()) {
        allowed.add(sym.trim().toUpperCase());
      }
    }
  }
  return Array.from(allowed);
}

function createProviderAdapter({ id, fetchCandles, maxStaleMs = 120_000, cacheTtlMs = 15_000, now = () => Date.now() }) {
  if (!id || typeof fetchCandles !== 'function') {
    throw new Error('Provider adapter requires id and fetchCandles');
  }
  const cache = createBoundedCache({ maxEntries: 256, ttlMs: cacheTtlMs, now });

  async function getCandles({ symbol = DEFAULT_PRIMARY_INSTRUMENT, timeframe = '5m', allowedInstruments = [DEFAULT_PRIMARY_INSTRUMENT], useCache = false } = {}) {
    const sym = String(symbol || DEFAULT_PRIMARY_INSTRUMENT).trim().toUpperCase();
    const allowedSet = new Set(allowedInstruments.map(s => String(s).trim().toUpperCase()));
    if (!allowedSet.has(sym)) {
      return {
        ok: false,
        provider: id,
        symbol: sym,
        timeframe,
        error: `Instrument non autorisé par la sélection active : ${sym}`,
        isCached: false,
        isRealtime: false,
        isStale: true,
        candles: []
      };
    }

    const cacheKey = `${id}:${sym}:${timeframe}`;
    if (useCache) {
      const hit = cache.get(cacheKey);
      if (hit) {
        const ageMs = now() - hit.storedAt;
        return {
          ok: true,
          provider: id,
          symbol: sym,
          timeframe,
          isCached: true,
          isRealtime: false, // Jamais présenter un prix en cache comme temps réel
          ageMs,
          isStale: ageMs > maxStaleMs,
          latencyMs: 0,
          candles: hit.value
        };
      }
    }

    const t0 = now();
    const raw = await fetchCandles({ symbol: sym, timeframe });
    const latencyMs = Math.max(0, now() - t0);
    const candles = Array.isArray(raw) ? raw : [];
    const lastTs = candles.length ? Number(candles[candles.length - 1].t) : NaN;
    const ageMs = Number.isFinite(lastTs) ? Math.max(0, now() - lastTs) : Infinity;
    const isStale = !Number.isFinite(lastTs) || ageMs > maxStaleMs;

    cache.set(cacheKey, candles);

    return {
      ok: candles.length > 0 && !isStale,
      provider: id,
      symbol: sym,
      timeframe,
      isCached: false,
      isRealtime: !isStale,
      ageMs,
      isStale,
      latencyMs,
      candles
    };
  }

  return {
    id,
    getCandles,
    invalidateCache: cache.invalidate
  };
}

module.exports = {
  DEFAULT_PRIMARY_INSTRUMENT,
  createBoundedCache,
  resolveAllowedInstruments,
  createProviderAdapter
};
