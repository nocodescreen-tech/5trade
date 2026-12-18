'use strict';

const EventBus = require('../core/event-bus');
const { tenantId } = require('../security/rbac');

function isEventVisibleToTenant(evt, uid) {
  if (!evt || typeof evt !== 'object') return true;
  const target = evt.userId || evt.payload?.userId || null;
  if (!target) return true; // global system event
  return String(target) === String(uid);
}

function registerStreamRoutes(app, { requireAuth, bus = EventBus, heartbeatMs = 25000 } = {}) {
  if (!app || typeof app.get !== 'function') throw Error('Express app requis');
  const auth = typeof requireAuth === 'function' ? requireAuth : (_req, _res, next) => next();

  app.get('/api/stream/recent', auth, (req, res) => {
    const uid = tenantId(req);
    const events = bus.recent(25).filter((evt) => isEventVisibleToTenant(evt, uid));
    res.json({ success: true, events, stats: bus.stats() });
  });

  app.get('/api/stream', auth, (req, res) => {
    const uid = tenantId(req);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });

    const writeEvent = (eventName, data) => {
      if (res.writableEnded || res.destroyed) return;
      try {
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch {}
    };

    writeEvent('connected', {
      serverTime: new Date().toISOString(),
      recent: bus.recent(10).filter((evt) => isEventVisibleToTenant(evt, uid))
    });

    const unsubscribe = bus.subscribe((evt) => {
      if (!isEventVisibleToTenant(evt, uid)) return;
      writeEvent(evt.type, evt);
    });

    const timer = setInterval(() => {
      if (res.writableEnded || res.destroyed) return;
      try {
        res.write(`:heartbeat ${Date.now()}\n\n`);
      } catch {}
    }, Math.max(5000, Number(heartbeatMs) || 25000));
    if (typeof timer.unref === 'function') timer.unref();

    const cleanup = () => {
      clearInterval(timer);
      unsubscribe();
    };

    req.on('close', cleanup);
    res.on('close', cleanup);
  });
}

module.exports = { registerStreamRoutes, isEventVisibleToTenant };
