'use strict';
/**
 * 5TRADE PRO V2.0 — Routeur Multi-Comptes (Lot 01).
 */
const express = require('express');

function createAccountsRouter({ requireAuth, listerComptes, creerCompte, mettreAJourCapital, supprimerCompte, pnlCompte }) {
  const router = express.Router();

  router.get('/api/accounts', requireAuth, async (req, res) => {
    try {
      const comptes = await listerComptes();
      res.json({ success: true, comptes });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.post('/api/accounts', requireAuth, async (req, res) => {
    try {
      const compte = await creerCompte(req.body);
      res.status(201).json({ success: true, compte });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  router.patch('/api/accounts/:id', requireAuth, async (req, res) => {
    try {
      const compte = await mettreAJourCapital(req.params.id, req.body.capital);
      res.json({ success: true, compte });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  router.delete('/api/accounts/:id', requireAuth, async (req, res) => {
    try {
      await supprimerCompte(req.params.id);
      res.json({ success: true });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  router.get('/api/accounts/:id/pnl', requireAuth, async (req, res) => {
    try {
      const stats = await pnlCompte(req.params.id);
      res.json({ success: true, stats });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  return router;
}

module.exports = { createAccountsRouter };
