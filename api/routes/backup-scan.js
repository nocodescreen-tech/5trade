'use strict';
/**
 * 5TRADE PRO V2.0 — Routeur Sauvegarde R2 & Scan Marchés (Lot 01 & Lot 13).
 */
const express = require('express');
const InstrumentsActifs = require('../core/instruments-actifs');

function createBackupScanRouter({
  requireAuth,
  backup,
  scan,
  audit,
  market,
  signals,
  decisionEngine,
  confluencesLive,
  filtreCalendrier,
  loadAllStrategies, loadPatternState
}) {
  const router = express.Router();

  router.get('/api/sauvegarde', requireAuth, (req, res) => res.json(backup.etat()));

  router.post('/api/sauvegarde', requireAuth, async (req, res) => {
    const acteur = (req.session && req.session.user) || 'anonyme';
    audit.enregistrer({ acteur, action: 'sauvegarde', cible: 'r2', ip: req.ip }).catch(() => {});
    try {
      res.json(await backup.sauvegarder());
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.get('/api/scan', requireAuth, (req, res) => {
    const automatique = req.query?.source === 'automatique';
    if (automatique) res.set('Cache-Control','no-store');
    return res.json(automatique ? scan.dernierScan({ automatique: true }) : scan.dernierScan());
  });

  router.post('/api/scan', requireAuth, async (req, res) => {
    try {
      const tf = String((req.body && req.body.tf) || '15m');
      const demandees = (() => {
        const brut = req.body && (req.body.strategies || req.body.strategie);
        if (Array.isArray(brut)) return brut.map(x => String(x).trim()).filter(Boolean);
        if (typeof brut === 'string') return brut.split(',').map(x => x.trim()).filter(Boolean);
        return [];
      })();

      const profils = [];
      const inconnues = [];
      const nonExecutables = [];
      if (demandees.length) {
        const docs = await loadAllStrategies();
        const parId = new Map((docs || []).map(d => [d.id, d]));
        for (const id of demandees) {
          const doc = parId.get(id);
          if (!doc) { inconnues.push(id); continue; }
          const profil=require('../strategy-engine/monitoring-profile').profilDeclare(doc,signals.profilDepuisStrategie);
          if (doc.actif === false || profil.executable === false || profil.partiel || profil.reglesEcartees?.length || profil.filtresEcartes?.length) {
            nonExecutables.push(id);
            continue;
          }
          profils.push(profil);
        }
        const strict = req.body && req.body.strict !== false;
        if (strict && (inconnues.length || nonExecutables.length)) {
          return res.status(inconnues.length ? 404 : 422).json({
            success: false,
            error: `Sélection de stratégies incomplète : ${[
              inconnues.length ? `introuvable(s) [${inconnues.join(', ')}]` : null,
              nonExecutables.length ? `non-exécutable(s) [${nonExecutables.join(', ')}]` : null
            ].filter(Boolean).join(' · ')}`,
            inconnues,
            nonExecutables,
            evaluees: profils.map(p => p.id)
          });
        }
        if (!profils.length) {
          return res.status(inconnues.length ? 404 : 409).json({
            success: false,
            error: inconnues.length
              ? `Stratégie(s) introuvable(s) : ${inconnues.join(', ')}`
              : `Aucune stratégie exécutable : ${demandees.join(', ')}`,
            inconnues,
            nonExecutables
          });
        }
      }

      const symbolesDemandes = req.body && req.body.symboles;
      const symbolesAutorises = Array.isArray(symbolesDemandes)
        ? symbolesDemandes
        : InstrumentsActifs.obtenirActifs();

      if (!symbolesAutorises.length) {
        return res.json({
          success: true, at: Date.now(), tf, marches: 0, signaux: [],
          erreurs: ['Aucun instrument actif : activez au moins un instrument depuis le catalogue.'],
          dureeMs: 0, strategiesEvaluees: profils.map(p => p.titre || p.id),
          inconnues, nonExecutables
        });
      }

      const MarketPolicy=require('../engine/signal-policy');
      const allowed=InstrumentsActifs.obtenirActifs();
      const requested=symbolesAutorises.flatMap(x=>typeof x==='string'?allowed.filter(a=>a.symbol===x):MarketPolicy.activeMatch(x,allowed)?[x]:[]);
      const r = await scan.scanComplet({
        market,
        signals,
        decisionEngine,
        confluencesLive,
        tf,
        // Un scan manuel sans sélection reste un diagnostic de marché explicite.
        // Les sélections personnalisées ne peuvent jamais basculer en générique.
        strategies: demandees.length ? profils : null,
        mode: scan.MODES_SCAN.TRADING_AUTORISE,
        radarRecherche: process.env.RADAR_RECHERCHE !== '0',
        calendar:filtreCalendrier,loadPatternState,
        symbolesAutorises:requested
      });
      res.json({
        success: true, ...r,
        strategiesEvaluees: profils.map(p => p.titre || p.id),
        inconnues, nonExecutables
      });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  return router;
}

module.exports = { createBackupScanRouter };
