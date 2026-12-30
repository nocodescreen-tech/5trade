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
const { evaluateFundamentalContext } = require('../market-intelligence/fundamental-context');
const NewsImpact = require('../delivery/news-impact');
const GoldMacro = require('../sources/gold-macro');
const { computeQuantMetrics } = require('../engine/quant-metrics');
const { detectOvertrading, computePlanAdherence, partitionByLedger } = require('../services/journal-analytics');
const { createCanonicalSignal } = require('../engine/signal-lifecycle');
const { detectFVG, computePremiumDiscount, detectStructure, detectLiquidity, detectOrderBlocks } = require('../engine/smc-zones');
const { evaluateMTFAlignment } = require('../engine/mtf-alignment');
const { rankOpportunities } = require('../engine/market-radar');
const { shouldDeliverNotification, validateInteractiveButtons } = require('../delivery/notification-policy');
const { createPreferencesController } = require('../controllers/preferences');
const { randomUUID } = require('node:crypto');
const { getBuildInfo } = require('../core/build-info');

const {PATTERNS_KV_KEY,publicId,loadPatternState,presentCatalog,presentCustom,validateSpec,METRICS,OPS}=require('../engine/pattern-policy');

/**
 * Clé KV des préférences. En mode fichiers JSON, la clé devient un nom de
 * fichier : elle doit donc rester portable (pas de « : » interdit sous Windows,
 * pas de séparateur de chemin). L'identifiant est encodé de façon réversible.
 */
function preferencesKey(userId) {
  const safe = Buffer.from(String(userId || 'anonymous'), 'utf8').toString('hex').slice(0, 128);
  return `user_preferences_${safe}`;
}

