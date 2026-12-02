'use strict';
/**
 * 5TRADE PRO V2.0 — Routeur modulaire V2 (Lot 01).
 *
 * Regroupe les endpoints V2.0 hors de api/server.js :
 * - GET  /api/system/metrics
 * - GET  /api/macro/policy
 * - GET  /api/trades/quant-metrics
 * - POST /api/signals/evaluate
 * - POST /api/smc/analyze
 * - POST /api/radar/rank
 * - POST /api/notifications/evaluate
 * - GET/PUT /api/preferences
 */
const express = require('express');
const { evaluateMacroPolicy } = require('../market-intelligence/macro-policy');
const { computeQuantMetrics } = require('../engine/quant-metrics');
const { detectOvertrading, computePlanAdherence, partitionByLedger } = require('../services/journal-analytics');
const { createCanonicalSignal } = require('../engine/signal-lifecycle');
const { detectFVG, computePremiumDiscount } = require('../engine/smc-zones');
const { evaluateMTFAlignment } = require('../engine/mtf-alignment');
const { rankOpportunities } = require('../engine/market-radar');
const { shouldDeliverNotification, validateInteractiveButtons } = require('../delivery/notification-policy');
const { createPreferencesController } = require('../controllers/preferences');

function createV2Router({ requireAuth, db, news, apiLatencyTracker, aiModelRegistry, backgroundJobQueue }) {
  const router = express.Router();

  const preferencesController = createPreferencesController({
    load: async (userId) => db.kvGet(`user_preferences:${userId}`, null),
    save: async (userId, prefs) => db.kvSet(`user_preferences:${userId}`, prefs)
  });

  router.get('/api/preferences', requireAuth, preferencesController.get);
  router.put('/api/preferences', requireAuth, preferencesController.update);

  router.get('/api/system/metrics', requireAuth, (req, res) => {
    res.json({
      success: true,
      latency: apiLatencyTracker.snapshot(),
      aiModels: aiModelRegistry.status(),
      jobQueueReady: !!backgroundJobQueue,
      uptime: Math.round(process.uptime()),
      at: new Date().toISOString()
    });
  });

  router.get('/api/macro/policy', requireAuth, (req, res) => {
    const instrument = String(req.query.instrument || 'XAUUSD').toUpperCase();
    const events = typeof news?.calendrier === 'function' ? news.calendrier() : null;
    res.json({
      success: true,
      policy: evaluateMacroPolicy({ events: Array.isArray(events) ? events : null, instrument })
    });
  });

  router.get('/api/trades/quant-metrics', requireAuth, async (req, res) => {
    try {
      const trades = await db.listTrades();
      const metrics = computeQuantMetrics(trades);
      const overtrading = detectOvertrading(trades);
      const planAdherence = computePlanAdherence(trades);
      const ledgers = partitionByLedger(trades);
      res.json({
        success: true,
        metrics,
        overtrading,
        planAdherence,
        ledgerCounts: Object.fromEntries(Object.entries(ledgers).map(([k, v]) => [k, v.length]))
      });
    } catch {
      res.status(503).json({ success: false, error: 'Métriques quant indisponibles' });
    }
  });

  router.post('/api/signals/evaluate', requireAuth, (req, res) => {
    const signal = createCanonicalSignal(req.body || {});
    res.json({ success: true, signal });
  });

  router.post('/api/smc/analyze', requireAuth, (req, res) => {
    const { candles = [], instrument = 'XAUUSD', timeframe = '5m', mtf = null } = req.body || {};
    const fvg = detectFVG(candles, { instrument, timeframe });
    const premiumDiscount = computePremiumDiscount(candles, { instrument, timeframe });
    const mtfAlignment = mtf ? evaluateMTFAlignment(mtf) : null;
    res.json({ success: true, fvg, premiumDiscount, mtfAlignment });
  });

  router.post('/api/radar/rank', requireAuth, (req, res) => {
    const ranked = rankOpportunities(req.body || {});
    res.json({ success: true, ranked });
  });

  router.post('/api/notifications/evaluate', requireAuth, (req, res) => {
    const { buttons = [], ...policyInput } = req.body || {};
    const decision = shouldDeliverNotification(policyInput);
    const buttonCheck = validateInteractiveButtons(buttons);
    res.json({ success: true, decision, buttons: buttonCheck });
  });

  return router;
}

module.exports = { createV2Router };
