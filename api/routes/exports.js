'use strict';
/**
 * 5TRADE PRO V2.0 — Routeur Exports & Analyse (Lot 01 & Lot 16).
 */
const express = require('express');

function createExportsRouter({ requireAuth, db, journalSignaux, analyse, genererRapportPDF, genererCSVEnrichi, genererCSVSignaux }) {
  const router = express.Router();

  router.get('/api/export/pdf', requireAuth, async (req, res) => {
    try {
      const trades = await db.listTrades();
      const html = genererRapportPDF({ trades, titre: req.query.titre || undefined });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="5trade-rapport.html"');
      res.send(html);
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.get('/api/export/csv', requireAuth, async (req, res) => {
    try {
      if (String(req.query.source || '').toLowerCase() === 'signaux') {
        const signaux = journalSignaux.lister({ limite: 100000 });
        const csv = genererCSVSignaux(signaux);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="5trade-signaux.csv"');
        return res.send(csv);
      }
      const trades = await db.listTrades();
      const csv = genererCSVEnrichi(trades);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="5trade-journal.csv"');
      res.send(csv);
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.get('/api/analyse', requireAuth, async (req, res) => {
    try {
      const r = await analyse.analyser({
        symbol: req.query.symbol, tf: req.query.tf, provider: req.query.provider,
        group: req.query.group, pas: req.query.pas, bougies: req.query.bougies,
        prudent: req.query.prudent,
        sources: req.query.sources ? String(req.query.sources).split(',').filter(Boolean) : undefined,
        regime: req.query.regime,
        regimeSma: req.query.regimeSma
      });
      res.json({ success: true, ...r });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
  });

  router.get('/api/export/analyse.csv', requireAuth, async (req, res) => {
    try {
      const r = await analyse.analyser({
        symbol: req.query.symbol, tf: req.query.tf, provider: req.query.provider,
        group: req.query.group, pas: req.query.pas, bougies: req.query.bougies
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition',
        `attachment; filename="5trade-analyse-${r.group}-${r.symbol}-${r.tf}.csv"`);
      res.send(analyse.versCsv(r));
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
  });

  return router;
}

module.exports = { createExportsRouter };
