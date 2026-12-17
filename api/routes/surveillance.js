'use strict';

const { ContinuousSurveillanceEngine } = require('../engine/continuous-surveillance');

function registerSurveillanceRoutes(app, { requireAuth, engine = null } = {}) {
  const auth = typeof requireAuth === 'function' ? [requireAuth] : [];
  const svc = engine || new ContinuousSurveillanceEngine();

  app.get('/api/surveillance/status', ...auth, (_req, res) => {
    return res.json({ success: true, surveillance: svc.getSnapshot() });
  });

  app.post('/api/surveillance/tick', ...auth, (req, res) => {
    const tick = svc.onTick(req.body || {});
    if (!tick) return res.status(400).json({ success: false, error: 'Tick invalide' });
    return res.json({ success: true, tick });
  });

  app.post('/api/surveillance/close', ...auth, (req, res) => {
    const result = svc.onCandleClose(req.body || {});
    return res.json({ success: true, ...result });
  });
}

module.exports = { registerSurveillanceRoutes };
