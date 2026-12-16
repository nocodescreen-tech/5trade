'use strict';

const crypto = require('node:crypto');

const EVENTS = Object.freeze({
  CANDLE_CLOSED: 'candle.closed',
  SCANNER_CYCLE: 'scanner.cycle',
  SIGNAL_PUBLISHED: 'signal.published',
  ALERT_DISPATCHED: 'alert.dispatched',
  ARCHIVE_SYNCED: 'archive.synced',
  STRATEGY_UPDATED: 'strategy.updated',
  ANALYSIS_COMPLETED: 'analysis.completed',
  CHART_ANNOTATED: 'chart.annotated',
  SETUP_APPROACHING: 'setup.approaching',
  SETUP_ZONE_REACHED: 'setup.zone_reached',
  SETUP_INVALIDATED: 'setup.invalidated'
});

const MAX_HISTORY = 50;

function createEventBus() {
  const listeners = new Set();
  const history = [];

  function publish(type, payload = {}) {
    if (typeof type !== 'string' || !type.trim()) {
      throw Error('Type d’événement requis');
    }
    const event = Object.freeze({
      id: crypto.randomUUID(),
      type: type.trim(),
      ts: new Date().toISOString(),
      payload: payload && typeof payload === 'object' ? payload : { value: payload }
    });
    history.push(event);
    if (history.length > MAX_HISTORY) history.shift();

    for (const fn of listeners) {
      try {
        fn(event);
      } catch {}
    }
    return event;
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') throw Error('Listener requis');
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function on(type, fn) {
    if (typeof fn !== 'function') throw Error('Listener requis');
    return subscribe((evt) => {
      if (evt.type === type) fn(evt);
    });
  }

  function recent(limit = 20) {
    const n = Math.max(1, Math.min(MAX_HISTORY, Number(limit) || 20));
    return history.slice(-n);
  }

  function stats() {
    return { listeners: listeners.size, buffered: history.length };
  }

  return { EVENTS, publish, subscribe, on, recent, stats };
}

const sharedBus = createEventBus();

module.exports = {
  EVENTS,
  createEventBus,
  publish: sharedBus.publish,
  subscribe: sharedBus.subscribe,
  on: sharedBus.on,
  recent: sharedBus.recent,
  stats: sharedBus.stats
};
