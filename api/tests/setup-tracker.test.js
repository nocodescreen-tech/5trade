'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { createSetupTracker, STATES } = require('../engine/setup-tracker');
const { registerSetupTrackerRoutes } = require('../routes/setup-tracker');
const { createEventBus, EVENTS } = require('../core/event-bus');

describe('Persistent Server-Side SetupTracker (P1)', () => {
  it('persists watches across restarts and deduplicates canonical keys', async () => {
    const filePath = path.join(os.tmpdir(), `5trade-watches-${Date.now()}.json`);
    try {
      const bus = createEventBus();
      const t1 = createSetupTracker({ filePath, eventBus: bus });
      const w1 = await t1.registerWatch({
        symbol: 'frxXAUUSD',
        provider: 'deriv',
        tf: '15m',
        direction: 'BUY',
        zoneLow: 2610,
        zoneHigh: 2615,
        approachDistance: 5,
        invalidation: 2605
      });
      const w2 = await t1.registerWatch({
        symbol: 'frxXAUUSD',
        provider: 'deriv',
        tf: '15m',
        direction: 'BUY',
        zoneLow: 2610,
        zoneHigh: 2615,
        approachDistance: 6,
        invalidation: 2604
      });
      assert.equal(w1.id, w2.id);

      // Simulate server restart: new instance reading same file
      const t2 = createSetupTracker({ filePath, eventBus: bus });
      const list = await t2.listWatches();
      assert.equal(list.length, 1);
      assert.equal(list[0].approachDistance, 6);
      assert.equal(list[0].state, STATES.DETECTED);
    } finally {
      try { fs.unlinkSync(filePath); } catch {}
    }
  });

  it('transitions DETECTED -> APPROACHING -> ZONE_REACHED -> INVALIDATED and rejects stale ticks', async () => {
    const filePath = path.join(os.tmpdir(), `5trade-ticks-${Date.now()}.json`);
    try {
      const bus = createEventBus();
      const emitted = [];
      bus.subscribe((e) => emitted.push(e));
      const tracker = createSetupTracker({ filePath, eventBus: bus });

      await tracker.registerWatch({
        symbol: 'frxXAUUSD',
        provider: 'deriv',
        tf: '15m',
        direction: 'BUY',
        zoneLow: 2610,
        zoneHigh: 2615,
        approachDistance: 5,
        invalidation: 2605
      });

      // Approaching (2618 is within 5 of 2615)
      const r1 = await tracker.evaluateTick({ symbol: 'frxXAUUSD', provider: 'deriv', price: 2618, tickAt: 1000 });
      assert.equal(r1.transitions.length, 1);
      assert.equal(r1.transitions[0].state, STATES.APPROACHING);
      assert.equal(emitted[0].type, EVENTS.SETUP_APPROACHING);
      assert.equal(emitted[0].payload.signal, false);

      // Stale tick rejected (tickAt <= 1000)
      const rStale = await tracker.evaluateTick({ symbol: 'frxXAUUSD', provider: 'deriv', price: 2612, tickAt: 900 });
      assert.equal(rStale.transitions.length, 0);

      // Zone reached
      const r2 = await tracker.evaluateTick({ symbol: 'frxXAUUSD', provider: 'deriv', price: 2612, tickAt: 2000 });
      assert.equal(r2.transitions[0].state, STATES.ZONE_REACHED);
      assert.equal(emitted[1].type, EVENTS.SETUP_ZONE_REACHED);

      // Invalidated
      const r3 = await tracker.evaluateTick({ symbol: 'frxXAUUSD', provider: 'deriv', price: 2604, tickAt: 3000 });
      assert.equal(r3.transitions[0].state, STATES.INVALIDATED);
      assert.equal(emitted[2].type, EVENTS.SETUP_INVALIDATED);
    } finally {
      try { fs.unlinkSync(filePath); } catch {}
    }
  });

  it('exposes GET/POST/DELETE /api/setups/watches routes', async () => {
    const filePath = path.join(os.tmpdir(), `5trade-routes-${Date.now()}.json`);
    try {
      const tracker = createSetupTracker({ filePath, eventBus: createEventBus() });
      const routes = { get: {}, post: {}, delete: {} };
      const app = {
        get(p, ...h) { routes.get[p] = h[h.length - 1]; },
        post(p, ...h) { routes.post[p] = h[h.length - 1]; },
        delete(p, ...h) { routes.delete[p] = h[h.length - 1]; }
      };
      registerSetupTrackerRoutes(app, { tracker });

      let resCreate = null;
      await routes.post['/api/setups/watches'](
        { body: { symbol: 'frxEURUSD', provider: 'deriv', tf: '15m', direction: 'SELL', zoneLow: 1.09, zoneHigh: 1.092, approachDistance: 0.002 } },
        { status() { return this; }, json(d) { resCreate = d; return this; } }
      );
      assert.equal(resCreate.success, true);

      let resList = null;
      await routes.get['/api/setups/watches']({ query: {} }, { status() { return this; }, json(d) { resList = d; return this; } });
      assert.equal(resList.watches.length, 1);

      let resDel = null;
      await routes.delete['/api/setups/watches/:id']({ params: { id: resCreate.watch.id } }, { status() { return this; }, json(d) { resDel = d; return this; } });
      assert.equal(resDel.deleted, true);
    } finally {
      try { fs.unlinkSync(filePath); } catch {}
    }
  });
});
