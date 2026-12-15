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
    const nombre = b.nombre ?? 2400;
    if(!Number.isInteger(nombre)||nombre<1000||nombre>50000)return res.status(400).json({success:false,error:'Nombre de bougies invalide (1000–50000)'});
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
        candles = await repo.read(symbol, tf, provider, { limite: nombre });
      }
      if (!candles.length) {
        try { candles = Historique.charger(provider, symbol, tf); } catch { candles = []; }
      }
      if (candles.length < (nombre===2400?1000:nombre) && b.autoSync !== false) {
        const meta = await Historique.telecharger({ symbol, tf, nombre: Math.min(50000,nombre+1), provider });
        if(meta.provider!==provider) throw Error('Historique hors fournisseur');
        candles = Historique.charger(meta.provider, symbol, tf)
          .filter((c) => c && c.closed === true && Number.isFinite(c.t) && c.t + Market.TF_MS[tf] <= Date.now());
      }
      const loop = runOosBacktestLoop({ provider, symbol, tf, candles, nombre });
      return res.status(loop.ok ? 200 : 422).json({ success: loop.ok, ...loop });
    } catch (e) {
      return res.status(500).json({ success: false, error: String(e?.message || e).slice(0, 200) });
    }
  });

  app.post('/api/strategies/qualify-all', auth, async (req, res) => {
    const b = req.body || {};
    const nombre = b.nombre ?? 2400;
    if(!Number.isInteger(nombre)||nombre<1000||nombre>50000)return res.status(400).json({success:false,error:'Nombre de bougies invalide (1000–50000)'});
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
        nombre,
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
    if (!Number.isFinite(nombre) || nombre < 200 || nombre > (b.multiTimeframe===true?10000:50000)) {
      return res.status(400).json({ success: false, error: 'Nombre de bougies hors limites (200–50000, MTF 10000 max)' });
    }

    if(b.multiTimeframe===true){
      if(provider!=='deriv'||tf!=='5m'||!require('../engine/supply-demand-walk-forward').scope.test(symbol))
        return res.status(422).json({success:false,error:'Synchronisation MTF : indice synthétique Deriv et M5 requis'});
      if(!DB.isPg())return res.status(503).json({success:false,error:'PostgreSQL requis pour les archives MTF'});
      try{
        const repo=Archive.repository();await repo.init();
        const asOf=Date.now(),step=Market.TF_MS['5m'];
        async function sync(unit,count){
          const meta=await Historique.telecharger({symbol,tf:unit,nombre:count,provider});
          if(meta.provider!==provider)throw Error('Historique hors fournisseur');
          const bars=Historique.charger(provider,symbol,unit).filter(b=>b.closed===true&&b.t+Market.TF_MS[unit]<=asOf);
          await repo.write(symbol,unit,provider,bars);
          return bars;
        }
        const prefix=require('../engine/fractal-trend-research').eligiblePrefix;
        const m5=prefix(await sync('5m',nombre+91),{step,asOf});
        const fenetre=m5.slice(60).slice(-nombre);
        if(nombre>2400&&fenetre.length<nombre)throw Error('M5 : archive incomplète '+fenetre.length+'/'+nombre);
        if(fenetre.length<800)throw Error('M5 : historique continu insuffisant');
        const start=fenetre[0].t,end=fenetre.at(-1).t+step;
        const coverage=[{timeframe:'5m',count:m5.length,first:m5[0].t,last:m5.at(-1).t+step}];
        for(const unit of ['4h','1h','15m']){
          const s=Market.TF_MS[unit],count=Math.ceil((asOf-start)/s)+101;
          if(count>10000)throw Error('Historique trop ancien : '+unit);
          await sync(unit,count);
          const rows=prefix(await repo.read(symbol,unit,provider,{limite:count,jusqua:end-s}),{step:s,asOf:end});
          if(rows.filter(x=>x.t+s<=start+step).length<20||end-(rows.at(-1)?.t+s)>=s)
            throw Error('Couverture '+unit+' insuffisante au début ou à la fin');
          coverage.push({timeframe:unit,count:rows.length,first:rows[0].t,last:rows.at(-1).t+s});
        }
        return res.json({success:true,provider,symbol,tf,obtenues:fenetre.length,jours:+((end-start)/86400000).toFixed(1),pgSynced:true,coverage});
      }catch(e){return res.status(422).json({success:false,error:String(e.message).slice(0,220)});}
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
          nombre:Math.max(1000,nombre),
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
