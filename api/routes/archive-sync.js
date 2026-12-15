'use strict';

const DB = require('../core/db');
const Historique = require('../sources/historique');
const Market = require('../sources/market');
const Archive = require('../data-engine/provider-candles');
const EventBus = require('../core/event-bus');
const { runAutoQualification } = require('../strategy-engine/auto-qualifier');
const { runOosBacktestLoop } = require('../engine/oos-backtest-loop');

function registerArchiveSyncRoutes(app, { requireAuth, loadAllStrategies, saveStrategy } = {}) {
  if (!app || typeof app.post !== 'function') throw Error('Express app requis');
  const auth = typeof requireAuth === 'function' ? requireAuth : (_req, _res, next) => next();

  app.post('/api/backtest/oos-loop', auth, async (req, res) => {
    const b = req.body || {};
    const symbol = typeof b.symbol === 'string' ? b.symbol.trim() : 'frxXAUUSD';
    const tf = typeof b.tf === 'string' ? b.tf.trim() : '15m';
    const provider = typeof b.provider === 'string' ? b.provider.trim() : 'deriv';
    if (!symbol || !Object.hasOwn(Market.TF_MS, tf)) {
      return res.status(400).json({ success: false, error: 'Symbole et unité de temps valides requis' });
    }
    try {
      let candles = [];
      if (DB.isPg()) {
        const repo = Archive.repository();
        await repo.init();
        candles = await repo.read(symbol, tf, provider, { limite: 2400 });
      }
      if (!candles.length) {
        try { candles = Historique.charger(provider, symbol, tf); } catch { candles = []; }
      }
      if (candles.length < 1000 && b.autoSync !== false) {
        const meta = await Historique.telecharger({ symbol, tf, nombre: 2400, provider });
        if(meta.provider!==provider) throw Error('Historique hors fournisseur');
        candles = Historique.charger(meta.provider, symbol, tf)
          .filter((c) => c && c.closed === true && Number.isFinite(c.t) && c.t + Market.TF_MS[tf] <= Date.now());
      }
      const loop = runOosBacktestLoop({ provider, symbol, tf, candles });
      return res.status(loop.ok ? 200 : 422).json({ success: loop.ok, ...loop });
    } catch (e) {
      return res.status(500).json({ success: false, error: String(e?.message || e).slice(0, 200) });
    }
  });

  app.post('/api/strategies/qualify-all', auth, async (req, res) => {
    const b = req.body || {};
    const symbol = typeof b.symbol === 'string' ? b.symbol.trim() : 'frxXAUUSD';
    const tf = typeof b.tf === 'string' ? b.tf.trim() : '15m';
    const provider = typeof b.provider === 'string' ? b.provider.trim() : 'deriv';
    const autoSync = b.autoSync !== false;
    if (!symbol || !Object.hasOwn(Market.TF_MS, tf)) {
      return res.status(400).json({ success: false, error: 'Symbole et unité de temps valides requis' });
    }
    try {
      const evaluation = await runAutoQualification({
        provider,
        symbol,
        tf,
        autoSync,
        strategyIds: b.strategyIds,
        loadStrategies: loadAllStrategies,
        saveStrategy
      });
      return res.status(evaluation.ok ? 200 : 422).json({ success: evaluation.ok, ...evaluation });
    } catch (e) {
      return res.status(500).json({ success: false, error: String(e?.message || e).slice(0, 200) });
    }
  });

  app.post('/api/market/archive/sync', auth, async (req, res) => {
    const b = req.body || {};
    const symbol = typeof b.symbol === 'string' ? b.symbol.trim() : '';
    const tf = typeof b.tf === 'string' ? b.tf.trim() : '15m';
    const provider = typeof b.provider === 'string' ? b.provider.trim() : Historique.sourcePour(symbol);
    if(!['deriv','yahoo','binance'].includes(provider)) return res.status(400).json({success:false,error:'Fournisseur invalide'});
    const nombreRaw = Number(b.nombre ?? 2400);
    const nombre = Number.isInteger(nombreRaw) ? nombreRaw : Math.round(nombreRaw);

    if (!symbol || !/^[A-Za-z0-9_.=^/-]{1,80}$/.test(symbol)) {
      return res.status(400).json({ success: false, error: 'Symbole invalide' });
    }
    if (!Object.hasOwn(Market.TF_MS, tf)) {
      return res.status(400).json({ success: false, error: 'Unité de temps invalide : ' + tf });
    }
    if (!Number.isFinite(nombre) || nombre < 200 || nombre > 5000) {
      return res.status(400).json({ success: false, error: 'Nombre de bougies requis entre 200 et 5000' });
    }

    try {
      const meta = await Historique.telecharger({ symbol, tf, nombre, provider });
      if(meta.provider!==provider) throw Error('Historique hors fournisseur');
      const candles = Historique.charger(meta.provider, symbol, tf)
        .filter((c) => c && c.closed === true && Number.isFinite(c.t) && c.t + Market.TF_MS[tf] <= Date.now());

      let pgSynced = false;
      let ecrites = 0;
      if (DB.isPg()) {
        const repo = Archive.repository();
        await repo.init();
        const wr = await repo.write(symbol, tf, meta.provider, candles);
        pgSynced = !!wr.ok;
        ecrites = wr.ecrites || 0;
      }

      try {
        EventBus.publish(EventBus.EVENTS.ARCHIVE_SYNCED, {
          provider: meta.provider,
          symbol,
          tf,
          obtenues: candles.length,
          ecrites,
          pgSynced
        });
      } catch {}

      let qualification = null;
      if (candles.length >= 1000) {
        qualification = await runAutoQualification({
          provider: meta.provider,
          symbol,
          tf,
          candles,
          autoSync: false,
          loadStrategies: loadAllStrategies,
          saveStrategy
        }).catch(() => null);
      }

      return res.json({
        success: true,
        provider: meta.provider,
        symbol,
        tf,
        demandees: meta.demandees,
        obtenues: candles.length,
        ecrites,
        pgSynced,
        debut: meta.debut,
        fin: meta.fin,
        jours: meta.jours,
        qualification
      });
    } catch (e) {
      return res.status(502).json({ success: false, error: String(e?.message || e).slice(0, 200) });
    }
  });
}

module.exports = { registerArchiveSyncRoutes };
