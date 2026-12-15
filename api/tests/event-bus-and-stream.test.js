'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createEventBus, EVENTS } = require('../core/event-bus');
const { registerStreamRoutes } = require('../routes/stream');
const { createSmartCache, createLiveStream } = require('../../frontend/src/services/live-stream');

describe('Smart System Design: EventBus, SSE Stream & LiveCache', () => {
  it('publishes typed events, isolates failing listeners, and bounds history', () => {
    const bus = createEventBus();
    const received = [];
    bus.subscribe(() => { throw new Error('boom'); });
    const unsub = bus.on(EVENTS.SIGNAL_PUBLISHED, (evt) => received.push(evt));

    bus.publish(EVENTS.ARCHIVE_SYNCED, { symbol: 'frxXAUUSD', tf: '15m' });
    bus.publish(EVENTS.SIGNAL_PUBLISHED, { id: 'sig-1', pair: 'XAUUSD' });
    unsub();
    bus.publish(EVENTS.SIGNAL_PUBLISHED, { id: 'sig-2', pair: 'EURUSD' });

    assert.equal(received.length, 1);
    assert.equal(received[0].payload.id, 'sig-1');
    assert.equal(bus.recent(10).length, 3);
  });

  it('serves /api/stream/recent and streams SSE events then cleans up on close', () => {
    const routes = {};
    const app = { get(path, ...handlers) { routes[path] = handlers[handlers.length - 1]; } };
    const bus = createEventBus();
    registerStreamRoutes(app, { bus, heartbeatMs: 60000 });

    bus.publish(EVENTS.ANALYSIS_COMPLETED, { pair: 'XAUUSD' });
    let recentJson = null;
    routes['/api/stream/recent']({}, { json(d) { recentJson = d; } });
    assert.equal(recentJson.success, true);
    assert.equal(recentJson.events.length, 1);

    const req = new EventEmitter();
    const chunks = [];
    const res = new EventEmitter();
    res.writableEnded = false;
    res.destroyed = false;
    res.writeHead = (code, headers) => { res.statusCode = code; res.headers = headers; };
    res.write = (chunk) => { chunks.push(chunk); return true; };

    routes['/api/stream'](req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['Content-Type'], 'text/event-stream');
    assert.match(chunks[0], /^event: connected/);

    bus.publish(EVENTS.ARCHIVE_SYNCED, { symbol: 'frxXAUUSD', obtenues: 2400 });
    assert.ok(chunks.some((c) => c.includes('event: archive.synced') && c.includes('2400')));
    assert.equal(bus.stats().listeners, 1);

    req.emit('close');
    assert.equal(bus.stats().listeners, 0);
  });

  it('invalidates SmartCache on SSE domain events', () => {
    const cache = createSmartCache(5000);
    cache.set('/api/backtest/walk-forward', { ok: true });
    cache.set('/api/preferences', { theme: 'dark' });
    cache.invalidate('/api/backtest');
    assert.equal(cache.get('/api/backtest/walk-forward'), null);
    assert.deepEqual(cache.get('/api/preferences'), { theme: 'dark' });

    let latestEvent = null;
    class FakeES extends EventEmitter {
      constructor(url) { super(); this.url = url; }
      addEventListener(type, fn) { this.on(type, fn); }
      close() { this.closed = true; }
    }
    let esInstance = null;
    const stream = createLiveStream({
      EventSourceImpl: function (url) {
        esInstance = new FakeES(url);
        return esInstance;
      }
    });
    stream.subscribe((e) => { latestEvent = e; });
    assert.equal(stream.connect(), true);
    esInstance.emit('archive.synced', { data: JSON.stringify({ payload: { symbol: 'frxXAUUSD' } }) });
    assert.equal(stream.getStatus(), 'connected');
    assert.equal(latestEvent.type, 'archive.synced');
    stream.disconnect();
    assert.equal(stream.getStatus(), 'offline');
  });
});
