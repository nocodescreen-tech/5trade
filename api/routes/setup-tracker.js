'use strict';

const { getSharedSetupTracker } = require('../engine/setup-tracker');

function registerSetupTrackerRoutes(app, { requireAuth, tracker = null } = {}) {
  if (!app || typeof app.get !== 'function' || typeof app.post !== 'function') {
    throw Error('Express app requis');
  }
  const auth = typeof requireAuth === 'function' ? requireAuth : (_req, _res, next) => next();
  const svc = () => tracker || getSharedSetupTracker();

  app.get('/api/setups/watches', auth, async (req, res) => {
    try {
      const activeOnly = req.query?.active === 'true' || req.query?.active === '1';
      const watches = await svc().listWatches({ activeOnly });
      return res.json({ success: true, watches });
    } catch (e) {
      return res.status(500).json({ success: false, error: String(e?.message || e).slice(0, 200) });
    }
  });

  app.post('/api/setups/watches', auth, async (req, res) => {
    try {
      const watch = await svc().registerWatch(req.body || {});
      return res.status(201).json({ success: true, watch });
    } catch (e) {
      return res.status(400).json({ success: false, error: String(e?.message || e).slice(0, 200) });
    }
  });

  app.post('/api/setups/watches/tick', auth, async (req, res) => {
    try {
      const b = req.body || {};
      const result = await svc().evaluateTick({
        symbol: String(b.symbol || '').trim(),
        provider: String(b.provider || 'deriv').trim().toLowerCase(),
        price: Number(b.price),
        tickAt: b.tickAt === undefined ? Date.now() : Number(b.tickAt),
        awaitingClose: Boolean(b.awaitingClose)
      });
      return res.json({ success: true, ...result });
    } catch (e) {
      return res.status(400).json({ success: false, error: String(e?.message || e).slice(0, 200) });
    }
  });

  if (typeof app.delete === 'function') {
    app.delete('/api/setups/watches/:id', auth, async (req, res) => {
      try {
        const deleted = await svc().removeWatch(req.params.id);
        return res.status(deleted ? 200 : 404).json({ success: deleted, deleted });
      } catch (e) {
        return res.status(500).json({ success: false, error: String(e?.message || e).slice(0, 200) });
      }
    });
  }
}

module.exports = { registerSetupTrackerRoutes };
