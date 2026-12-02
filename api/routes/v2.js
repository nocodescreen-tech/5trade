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
const { detectFVG, computePremiumDiscount, detectStructure, detectLiquidity, detectOrderBlocks } = require('../engine/smc-zones');
const { evaluateMTFAlignment } = require('../engine/mtf-alignment');
const { rankOpportunities } = require('../engine/market-radar');
const { shouldDeliverNotification, validateInteractiveButtons } = require('../delivery/notification-policy');
const { createPreferencesController } = require('../controllers/preferences');

/**
 * Clé KV des préférences. En mode fichiers JSON, la clé devient un nom de
 * fichier : elle doit donc rester portable (pas de « : » interdit sous Windows,
 * pas de séparateur de chemin). L'identifiant est encodé de façon réversible.
 */
function preferencesKey(userId) {
  const safe = Buffer.from(String(userId || 'anonymous'), 'utf8').toString('hex').slice(0, 128);
  return `user_preferences_${safe}`;
}

function createV2Router({ requireAuth, db, news, apiLatencyTracker, aiModelRegistry, backgroundJobQueue, getJobQueue, getJobWorker }) {
  const router = express.Router();
  // La file persistante est créée APRÈS DB.init() : on la lit au moment de la requête.
  const jobQueue = () => (typeof getJobQueue === 'function' ? getJobQueue() : backgroundJobQueue) || null;
  const jobWorker = () => (typeof getJobWorker === 'function' ? getJobWorker() : null);
  if (typeof db?.kvLire !== 'function' || typeof db?.kvEcrire !== 'function') {
    throw new Error('createV2Router : db.kvLire et db.kvEcrire sont requis');
  }

  const preferencesController = createPreferencesController({
    load: async (userId) => db.kvLire(preferencesKey(userId), null),
    save: async (userId, prefs) => db.kvEcrire(preferencesKey(userId), prefs)
  });

  router.get('/api/preferences', requireAuth, preferencesController.get);
  router.put('/api/preferences', requireAuth, preferencesController.update);

  router.get('/api/system/metrics', requireAuth, (req, res) => {
    res.json({
      success: true,
      latency: apiLatencyTracker.snapshot(),
      aiModels: aiModelRegistry.status(),
      jobQueueReady: !!jobQueue(),
      workerReady: !!jobWorker(),
      jobQueue: jobQueue()?.describe ? jobQueue().describe() : null,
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
    const body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) ? req.body : {};
    const instrument = String(body.instrument || 'XAUUSD').toUpperCase();
    const events = typeof news?.calendrier === 'function' ? news.calendrier() : null;
    const macro = evaluateMacroPolicy({ events: Array.isArray(events) ? events : null, instrument });
    // Ne jamais faire confiance aux permissions/risques/qualité fournis par le client.
    const {
      dataQualityOk: _ignoredDq,
      riskDecision: _ignoredRisk,
      macroBlocked: _ignoredMacro,
      executionPermission: _ignoredExec,
      ...safeInput
    } = body;
    const signal = createCanonicalSignal({
      ...safeInput,
      instrument,
      macroBlocked: macro.blocked,
      dataQualityOk: false,
      riskDecision: { allowed: false, blocks: ['Évaluation consultative : validation serveur marché et Risk Engine requise'] }
    });
    res.json({ success: true, signal });
  });

  router.post('/api/smc/analyze', requireAuth, (req, res) => {
    const { candles = [], instrument = 'XAUUSD', timeframe = '5m', mtf = null } = req.body || {};
    const structure = detectStructure(candles, { instrument, timeframe });
    const liquidity = detectLiquidity(candles, { instrument, timeframe });
    const orderBlocks = detectOrderBlocks(candles, { instrument, timeframe });
    const fvg = detectFVG(candles, { instrument, timeframe });
    const premiumDiscount = computePremiumDiscount(candles, { instrument, timeframe });
    const mtfAlignment = mtf ? evaluateMTFAlignment(mtf) : null;
    res.json({ success: true, structure, liquidity, orderBlocks, fvg, premiumDiscount, mtfAlignment });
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

module.exports = { createV2Router, preferencesKey };
