'use strict';

const { MTF_PROFILES, analyzeMarketStructureIntelligence } = require('../engine/market-structure-intelligence');

function registerMarketIntelligenceRoutes(app, { requireAuth, Market } = {}) {
  if (!app || typeof app.get !== 'function') {
    throw Error('Express app requis');
  }
  const auth = typeof requireAuth === 'function' ? requireAuth : (_req, _res, next) => next();

  app.get('/api/market/intelligence', auth, async (req, res) => {
    try {
      const symbol = String(req.query?.symbol || '').trim();
      const provider = String(req.query?.provider || 'deriv').trim().toLowerCase();
      const profileKey = String(req.query?.profile || 'INTRADAY').trim().toUpperCase();
      if (!symbol) {
        return res.status(400).json({ success: false, error: 'Paramètre symbol requis' });
      }
      const profile = MTF_PROFILES[profileKey] || MTF_PROFILES.INTRADAY;
      const seriesByTf = {};

      if (Market && typeof Market.getCandles === 'function') {
        await Promise.all(profile.roles.map(async (r) => {
          try {
            const data = await Market.getCandles(symbol, r.tf, 120, provider);
            seriesByTf[r.tf] = Array.isArray(data?.candles) ? data.candles : [];
          } catch {
            seriesByTf[r.tf] = [];
          }
        }));
      }

      const intelligence = analyzeMarketStructureIntelligence({
        symbol,
        provider,
        profile: profile.id,
        seriesByTf
      });

      return res.json({ success: true, intelligence });
    } catch (e) {
      return res.status(500).json({ success: false, error: String(e?.message || e).slice(0, 200) });
    }
  });
}

module.exports = { registerMarketIntelligenceRoutes };
