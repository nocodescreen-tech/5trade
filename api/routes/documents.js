'use strict';
/**
 * 5TRADE PRO V2.0 — Routeur Forums, Knowledge (list/delete) & Documents (Lot 01).
 */
const express = require('express');
const fs = require('node:fs').promises;
const path = require('node:path');

function createDocumentsRouter({ requireAuth, db, loadAllStrategies, forumSources, knowledgeBaseDir, documentsDir }) {
  const router = express.Router();

  router.get('/api/forums', (req, res) => {
    res.json({ success: true, forums: Object.keys(forumSources) });
  });

  router.get('/api/knowledge', requireAuth, async (req, res) => {
    try {
      const strategies = await loadAllStrategies();
      res.json({ success: true, strategies, count: strategies.length });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  router.delete('/api/knowledge/:id', requireAuth, async (req, res) => {
    try {
      await db.removeStrategyRecord(req.params.id);
      await fs.unlink(path.join(knowledgeBaseDir, `${req.params.id}.json`)).catch(() => {});
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  router.get('/api/documents', requireAuth, async (req, res) => {
    try {
      const files = await fs.readdir(documentsDir).catch(() => []);
      const documents = [];
      for (const f of files) {
        const st = await fs.stat(path.join(documentsDir, f));
        documents.push({
          name: f,
          size: st.size,
          uploadDate: st.birthtime,
          type: path.extname(f).toLowerCase()
        });
      }
      res.json({ success: true, documents });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  router.delete('/api/documents/:filename', requireAuth, async (req, res) => {
    try {
      const cible = path.resolve(documentsDir, req.params.filename);
      const racine = path.resolve(documentsDir) + path.sep;
      if (!cible.startsWith(racine)) {
        return res.status(400).json({ error: 'Nom de fichier invalide.' });
      }
      await fs.unlink(cible);
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  return router;
}

module.exports = { createDocumentsRouter };
