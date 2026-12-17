'use strict';

const { AdaptiveCompiler } = require('../engine/adaptive-compiler');

function registerAdaptiveIntelligenceRoutes(app, { requireAuth, compiler = null } = {}) {
  const auth = typeof requireAuth === 'function' ? [requireAuth] : [];
  const engine = compiler || new AdaptiveCompiler();

  app.post('/api/adaptive/compile', ...auth, (req, res) => {
    try {
      const body = req.body || {};
      const out = engine.compile(body.strategy || body, { provider: body.provider || '' });
      return res.json({ success: true, ...out });
    } catch (err) {
      return res.status(400).json({ success: false, error: err.message });
    }
  });

  app.post('/api/adaptive/evaluate', ...auth, (req, res) => {
    try {
      const body = req.body || {};
      if (Object.hasOwn(body, 'plan')) {
        return res.status(400).json({ success: false, error: 'Transmettre la fiche de recherche, pas un plan fourni par le client.' });
      }
      const plan = engine.compile(body.strategy || body, { provider: body.provider || '' }).plan;
      const evaluation = engine.evaluate(plan, {
        seriesByTf: body.seriesByTf || {},
        symbol: body.symbol || '',
        provider: body.provider || '',
        nowMs: body.nowMs || Date.now()
      });
      return res.json({ success: true, researchOnly: true, qualificationEligible: false, planHash: plan?.planHash || null, evaluation });
    } catch (err) {
      return res.status(400).json({ success: false, error: err.message });
    }
  });

  app.get('/api/adaptive/memory', ...auth, (_req, res) => {
    return res.json({
      success: true,
      summary: engine.memory.summary(),
      operators: engine.registry.list().map((o) => ({
        id: o.id,
        primitive: o.primitive,
        category: o.category,
        builtin: o.builtin,
        validated: o.validated
      }))
    });
  });
}

module.exports = { registerAdaptiveIntelligenceRoutes };
