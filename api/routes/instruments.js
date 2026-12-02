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
      res.json({ success: true, instruments });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  router.post('/api/instruments/actifs', requireAuth, (req, res) => {
    try {
      const liste = req.body && req.body.instruments;
      const instruments = InstrumentsActifs.definirActifs(liste || []);
      res.json({ success: true, instruments });
    } catch (e) {
      res.status(400).json({ success: false, error: e.message });
    }
  });

  router.post('/api/instruments/actifs/toggle', requireAuth, (req, res) => {
    try {
      const { symbol, provider, tf, label, tv, actif } = req.body || {};
      if (!symbol) return res.status(400).json({ success: false, error: 'symbol requis' });
      const instruments = actif === false
        ? InstrumentsActifs.retirerInstrument(symbol)
        : InstrumentsActifs.ajouterInstrument({ symbol, provider, tf, label, tv });
      res.json({ success: true, instruments });
    } catch (e) {
      res.status(400).json({ success: false, error: e.message });
    }
  });

  return router;
}

module.exports = { createInstrumentsRouter };
