'use strict';

const { MTF_PROFILES, analyzeMarketStructureIntelligence } = require('../engine/market-structure-intelligence');
const { PRESET_PROFILES, createStrategyTimeframeProfile } = require('../engine/strategy-timeframe-profile');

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
      const requiredParam = String(req.query?.required || '').trim();
      if (!symbol || symbol.length > 40) {
        return res.status(400).json({ success: false, error: 'Paramètre symbol invalide ou manquant' });
      }
      let strategyProfile = null;
      let profile = MTF_PROFILES[profileKey] || MTF_PROFILES.INTRADAY;
      if (requiredParam) {
        strategyProfile = createStrategyTimeframeProfile({
          id: profileKey || 'CUSTOM_QUERY',
          required: requiredParam.split(',').map((s) => s.trim()).filter(Boolean)
        });
        profile = { id: strategyProfile.id, label: strategyProfile.label, roles: strategyProfile.profileRoles };
      } else if (PRESET_PROFILES[profileKey]) {
        strategyProfile = PRESET_PROFILES[profileKey];
        profile = { id: strategyProfile.id, label: strategyProfile.label, roles: strategyProfile.profileRoles };
      }
      const seriesByTf = {};
      const byTf = {};

      if (Market && typeof Market.getCandles === 'function') {
        await Promise.all(profile.roles.map(async (r) => {
          try {
            const data = await Market.getCandles(symbol, r.tf, 120, provider);
            const candles = Array.isArray(data?.candles) ? data.candles : [];
            seriesByTf[r.tf] = candles;
            const offline = Boolean(data?.offline);
            byTf[r.tf] = {
              count: candles.length,
              offline,
              source: data?.source || null,
              status: !candles.length ? 'UNAVAILABLE' : offline ? 'STALE_OFFLINE' : 'OK'
            };
          } catch (err) {
            seriesByTf[r.tf] = [];
            byTf[r.tf] = {
              count: 0,
              offline: true,
              source: null,
              status: 'ERROR',
              error: String(err?.message || err).slice(0, 120)
            };
          }
        }));
      }

      const statuses = Object.values(byTf).map((q) => q.status);
      const overallQuality = !statuses.length || statuses.every((s) => s === 'UNAVAILABLE' || s === 'ERROR')
        ? 'UNAVAILABLE'
        : statuses.some((s) => s === 'STALE_OFFLINE' || s === 'ERROR')
          ? 'DEGRADED'
          : statuses.some((s) => s === 'UNAVAILABLE')
            ? 'PARTIAL'
            : 'OK';

      const intelligence = analyzeMarketStructureIntelligence({
        symbol,
        provider,
        profile: profile.id,
        strategyProfile,
        seriesByTf
      });
      intelligence.dataQuality = { status: overallQuality, byTf };

      return res.json({ success: true, intelligence });
    } catch (e) {
      return res.status(500).json({ success: false, error: String(e?.message || e).slice(0, 200) });
    }
  });
}

module.exports = { registerMarketIntelligenceRoutes };
