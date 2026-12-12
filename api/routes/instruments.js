'use strict';
/**
 * 5TRADE PRO V2.0 — Routeur Statut Marché & Instruments Actifs (Lot 01 & Lot 03).
 */
const express = require('express');
const InstrumentsActifs = require('../core/instruments-actifs');

function createInstrumentsRouter({ requireAuth, market }) {
  const router = express.Router();

  router.get('/api/market/status', requireAuth, async (req, res) => {
    try {
      const status = market.providerStatus();
      const probe = await market.probe(status.provider);
      res.json({ success: true, ...status, ready: probe.ok, probe });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.get('/api/market/symbols', requireAuth, (req, res) => {
    res.json({ success: true, symbols: market.listSymbols(), timeframes: market.TIMEFRAMES });
  });

  router.get('/api/instruments/actifs', requireAuth, (req, res) => {
    try {
      const instruments = InstrumentsActifs.obtenirActifs();
      res.set('Cache-Control','no-store').json({ success: true, instruments });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  router.post('/api/instruments/actifs', requireAuth, async (req, res) => {
    try {
      const liste = req.body && req.body.instruments;
      if (!Array.isArray(liste)) return res.status(400).json({success:false,error:'Liste des instruments requise'});
      const instruments = await InstrumentsActifs.persisterActifs(liste);
      res.json({ success: true, instruments });
    } catch (e) {
      res.status(400).json({ success: false, error: e.message });
    }
  });

  router.post('/api/instruments/actifs/forex', requireAuth, async (_req, res) => {
    try {
      const instruments=await InstrumentsActifs.activerForex(market.listSymbols());
      res.set('Cache-Control','no-store').json({success:true,instruments});
    }catch{res.status(503).json({success:false,error:'Activation Forex non enregistrée'});}
  });

  router.post('/api/instruments/actifs/toggle', requireAuth, async (req, res) => {
    try {
      const { symbol, provider, tf, label, tv, actif } = req.body || {};
      if(typeof symbol!=='string'||typeof provider!=='string'||!provider||typeof actif!=='boolean')
        return res.status(400).json({success:false,error:'Symbole, fournisseur et état explicites requis'});
      const instruments = await InstrumentsActifs.persisterToggle({symbol,provider,tf,label,tv},actif);
      res.json({ success: true, instruments });
    } catch (e) {
      res.status(400).json({ success: false, error: e.message });
    }
  });

  return router;
}

module.exports = { createInstrumentsRouter };
