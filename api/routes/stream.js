'use strict';

const EventBus = require('../core/event-bus');

function registerStreamRoutes(app, { requireAuth, bus = EventBus, heartbeatMs = 25000 } = {}) {
  if (!app || typeof app.get !== 'function') throw Error('Express app requis');
  const auth = typeof requireAuth === 'function' ? requireAuth : (_req, _res, next) => next();

  app.get('/api/stream/recent', auth, (_req, res) => {
    res.json({ success: true, events: bus.recent(25), stats: bus.stats() });
  });

  app.get('/api/stream', auth, (req, res) => {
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
      recent: bus.recent(10)
    });

    const unsubscribe = bus.subscribe((evt) => {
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

module.exports = { registerStreamRoutes };