function createV2Router({ requireAuth, db, news, refreshNewsImpact, apiLatencyTracker, aiModelRegistry, backgroundJobQueue, getJobQueue, getJobWorker }) {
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

const { requireAdmin } = require('../security/rbac');

  router.get('/api/system/metrics', requireAuth, requireAdmin, (req, res) => {
    const { heavyLatencyTracker } = require('../http/request-context');
    res.json({
      success: true,
      build: getBuildInfo(),
      latency: apiLatencyTracker.snapshot(),
      heavyLatency: heavyLatencyTracker.snapshot(),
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

  router.get('/api/fundamental/context', requireAuth, async (req, res) => {
    const symbol = String(req.query.symbol || 'frxXAUUSD').trim();
    const direction = req.query.direction ? String(req.query.direction).trim() : null;
    if (req.query.refresh === '1' && typeof refreshNewsImpact === 'function') {
      try { await refreshNewsImpact(); } catch {}
    }
    let events = null;
    try { events = await loadMacroEvents(news, false); } catch {}
    let goldMacro = null;
    try { goldMacro = await GoldMacro.snapshot(); } catch {}
    const macroPolicy = evaluateMacroPolicy({ events, instrument: symbol.replace(/^frx/i, '').toUpperCase() });
    const parArticle = NewsImpact.parArticle();
    const context = evaluateFundamentalContext({ symbol, parArticle, macroPolicy, goldMacro, direction });
    res.set('Cache-Control', 'no-store').json({ success: true, context });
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
    const { validateLevels } = require('../engine/signal-lifecycle');
    const lvl = validateLevels({
      direction: safeInput.direction,
      entry: safeInput.entry,
      stopLoss: safeInput.stopLoss,
      tp1: safeInput.tp1,
      tp2: safeInput.tp2,
      tp3: safeInput.tp3,
      minRR: safeInput.minRR
    });
    const signal = createCanonicalSignal({
      ...safeInput,
      instrument,
      macroBlocked: macro.blocked,
      dataQualityOk: false,
      riskDecision: { allowed: false, blocks: ['Évaluation consultative : validation serveur marché et Risk Engine requise'] }
    });
    res.json({
      success: true,
      signal: {
        ...signal,
        rr: Number.isFinite(lvl.rr) ? lvl.rr : signal.rr,
        levelsValid: lvl.ok,
        levelsReason: lvl.ok ? null : lvl.reason
      }
    });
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

  const loadPatternsState = () => loadPatternState(db);
  async function savePatternsState(state) {
    await db.kvEcrire(PATTERNS_KV_KEY,{disabledNative:state.disabledNative,custom:state.custom});
  }
  const unavailablePatterns = res => res.status(503).json({success:false,error:'Catalogue de motifs indisponible'});

  router.get('/api/patterns/catalog', requireAuth, async (req, res) => {
    try {
      const state = await loadPatternsState();
      if(!state.available) return unavailablePatterns(res);
      const {native,custom}=presentCatalog(state);
      res.json({success:true,native,custom,total:native.length+custom.length,declarative:{version:1,metrics:METRICS,operators:OPS,maxConditions:4}});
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
      const declarative=validateSpec(body.declarative);
      if(body.declarative!=null&&!declarative)return res.status(400).json({success:false,error:'Conditions déclaratives invalides (1 à 4 comparaisons autorisées)'});
      const state = await loadPatternsState();
      if(!state.available) return unavailablePatterns(res);
      if(declarative&&state.custom.filter(p=>validateSpec(p.declarative)).length>=200)
        return res.status(409).json({success:false,error:'Limite de 200 diagnostics déclaratifs atteinte'});
      const pattern = {
        id: 'pat_' + randomUUID().slice(0, 8),
        name,
        category,
        direction,
        description,
        rules,
        ...(declarative?{declarative}:{}),
        enabled: true,
        native: false,
        createdAt: new Date().toISOString()
      };
      state.custom.push(pattern);
      await savePatternsState(state);
      res.status(201).json({ success: true, pattern:presentCustom(pattern) });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  router.patch('/api/patterns/:id/toggle', requireAuth, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const state = await loadPatternsState();
      if(!state.available) return unavailablePatterns(res);
      const nativeId=publicId(id);
      if (nativeId) {
        const idx = state.disabledNative.indexOf(nativeId);
        let enabled;
        if (idx >= 0) {
          state.disabledNative.splice(idx, 1);
          enabled = true;
        } else {
          state.disabledNative.push(nativeId);
          enabled = false;
        }
        await savePatternsState(state);
        return res.json({ success: true, id:nativeId, native: true, enabled });
      }
      const target = state.custom.find(p => p.id === id);
      if (!target) return res.status(404).json({ success: false, error: 'Motif introuvable' });
      target.enabled = target.enabled === false;
      await savePatternsState(state);
      const result=presentCustom(target);
      res.json({success:true,id,native:false,enabled:target.enabled,supportsDetection:result.supportsDetection,mode:result.mode});
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  router.delete('/api/patterns/custom/:id', requireAuth, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const state = await loadPatternsState();
      if(!state.available) return unavailablePatterns(res);
      const before = state.custom.length;
      state.custom = state.custom.filter(p => p.id !== id);
      if (state.custom.length === before) return res.status(404).json({ success: false, error: 'Motif personnalisé introuvable' });
      await savePatternsState(state);
      res.json({ success: true, deleted: id });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  // ─── IA autonome qui apprend (modèle de scoring validé hors échantillon) ───
  // Advisory pur : le conseil annote les décisions, il n'ouvre ni ne bloque
  // rien. Boucle ombre → validation → promotion/rétrogradation dans
  // engine/apprentissage-modele.js ; cycle quotidien via apprentissage/index.js.
  router.get('/api/apprentissage-modele/etat', requireAuth, (req, res) => {
    try {
      res.json({ success: true, apprentissage: require('../engine/apprentissage-modele').etatApprentissage() });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });
  router.post('/api/apprentissage-modele/cycle', requireAuth, async (req, res) => {
    try {
      if (typeof db?.listTrades !== 'function') {
        return res.status(503).json({ success: false, error: 'Journal des trades indisponible' });
      }
      const trades = await db.listTrades();
      const rapport = require('../engine/apprentissage-modele').executerCycle(trades);
      res.json({ success: true, rapport });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  return router;
}

module.exports = { createV2Router, preferencesKey };
