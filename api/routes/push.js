'use strict';
/**
 * 5TRADE PRO V2.0 — Routeur Alertes Push Web / VAPID (Lot 01 & Lot 15).
 */
const express = require('express');

function createPushRouter({ requireAuth, alerts, vapidPret }) {
  const router = express.Router();

  router.get('/api/push/config', requireAuth, async (req, res) => {
    res.json({
      success: true,
      pret: vapidPret(),
      clePublique: process.env.VAPID_PUBLIC_KEY || null,
      abonnes: alerts.listerAbonnements().length
    });
  });

  router.post('/api/push/subscribe', requireAuth, async (req, res) => {
    try {
      alerts.ajouterAbonnement(req.body && req.body.subscription);
      res.json({ success: true, message: 'Abonnement push enregistré' });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  router.delete('/api/push/subscribe', requireAuth, async (req, res) => {
    try {
      if (req.body && req.body.endpoint) alerts.retirerAbonnement(req.body.endpoint);
      res.json({ success: true });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  return router;
}

module.exports = { createPushRouter };
