'use strict';
/**
 * 5TRADE — Smart Live Stream & Query Cache (SSE + Invalidation).
 */
(function (root) {
  function createSmartCache(ttlMs = 30000) {
    const store = new Map();
    return {
      get(key) {
        const entry = store.get(key);
        if (!entry) return null;
        if (Date.now() - entry.at > ttlMs) {
          store.delete(key);
          return null;
        }
        return entry.value;
      },
      set(key, value) {
        store.set(key, { at: Date.now(), value });
        return value;
      },
      invalidate(prefix = '') {
        if (!prefix) {
          store.clear();
          return;
        }
        for (const k of store.keys()) {
          if (k.startsWith(prefix)) store.delete(k);
        }
      },
      size() {
        return store.size;
      }
    };
  }

  function createLiveStream({ url = '/api/stream', EventSourceImpl = root.EventSource } = {}) {
    let es = null;
    let status = 'offline';
    const listeners = new Set();
    const statusListeners = new Set();
    const cache = createSmartCache();

    function setStatus(next) {
      if (status === next) return;
      status = next;
      for (const fn of statusListeners) {
        try { fn(status); } catch {}
      }
    }

    function emit(type, payload) {
      if (type === 'archive.synced') cache.invalidate('/api/backtest');
      if (type === 'strategy.updated') cache.invalidate('/api/strategies');
      if (type === 'signal.published') cache.invalidate('/api/signals');
      for (const fn of listeners) {
        try { fn({ type, payload }); } catch {}
      }
    }

    function connect() {
      if (es || typeof EventSourceImpl !== 'function') return false;
      setStatus('connecting');
      es = new EventSourceImpl(url, { withCredentials: true });
      es.onopen = () => setStatus('connected');
      es.onerror = () => setStatus('reconnecting');

      const eventTypes = [
        'connected',
        'candle.closed',
        'scanner.cycle',
        'signal.published',
        'alert.dispatched',
        'archive.synced',
        'strategy.updated',
        'analysis.completed',
        'chart.annotated',
        'setup.approaching',
        'setup.zone_reached',
        'setup.invalidated'
      ];
      for (const type of eventTypes) {
        es.addEventListener(type, (ev) => {
          setStatus('connected');
          let data = null;
          try { data = JSON.parse(ev.data); } catch { data = ev.data; }
          emit(type, data);
        });
      }
      return true;
    }

    function disconnect() {
      if (es) {
        try { es.close(); } catch {}
        es = null;
      }
      setStatus('offline');
    }

    function subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    }

    function onStatus(fn) {
      statusListeners.add(fn);
      try { fn(status); } catch {}
      return () => statusListeners.delete(fn);
    }

    return {
      connect,
      disconnect,
      subscribe,
      onStatus,
      getStatus: () => status,
      cache
    };
  }

  const shared = createLiveStream();
  root.FiveTradeLiveStream = shared;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { createSmartCache, createLiveStream };
  }
})(typeof window !== 'undefined' ? window : globalThis);
