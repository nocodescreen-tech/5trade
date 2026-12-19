'use strict';
/**
 * 5TRADE PRO V2.0 — Routeur Analytics & Indicateurs Techniques (Lot 01 / Module 23).
 * XAUUSD est utilisé par défaut sur tous les endpoints d'analyse.
 */
const express = require('express');
const PatternPolicy = require('../engine/pattern-policy');
const { cloturesA } = require('../strategy-engine/orchestrateur-tf');
const { analyserClotures } = require('../data-engine/quality');
const { TF_MS } = require('../sources/market');

function createAnalyticsRouter({
  requireAuth,
  market,
  db,
  volumeProfile,
  niveauxVolume,
  gapsVolume,
  forceDevises,
  classeDevises,
  paireLaPlusForte,
  correlationEntrePaires,
  matriceCorrelation,
  rangeAsiatique,
  londonBreakout,
  evaluerQualite,
  detecterDivergences,
  detecterDivergencesMACD,
  ajusterRisqueATR,
  conditionsFavorables,
  getCOT,
  analyserCOT,
  getTauxInteret,
  classeTaux,
  detecterPatterns,
  entrainerModele,
  evaluerHorsEchantillon,
  APPLIQUE_AUX_DECISIONS,
  MIN_ENTRAINEMENT,
  analyserOrderFlow,
  analyserAnomalies
}) {
  const router = express.Router();

  router.get('/api/volume-profile', requireAuth, async (req, res) => {
    try {
      const { symbol, tf, count } = req.query;
      const { candles } = await market.getCandles(symbol || 'XAUUSD', tf || '1h', Number(count) || 200);
      const vp = volumeProfile(candles);
      res.json({ success: true, volumeProfile: vp, niveaux: niveauxVolume(vp), gaps: gapsVolume(vp) });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.get('/api/currency-strength', requireAuth, async (req, res) => {
    try {
      const { pairs } = req.query;
      const symbolList = pairs ? String(pairs).split(',').filter(Boolean) : ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY'];
      const parPaire = {};
      for (const symbol of symbolList) {
        try {
          const { candles } = await market.getCandles(symbol, '1h', 100);
          parPaire[symbol] = candles;
        } catch { /* paire indisponible */ }
      }
      const forces = forceDevises(parPaire);
      res.json({
        success: true,
        forces,
        classees: classeDevises(forces),
        paireForte: paireLaPlusForte(forces),
        matrice: correlationEntrePaires(parPaire),
        proximite: matriceCorrelation(forces)
      });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.get('/api/london-breakout', requireAuth, async (req, res) => {
    try {
      const { symbol, tf } = req.query;
      const { candles } = await market.getCandles(symbol || 'XAUUSD', tf || '1h', 200);
      const range = rangeAsiatique(candles);
      const breakout = londonBreakout(candles);
      res.json({ success: true, range, breakout, qualite: evaluerQualite(breakout, candles) });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.get('/api/divergences', requireAuth, async (req, res) => {
    try {
      const { symbol, tf } = req.query;
      const { candles } = await market.getCandles(symbol || 'XAUUSD', tf || '1h', 200);
      res.json({ success: true, rsi: detecterDivergences(candles), macd: detecterDivergencesMACD(candles) });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.get('/api/dynamic-risk', requireAuth, async (req, res) => {
    try {
      const { symbol, tf } = req.query;
      const { candles } = await market.getCandles(symbol || 'XAUUSD', tf || '1h', 200);
      res.json({ success: true, ajustement: ajusterRisqueATR(candles), conditions: conditionsFavorables(candles) });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.get('/api/cot', requireAuth, async (req, res) => {
    try {
      const cot = await getCOT(req.query.symbol || 'EUR');
      res.json({ success: true, cot, analyse: analyserCOT(cot) });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.get('/api/interest-rates', requireAuth, async (req, res) => {
    try {
      const taux = await getTauxInteret();
      res.json({
        success: true,
        taux,
        classe: classeTaux(taux),
        source: 'valeurs de référence — brancher les API des banques centrales pour du temps réel'
      });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.get('/api/patterns', requireAuth, async (req, res) => {
    try {
      const inputSymbol=String(req.query.symbol||'XAUUSD').trim();
      const tf=String(req.query.tf||'1h').trim();
      const requestedProvider=String(req.query.provider||'').trim()||undefined;
      // The Motifs page's legacy XAUUSD label is not a market API symbol.
      // A requested provider is never silently replaced.
      const isGoldAlias=inputSymbol.toUpperCase()==='XAUUSD';
      const symbol=isGoldAlias && (!requestedProvider||requestedProvider==='deriv')?'frxXAUUSD'
        :isGoldAlias && requestedProvider==='twelvedata'?'XAU/USD':inputSymbol;
      if(!symbol || !Object.hasOwn(TF_MS,tf)) return res.status(400).json({success:false,error:'Instrument ou unité de temps invalide'});
      const patternState=await PatternPolicy.loadPatternState(db);
      if(!patternState.available) return res.status(503).json({success:false,error:'Configuration de détection indisponible'});
      const feed=await market.getCandles(symbol,tf,200,requestedProvider);
      if(feed.offline||feed.source==='cache'||!feed.provider||(requestedProvider&&feed.provider!==requestedProvider))
        return res.status(503).json({success:false,error:'Cotations du fournisseur indisponibles',diagnosticOnly:true});
      const now=Date.now();
      const closed=cloturesA(feed.candles,tf,now);
      const at=closed.length?closed.at(-1).t+TF_MS[tf]:null;
      const meta={symbol,timeframe:tf,provider:feed.provider,at,diagnosticOnly:true,autorisationExecution:false};
      const infoCls = require('../market-intelligence/instrument-classifier').classifier(symbol, { provider: feed.provider });
      const ignorerFermeturesMarche = infoCls.reconnu && !infoCls.continu;
      const quality=analyserClotures(closed,{timeframe:tf,maintenant:now,ignorerFermeturesMarche});
      if(closed.length<20||!quality.ok){
        const marcheFerme = ignorerFermeturesMarche && !require('../temporal/sessions').statutMarche(symbol, new Date(now)).ouvert;
        const reason = marcheFerme
          ? 'Marché fermé (week-end / hors séance) — aucune bougie live fraîche pour le moment'
          : 'Bougies clôturées insuffisantes ou qualité non vérifiée';
        return res.json({success:true,...meta,patterns:[],dataStatus:'insuffisant',qualite:quality,reason});
      }
      res.json({success:true,...meta,patterns:detecterPatterns(closed,{patternState}),dataStatus:'observé',qualite:quality});
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.get('/api/signal-scoring', requireAuth, async (req, res) => {
    try {
      const trades = await db.listTrades();
      const modele = entrainerModele(trades);
      const hors = evaluerHorsEchantillon(trades);
      res.json({
        success: true,
        statut: modele.entraine ? 'entraîné' : 'non entraîné',
        appliqueAuxDecisions: APPLIQUE_AUX_DECISIONS,
        tradesClotures: modele.echantillon,
        minimumRequis: MIN_ENTRAINEMENT,
        modele: { entraine: modele.entraine, echantillon: modele.echantillon, weights: modele.weights, bias: modele.bias },
        horsEchantillon: hors,
        avertissement: modele.avertissement || hors.raison || null
      });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.get('/api/order-flow', requireAuth, async (req, res) => {
    try {
      const { symbol, tf } = req.query;
      const { candles } = await market.getCandles(symbol || 'XAUUSD', tf || '1h', 200);
      res.json({ success: true, orderFlow: analyserOrderFlow(candles) });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.get('/api/anomalies', requireAuth, async (req, res) => {
    try {
      const { symbol, tf } = req.query;
      const { candles } = await market.getCandles(symbol || 'XAUUSD', tf || '1h', 200);
      res.json({ success: true, anomalies: analyserAnomalies(candles) });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  return router;
}

module.exports = { createAnalyticsRouter };
