'use strict';
/**
 * 5TRADE PRO V2.0 — Routeur Deriv Broker (Lot 01 & Lot 12).
 * Les ordres réels restent explicitement bloqués (HTTP 403).
 */
const express = require('express');
const { parseDemoTicket } = require('../deriv/demo-ticket');

function createDerivRouter({ requireAuth, derivBroker, limiteDerivLecture }) {
  const router = express.Router();

  router.get('/api/deriv/status', requireAuth, async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      const status = await derivBroker.obtenirStatut();
      res.json({ success: true, ...status });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  router.post('/api/deriv/config', requireAuth, async (req, res) => {
    try {
      const { appId, apiToken } = req.body || {};
      const effectiveAppId = (typeof appId === 'string' && appId.trim()) ? appId.trim() : (process.env.DERIV_APP_ID || '1089');
      if (effectiveAppId.length > 128 || typeof apiToken !== 'string' || !apiToken.trim() || apiToken.length > 8192) {
        return res.status(400).json({ success: false, error: 'App ID ou token API Deriv invalide' });
      }
      res.set('Cache-Control', 'no-store');
      const r = await derivBroker.enregistrer(effectiveAppId, apiToken.trim());
      if (!r.success) return res.status(400).json(r);
      res.json(r);
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  router.get('/api/deriv/portfolio', requireAuth, limiteDerivLecture, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const { mode } = req.query;
      if (mode !== undefined && mode !== 'demo' && mode !== 'real') {
        return res.status(400).json({ success: false, error: 'Type de compte invalide', ordersEnabled: false });
      }
      res.json(await (mode === undefined ? derivBroker.portefeuilleDemo() : derivBroker.portefeuilleCompte(mode)));
    } catch (e) {
      res.status(503).json({ success: false, error: String(e.message).slice(0, 200), ordersEnabled: false });
    }
  });

  router.post('/api/deriv/demo-preview', requireAuth, limiteDerivLecture, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const ticket = parseDemoTicket(req.body);
    if (!ticket) return res.status(400).json({ success: false, ordersEnabled: false, error: 'Vérifiez le marché, le sens, la durée et la mise entre 0,01 et 100.' });
    try {
      res.json(await derivBroker.propositionDemo(ticket, req.session?.token));
    } catch (e) {
      res.status(503).json({ success: false, ordersEnabled: false, error: e.code === 'DEMO_REQUIRED'
        ? 'Associez d’abord un compte Options Démo dans Broker Deriv.'
        : 'Aucune cotation Démo confirmée pour ce ticket. Rien n’a été envoyé comme ordre.' });
    }
  });

  router.post('/api/deriv/demo-confirm', requireAuth, limiteDerivLecture, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const input = req.body;
    const token = req.session?.token;
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) ||
        !input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 2 ||
        !Object.hasOwn(input, 'confirmationId') || !Object.hasOwn(input, 'maxPrice') ||
        typeof input.confirmationId !== 'string' || !/^[a-f0-9]{32}$/.test(input.confirmationId) ||
        typeof input.maxPrice !== 'number' || !Number.isFinite(input.maxPrice) || input.maxPrice <= 0 || input.maxPrice > 100) {
      return res.status(400).json({ success: false, mode: 'demo', status: 'not_sent' });
    }
    const result = await derivBroker.confirmerDerivDemo(token, input.confirmationId, input.maxPrice);
    res.status(result.success ? 200 : result.status === 'unknown' ? 502 : 409).json(result);
  });

  router.get('/api/deriv/balance', requireAuth, async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      const account = await derivBroker.rafraichirSolde();
      res.json({ success: true, account });
    } catch (e) {
      res.status(400).json({ success: false, error: e.message });
    }
  });

  router.post('/api/deriv/disconnect', requireAuth, async (req, res) => {
    try {
      const r = await derivBroker.deconnecter();
      res.json(r);
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  router.post('/api/deriv/trade', requireAuth, (req, res) =>
    res.status(403).json({ success: false, ordersEnabled: false, error: 'Exécution courtier désactivée' })
  );

  return router;
}

module.exports = { createDerivRouter };
