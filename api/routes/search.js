'use strict';
/**
 * 5TRADE PRO V2.0 — Routeur Export Journal & Recherche Plein-Texte (Lot 01 & Lot 16).
 */
const express = require('express');

function createSearchRouter({ requireAuth, db, exportUtil, searchUtil, loadAllStrategies }) {
  const router = express.Router();

  router.get('/api/trades/export', requireAuth, async (req, res) => {
    try {
      const format = String(req.query.format || 'csv').toLowerCase();
      const list = await db.listTrades();
      const stamp = new Date().toISOString().slice(0, 10);

      if (format === 'json') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="5trade-journal-${stamp}.json"`);
        return res.send(JSON.stringify(list, null, 2));
      }
      if (format !== 'csv') {
        return res.status(400).json({ error: '« format » doit être csv ou json' });
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="5trade-journal-${stamp}.csv"`);
      res.send('\uFEFF' + exportUtil.toCsv(list));
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.get('/api/search', requireAuth, async (req, res) => {
    try {
      const q = String(req.query.q || '').trim();
      if (!q) return res.status(400).json({ error: 'Paramètre « q » requis' });
      const limit = Math.min(parseInt(req.query.limit || '50', 10) || 50, 200);
      const all = await loadAllStrategies();
      const results = searchUtil.search(all, q, { limit });
      res.json({ success: true, query: q, count: results.length, results });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  return router;
}

module.exports = { createSearchRouter };
