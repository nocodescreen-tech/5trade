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
const { evaluateMacroPolicy, loadMacroEvents } = require('../market-intelligence/macro-policy');
const { computeQuantMetrics } = require('../engine/quant-metrics');
const { detectOvertrading, computePlanAdherence, partitionByLedger } = require('../services/journal-analytics');
const { createCanonicalSignal } = require('../engine/signal-lifecycle');
const { detectFVG, computePremiumDiscount, detectStructure, detectLiquidity, detectOrderBlocks } = require('../engine/smc-zones');
const { evaluateMTFAlignment } = require('../engine/mtf-alignment');
const { rankOpportunities } = require('../engine/market-radar');
const { shouldDeliverNotification, validateInteractiveButtons } = require('../delivery/notification-policy');
const { createPreferencesController } = require('../controllers/preferences');
const { randomUUID } = require('node:crypto');

const NATIVE_PATTERNS = Object.freeze([
  { id: 'avalement-haussier', name: 'Avalement haussier (Bullish Engulfing)', category: 'chandelier', direction: 'BUY', description: 'Le corps haussier courant englobe entièrement le corps baissier précédent.' },
  { id: 'avalement-baissier', name: 'Avalement baissier (Bearish Engulfing)', category: 'chandelier', direction: 'SELL', description: 'Le corps baissier courant englobe entièrement le corps haussier précédent.' },
  { id: 'double-top', name: 'Double Top', category: 'graphique', direction: 'SELL', description: 'Deux sommets au même niveau validés par la cassure de la ligne de col.' },
  { id: 'double-bottom', name: 'Double Bottom', category: 'graphique', direction: 'BUY', description: 'Deux creux au même niveau validés par la cassure de la ligne de col.' },
  { id: 'etoile-filante', name: 'Étoile filante (Shooting Star)', category: 'chandelier', direction: 'SELL', description: 'Rejet marqué par le haut (longue mèche supérieure) après une hausse.' },
  { id: 'marteau', name: 'Marteau (Hammer)', category: 'chandelier', direction: 'BUY', description: 'Rejet marqué par le bas (longue mèche inférieure) après une baisse.' },
  { id: 'doji', name: 'Doji', category: 'chandelier', direction: 'NEUTRAL', description: 'Indécision du marché : ouverture et clôture quasi identiques.' },
  { id: 'marubozu', name: 'Marubozu', category: 'chandelier', direction: 'NEUTRAL', description: 'Bougie de momentum fort dont le corps occupe presque tout le range.' },
  { id: 'harami', name: 'Harami', category: 'chandelier', direction: 'NEUTRAL', description: 'Le corps courant est contenu dans le corps précédent (essoufflement).' },
  { id: 'inside-bar', name: 'Inside Bar', category: 'chandelier', direction: 'NEUTRAL', description: 'Compression : la bougie tient entièrement dans le range de la précédente.' },
  { id: 'compression-triangle', name: 'Compression (Triangle)', category: 'graphique', direction: 'NEUTRAL', description: 'Resserrement progressif des sommets et creux avant cassure.' },
  { id: 'cassure-trendline', name: 'Cassure de Trendline / BOS', category: 'structure', direction: 'NEUTRAL', description: 'Rupture confirmée en clôture d\'une oblique ou d\'un niveau structurel.' }
]);

const PATTERNS_KV_KEY = 'patterns_catalog_v2';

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

  router.get('/api/macro/policy', requireAuth, async (req, res) => {
    const instrument = String(req.query.instrument || 'XAUUSD').toUpperCase();
    let events = null;
    try { events = await loadMacroEvents(news, req.query.force === '1'); } catch {}
    res.json({
      success: true,
      policy: evaluateMacroPolicy({ events, instrument })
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

  router.post('/api/signals/evaluate', requireAuth, async (req, res) => {
    const body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) ? req.body : {};
    const instrument = String(body.instrument || 'XAUUSD').toUpperCase();
    let events = null;
    try { events = await loadMacroEvents(news, false); } catch {}
    const macro = evaluateMacroPolicy({ events, instrument });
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

  async function loadPatternsState() {
    const saved = await db.kvLire(PATTERNS_KV_KEY, null);
    return {
      disabledNative: Array.isArray(saved?.disabledNative) ? saved.disabledNative : [],
      custom: Array.isArray(saved?.custom) ? saved.custom : []
    };
  }

  router.get('/api/patterns/catalog', requireAuth, async (req, res) => {
    try {
      const state = await loadPatternsState();
      const disabledSet = new Set(state.disabledNative);
      const native = NATIVE_PATTERNS.map(p => ({ ...p, native: true, enabled: !disabledSet.has(p.id) }));
      const custom = state.custom.map(p => ({ ...p, native: false, enabled: p.enabled !== false }));
      res.json({ success: true, native, custom, total: native.length + custom.length });
    } catch (e) {
      res.status(503).json({ success: false, error: 'Catalogue de motifs indisponible' });
    }
  });

  router.post('/api/patterns/custom', requireAuth, async (req, res) => {
    try {
      const body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) ? req.body : {};
      const name = String(body.name || '').trim().slice(0, 100);
      if (name.length < 2) return res.status(400).json({ success: false, error: 'Nom du motif requis (2 caractères min).' });
      const category = ['chandelier', 'graphique', 'structure'].includes(String(body.category || '').toLowerCase())
        ? String(body.category).toLowerCase()
        : 'chandelier';
      const direction = ['BUY', 'SELL', 'NEUTRAL'].includes(String(body.direction || '').toUpperCase())
        ? String(body.direction).toUpperCase()
        : 'NEUTRAL';
      const description = String(body.description || '').trim().slice(0, 400);
      const rules = String(body.rules || '').trim().slice(0, 600);
      const state = await loadPatternsState();
      const pattern = {
        id: 'pat_' + randomUUID().slice(0, 8),
        name,
        category,
        direction,
        description,
        rules,
        enabled: true,
        native: false,
        createdAt: new Date().toISOString()
      };
      state.custom.push(pattern);
      await db.kvEcrire(PATTERNS_KV_KEY, state);
      res.status(201).json({ success: true, pattern });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  router.patch('/api/patterns/:id/toggle', requireAuth, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const state = await loadPatternsState();
      const isNative = NATIVE_PATTERNS.some(p => p.id === id);
      if (isNative) {
        const idx = state.disabledNative.indexOf(id);
        let enabled;
        if (idx >= 0) {
          state.disabledNative.splice(idx, 1);
          enabled = true;
        } else {
          state.disabledNative.push(id);
          enabled = false;
        }
        await db.kvEcrire(PATTERNS_KV_KEY, state);
        return res.json({ success: true, id, native: true, enabled });
      }
      const target = state.custom.find(p => p.id === id);
      if (!target) return res.status(404).json({ success: false, error: 'Motif introuvable' });
      target.enabled = target.enabled === false;
      await db.kvEcrire(PATTERNS_KV_KEY, state);
      res.json({ success: true, id, native: false, enabled: target.enabled });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  router.delete('/api/patterns/custom/:id', requireAuth, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const state = await loadPatternsState();
      const before = state.custom.length;
      state.custom = state.custom.filter(p => p.id !== id);
      if (state.custom.length === before) return res.status(404).json({ success: false, error: 'Motif personnalisé introuvable' });
      await db.kvEcrire(PATTERNS_KV_KEY, state);
      res.json({ success: true, deleted: id });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  return router;
}

module.exports = { createV2Router, preferencesKey };
