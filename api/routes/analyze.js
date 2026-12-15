'use strict';

const fs = require('node:fs').promises;
const CaptureAnalyzer = require('../delivery/capture-analyzer');
const Patterns = require('../engine/patterns');
const { filtrerParClasse } = require('../strategy-engine/strategy-contract');
const EventBus = require('../core/event-bus');

function createAnalyzeHandler(deps = {}) {
  const {
    vision,
    filtreCalendrier,
    loadAllStrategies,
    searchKnowledgeBase,
    buildPlan,
    cloudReady,
    uploadToCloudinary,
    storageStatus,
    Market,
    appendHistory,
    newId
  } = deps;

  return async (req, res) => {
    try {
      const files = [
        ...(req.files?.charts || []),
        ...(req.files?.chart || [])
      ];
      if (files.length === 0) {
        return res.status(400).json({ error: 'Aucune image uploadée' });
      }

      const rawPair = req.body.pair || 'XAUUSD';
      const rawTfInput = req.body.timeframes || req.body.timeframe || 'AUTO';
      const rawTfs = typeof rawTfInput === 'string'
        ? rawTfInput.split(',').map((t) => t.trim()).filter(Boolean)
        : (Array.isArray(rawTfInput) ? rawTfInput : ['AUTO']);
      const autoDetect = req.body.autoDetect === 'true' || req.body.autoDetect === true || !rawTfs.length || rawTfs.some((t) => /^auto$/i.test(t));
      const notes = req.body.notes || '';
      const maxStrategies = parseInt(req.body.maxStrategies || '3', 10);

      const visionPrompt = CaptureAnalyzer.buildVisionPrompt({
        pair: rawPair,
        timeframes: autoDetect ? [] : rawTfs,
        autoDetect,
        notes,
        fileCount: files.length
      });

      const images = [];
      for (const f of files) {
        images.push({
          mimeType: f.mimetype || 'image/png',
          base64: (await fs.readFile(f.path)).toString('base64')
        });
      }

      let visionAnalysis = '';
      try {
        visionAnalysis = await vision.analyzeImages(images, visionPrompt);
      } catch (e) {
        visionAnalysis = `Analyse visuelle indisponible (${e.message}).`;
      }

      const detected = autoDetect
        ? CaptureAnalyzer.parseAutoDetect(visionAnalysis, rawPair, ['M15', 'H1'], files.length)
        : { pair: String(rawPair).toUpperCase(), timeframes: rawTfs, autoDetected: false };
      const pair = detected.pair;
      const timeframes = detected.timeframes;

      const { marketSnapshot, fundamental } = await CaptureAnalyzer.gatherMarketAndFundamentalContext({
        pair,
        timeframes,
        Market,
        Patterns,
        filtreCalendrier
      });

      if (!fundamental.calendarOk) {
        const comparison = CaptureAnalyzer.compareVisionWithMarket({ visionAnalysis, marketSnapshot, fundamental, strategies: [] });
        return res.json({
          success: true,
          analysis: {
            pair,
            timeframes,
            autoDetected: detected.autoDetected,
            visionAnalysis,
            marketSnapshot,
            fundamental,
            comparison,
            imagesAnalyzed: files.length,
            analysisDate: new Date().toISOString(),
            bloque: true,
            raison: fundamental.calendarDetail
          },
          recommendations: {
            action: 'HOLD',
            reason: fundamental.calendarDetail,
            confidence: 'low',
            entry: {},
            nextSteps: [],
            risk: 'high'
          }
        });
      }

      const all = await loadAllStrategies();
      const matched = searchKnowledgeBase(all, { pair, timeframes, visionAnalysis });
      const parClasse = filtrerParClasse(matched, pair);
      const top = parClasse.compatibles.slice(0, maxStrategies);
      const comparison = CaptureAnalyzer.compareVisionWithMarket({ visionAnalysis, marketSnapshot, fundamental, strategies: top });
      const liveContextBlock = CaptureAnalyzer.formatContextForPlan({ marketSnapshot, fundamental, comparison });

      let plan;
      try {
        plan = await buildPlan({ pair, timeframes, visionAnalysis, strategies: top, liveContextBlock });
      } catch (e) {
        plan = {
          action: 'HOLD',
          reason: 'Combinaison indisponible: ' + e.message,
          confidence: 'low',
          entry: {},
          nextSteps: [],
          risk: 'medium'
        };
      }

      const chartUrls = [];
      for (const f of files) {
        if (typeof cloudReady === 'function' && cloudReady()) {
          try {
            const up = await uploadToCloudinary(f.path);
            chartUrls.push({
              url: up.secure_url,
              publicId: up.public_id,
              width: up.width,
              height: up.height
            });
          } catch (e) {
            console.error('Cloudinary upload:', e.message);
          }
        }
        await fs.unlink(f.path).catch(() => {});
      }

      const analysis = {
        pair,
        timeframes,
        autoDetected: detected.autoDetected,
        visionAnalysis,
        marketSnapshot,
        fundamental,
        comparison,
        imagesAnalyzed: files.length,
        charts: chartUrls,
        storage: typeof storageStatus === 'function' ? storageStatus() : null,
        analysisDate: new Date().toISOString()
      };

      try {
        EventBus.publish(EventBus.EVENTS.ANALYSIS_COMPLETED, {
          pair,
          timeframes,
          alignment: comparison?.alignment || 'UNVERIFIED',
          action: plan?.action || 'HOLD'
        });
      } catch {}

      const recommendations = {
        ...plan,
        strategiesUsed: top.map((s) => ({
          id: s.id,
          title: s.title,
          type: s.type,
          source: s.source,
          relevanceScore: s.relevanceScore
        })),
        candidatesFound: matched.length,
        compatibilite: {
          instrument: {
            symbole: parClasse.instrument.symbole,
            classe: parClasse.instrument.classe,
            reconnu: parClasse.instrument.reconnu
          },
          verifiee: parClasse.compatibles.length > 0,
          compatibles: parClasse.compatibles.map((x) => x.id),
          refusees: parClasse.refusees.map((x) => ({ id: x.id, titre: x.title || x.titre, raison: x.raison })),
          nonDeclarees: parClasse.nonDeclarees.length,
          note: parClasse.compatibles.length ? null
            : 'Aucune fiche ne déclare son marché : sélection par mots-clés, compatibilité NON vérifiée.'
        }
      };

      const historyId = newId('hist_');
      await appendHistory({
        id: historyId,
        pair,
        timeframes,
        action: plan.action,
        confidence: plan.confidence,
        reason: plan.reason,
        strategiesUsed: recommendations.strategiesUsed,
        timestamp: analysis.analysisDate
      });
      analysis.analysisId = historyId;

      return res.json({ success: true, analysis, recommendations });
    } catch {
      console.error('Erreur analyse : traitement indisponible');
      return res.status(500).json({ error: 'Analyse indisponible' });
    } finally {
      const uploads = [...(req.files?.charts || []), ...(req.files?.chart || [])];
      await Promise.all(uploads.map((f) => fs.unlink(f.path).catch(() => {})));
    }
  };
}

function registerAnalyzeRoutes(app, deps = {}) {
  if (!app || typeof app.post !== 'function') throw Error('Express app requis');
  const auth = typeof deps.requireAuth === 'function' ? deps.requireAuth : (_req, _res, next) => next();
  const limit = typeof deps.rateLimitAnalyse === 'function' ? deps.rateLimitAnalyse : (_req, _res, next) => next();
  const upload = typeof deps.chartUpload === 'function' ? deps.chartUpload : (_req, _res, next) => next();
  app.post('/api/analyze', auth, limit, upload, createAnalyzeHandler(deps));
}

module.exports = { createAnalyzeHandler, registerAnalyzeRoutes };
