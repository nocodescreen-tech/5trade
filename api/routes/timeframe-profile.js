'use strict';

const {
  PRESET_PROFILES,
  createStrategyTimeframeProfile,
  parseNaturalTimeframeInstruction,
  extractTimeframesFromSource
} = require('../engine/strategy-timeframe-profile');

function registerTimeframeProfileRoutes(app, { requireAuth } = {}) {
  if (!app || typeof app.get !== 'function' || typeof app.post !== 'function') {
    throw Error('Express app requis');
  }
  const auth = typeof requireAuth === 'function' ? requireAuth : (_req, _res, next) => next();

  app.get('/api/strategies/timeframe-profile/presets', auth, (_req, res) => {
    return res.json({ success: true, presets: Object.values(PRESET_PROFILES) });
  });

  app.post('/api/strategies/timeframe-profile/parse', auth, (req, res) => {
    try {
      const b = req.body || {};
      if (typeof b.sourceText === 'string' && b.sourceText.trim()) {
        return res.json({ success: true, ...extractTimeframesFromSource(b.sourceText) });
      }
      if (typeof b.instruction === 'string' && b.instruction.trim()) {
        return res.json({ success: true, ...parseNaturalTimeframeInstruction(b.instruction) });
      }
      if (b.spec && typeof b.spec === 'object') {
        const profile = createStrategyTimeframeProfile(b.spec);
        return res.json({ success: true, profile, requiresConfirmation: true });
      }
      return res.status(400).json({ success: false, error: 'Paramètre instruction, sourceText ou spec requis' });
    } catch (e) {
      return res.status(400).json({ success: false, error: String(e?.message || e).slice(0, 200) });
    }
  });
}

module.exports = { registerTimeframeProfileRoutes };
