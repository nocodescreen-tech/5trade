'use strict';

const { getSharedExperienceMemory } = require('../engine/experience-memory');

function registerExperienceMemoryRoutes(app, { requireAuth, memory = null } = {}) {
  if (!app || typeof app.get !== 'function' || typeof app.post !== 'function') {
    throw Error('Express app requis');
  }
  const auth = typeof requireAuth === 'function' ? requireAuth : (_req, _res, next) => next();
  const svc = () => memory || getSharedExperienceMemory();

  app.get('/api/intelligence/experiences', auth, async (req, res) => {
    try {
      const userId = String(req.user?.id || req.user?.email || '').trim();
      const symbol = String(req.query?.symbol || '').trim();
      const strategyId = String(req.query?.strategyId || '').trim();
      const limit = Number(req.query?.limit || 50);
      const offset = Number(req.query?.offset || 0);
      const [experiences, summary] = await Promise.all([
        svc().listExperiences({ userId, symbol, strategyId, limit, offset }),
        svc().summarizeExperiences({ userId, symbol, strategyId })
      ]);
      return res.json({ success: true, experiences, summary });
    } catch (e) {
      return res.status(500).json({ success: false, error: String(e?.message || e).slice(0, 200) });
    }
  });

  app.post('/api/intelligence/experiences', auth, async (req, res) => {
    try {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        return res.status(400).json({ success: false, error: 'Corps JSON objet requis' });
      }
      const userId = String(req.user?.id || req.user?.email || req.body?.userId || 'default').trim();
      const experience = await svc().recordExperience({ ...req.body, userId });
      return res.status(201).json({ success: true, experience });
    } catch (e) {
      return res.status(400).json({ success: false, error: String(e?.message || e).slice(0, 200) });
    }
  });
}

module.exports = { registerExperienceMemoryRoutes };
