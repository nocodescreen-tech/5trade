'use strict';

const { QualificationLifecycleEngineV4 } = require('../strategy-engine/qualification-lifecycle-v4');

function registerQualificationV4Routes(app, { requireAuth, engine = null } = {}) {
  const auth = typeof requireAuth === 'function' ? [requireAuth] : [];
  const svc = engine || new QualificationLifecycleEngineV4();

  app.post('/api/v4/qualify', ...auth, (req, res) => {
    try {
      const rec = svc.runPipeline(req.body || {});
      return res.json({ success: true, record: rec });
    } catch (err) {
      return res.status(400).json({ success: false, error: err.message });
    }
  });

  app.get('/api/v4/strategies/:key/lifecycle', ...auth, (req, res) => {
    const rec = svc.getByKey(req.params.key);
    if (!rec) return res.status(404).json({ success: false, error: 'Stratégie introuvable' });
    return res.json({ success: true, record: rec });
  });

  app.post('/api/v4/strategies/:key/toggle-monitoring', ...auth, (req, res) => {
    const rec = svc.setManualMonitoring(req.params.key, Boolean(req.body?.enabled));
    if (!rec) return res.status(404).json({ success: false, error: 'Stratégie introuvable' });
    return res.json({ success: true, record: rec });
  });
}

module.exports = { registerQualificationV4Routes };
