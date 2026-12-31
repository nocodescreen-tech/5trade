'use strict';

const DB = require('../core/db');
const Historique = require('../sources/historique');
const Market = require('../sources/market');
const Archive = require('../data-engine/provider-candles');
const OHLCV=require('../data-engine/ohlcv-proof');
const EventBus = require('../core/event-bus');
const { runAutoQualification } = require('../strategy-engine/auto-qualifier');
const { runOosBacktestLoop } = require('../engine/oos-backtest-loop');

// Report only bounded, non-secret diagnostic fields. A vendor or database error
// is not automatically a gateway outage; never promote an unverified archive.
function archiveFailure(req,res,scope,phase,error){
  const message=String(error?.message||'');
  const vendorStatus=/^(?:Binance|Yahoo) (\d{3}) pour /.exec(message)?.[1];
  const providerCode=typeof error?.providerCode==='string'&&/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(error.providerCode)?error.providerCode:null;
  let status=503,code='ARCHIVE_INDISPONIBLE',detail='Synchronisation temporairement indisponible.';
  if(phase==='provider'){
    const network=/réseau|injoignable|délai dépassé|fetch failed|timeout|socket|Service Unavailable/i.test(message)||Number(vendorStatus)===429||Number(vendorStatus)>=500;
    if(['EROFS','ENOSPC','EACCES','EPERM','EDQUOT'].includes(error?.code)){
      code='ARCHIVE_STORAGE';detail='Stockage historique indisponible.';
    }else if(network){
      code='ARCHIVE_PROVIDER_TEMPORARY';detail='Le fournisseur historique ne répond pas actuellement.';
    }else if(/Aucune bougie reçue|Yahoo : aucune donnée/.test(message)){
      status=422;code='ARCHIVE_PROVIDER_EMPTY';detail='Aucune bougie historique clôturée reçue du fournisseur.';
    }else if(/OHLCV|contradictoire|hors bornes|non clôturée|Page historique|Pagination historique|Identité de réponse|Horodatage|valeur historique|Bougie Binance|Bougie Deriv/i.test(message)){
      status=422;code='ARCHIVE_PROVIDER_INVALID';detail='Données historiques non conformes : contrôle strict OHLCV, horodatage ou pagination refusé.';
    }else if(vendorStatus||providerCode){
      status=422;code='ARCHIVE_PROVIDER_REFUSED';detail='Le fournisseur a refusé la demande historique.';
    }else{
      code='ARCHIVE_PROVIDER_UNKNOWN';detail='Téléchargement historique non confirmé ; cause technique indéterminée.';
    }
  }else if(phase==='parity'||/Révision historique contradictoire|Doublon contradictoire/.test(message)){
    status=409;code='ARCHIVE_PARITY';detail='Archive et données fournisseur différentes : aucune qualification lancée.';
  }else if(phase==='postgres'){
    code='ARCHIVE_POSTGRES';detail='Écriture ou lecture PostgreSQL non confirmée.';
  }
  const requestId=typeof req.requestId==='string'?req.requestId:null;
  // The scope is already validated below; avoid exception messages with URLs,
  // credentials, provider bodies or filesystem paths in either log or response.
  console.warn(JSON.stringify({event:'archive_sync_failed',requestId,...scope,phase,code,status,...(vendorStatus?{vendorStatus:Number(vendorStatus)}:{}),...(providerCode?{providerCode}:{})}));
  return res.status(status).json({success:false,error:detail,code,requestId,scope,...(vendorStatus?{vendorStatus:Number(vendorStatus)}:{}),...(providerCode?{providerCode}:{})});
}

function registerArchiveSyncRoutes(app, { requireAuth, loadAllStrategies, saveStrategy, qualifyExact } = {}) {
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
      const {candles,synced,source}=await require('../strategy-engine/auto-qualifier').loadOrSyncCandles({symbol,tf,provider,nombre,autoSync:b.autoSync!==false});
      const loop = runOosBacktestLoop({ provider, symbol, tf, candles, nombre });
      return res.status(loop.ok ? 200 : 422).json({ success: loop.ok, ...loop, synced, archiveSource:source });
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
    if(tf==='1w')return res.status(422).json({success:false,error:'W1 : utiliser la synchronisation hebdomadaire dédiée dans Quant Lab, sans qualification.',publicationAutorisee:false});
    if (!Object.hasOwn(Market.TF_MS, tf)) {
      return res.status(400).json({ success: false, error: 'Unité de temps invalide : ' + tf });
    }
    if (!Historique.supporteHistorique(provider,tf)) return res.status(422).json({success:false,code:'ARCHIVE_UNIT_UNSUPPORTED',error:'Unité historique '+tf+' non prise en charge par '+provider+'. Aucun autre fournisseur ou timeframe ne sera substitué.'});
    if (!Number.isFinite(nombre) || nombre < 200 || nombre > (b.multiTimeframe===true?10000:50000)) {
      return res.status(400).json({ success: false, error: 'Nombre de bougies hors limites (200–50000, MTF 10000 max)' });
    }

    // Saved fiche: derive units from the same server-side engine as the replay.
    // A universal research card must not be rejected by the exact-live contract gate.
    const universal=b.researchEngine==='universal';
    if(b.researchEngine!==undefined&&(!universal||b.multiTimeframe===true||typeof b.strategyId!=='string'||typeof b.ficheSha256!=='string'))
      return res.status(400).json({success:false,error:'Mode de synchronisation recherche invalide.'});
    if(b.strategyId!==undefined&&b.multiTimeframe!==true){
      if(typeof b.strategyId!=='string'||!b.strategyId||b.strategyId.length>120||nombre<800||nombre>10000)
        return res.status(400).json({success:false,error:'Fiche et profondeur 800–10000 requises'});
      if(!DB.isPg())return res.status(503).json({success:false,error:'PostgreSQL requis pour les archives de la fiche'});
      try{
        const Signals=require('../engine/signals'), MTF=require('../strategy-engine/mtf-history');
        const docs=await loadAllStrategies(),doc=docs.find(d=>d.id===b.strategyId);
        let profiles,units;
        if(universal){
          const candidate=require('../engine/universal-walk-forward').decrire(doc,{symbol,provider,tf});
          if(!candidate?.eligible)throw Error(candidate?.motif||'Fiche non compilable en recherche universelle.');
          if(candidate.liaison.ficheSha256!==b.ficheSha256)return res.status(409).json({success:false,code:'RESEARCH_STRATEGY_CHANGED',error:'La fiche a changé : rechargez les candidats.'});
          units=candidate.requiredUnits.filter(unit=>unit!==tf);
        }else{
          const candidate=require('../strategy-engine/walk-forward-candidate').inspecter(doc,{symbol,provider,tf},Signals.profilDepuisStrategie);
          if(!candidate.ok)throw Error(candidate.motif);
          profiles=[{...candidate.profil,id:doc.id}];units=MTF.requiredUnits(profiles,tf);
        }
        const repo=Archive.repository();await repo.init();
        const Quality=require('../data-engine/quality'), Repair=require('../strategy-engine/history-repair');
        const asOf=Date.now(),step=Market.TF_MS[tf],calendar=new Map(),repairEvidence={};
        let sessionArchiveTask;const sessionArchive=()=>sessionArchiveTask??=require('../data-engine/deriv-session-archive').openForResearch(symbol,provider);
        async function sync(unit,count){
          const meta=await Historique.telecharger({symbol,tf:unit,nombre:count,provider});
          if(meta.provider!==provider)throw Error('Historique hors fournisseur');
          const bars=Historique.charger(provider,symbol,unit).filter(x=>x.closed===true&&Number.isFinite(x.t)&&x.t+Market.TF_MS[unit]<=asOf);
          const written=await repo.write(symbol,unit,provider,bars,asOf,{preserveRevisions:true});
          if(!written?.ok)throw Error('Écriture PostgreSQL non confirmée : '+unit);
          const result=await Repair.repair({repo,history:Historique,market:Market,quality:Quality,symbol,provider,tf:unit,limit:count,asOf,calendar,sessionArchive});
          repairEvidence[unit]=result.segmentsRepares;
          if(!result.ok)throw Object.assign(Error('Historique MTF non fiable : '+unit+' — '+(result.proof.reason||result.q.problemes.filter(x=>x.gravite==='critique').map(x=>x.detail).join(' ; '))),{historyQuality:{timeframe:unit,requested:count,count:result.rows.length,first:result.rows[0]?.t,last:result.rows.at(-1)?.t,fermeturesConfirmees:result.proof.receipts,trousReels:result.proof.trousReels,trousNonVerifies:result.proof.trousNonVerifies,segmentsRepares:result.segmentsRepares,etatSynchronisation:'incomplet'}});
          return result;
        }
        const baseSync=await sync(tf,nombre+1);
        const candles=universal?baseSync.rows.slice(-nombre):await repo.read(symbol,tf,provider,{limite:nombre,jusqua:asOf-step});
        if(candles.length<nombre)throw Error('Archive '+tf+' incomplète : '+candles.length+'/'+nombre);
        const end=candles.at(-1).t+step,start=candles[0].t;
        const coverage=[];
        const verifyCoverage=(unit,rows,result,requested)=>{
          const duration=Market.TF_MS[unit];
          const firstDecision=candles[49].t+step;
          const aligned=!['deriv','binance'].includes(provider)||rows.every(b=>b.t%duration===0);
          if(!aligned||!rows.length||end-(rows.at(-1).t+duration)>=duration|| (unit!==tf&&rows.filter(b=>b.t+duration<=firstDecision).length<20))throw Error('Couverture historique MTF insuffisante : '+unit);
          return {timeframe:unit,requested,count:rows.length,first:rows[0].t,last:rows.at(-1).t,ohlcvProof:OHLCV.fingerprint(rows,{symbol,provider,tf:unit,asOf:end}),fermeturesConfirmees:result.proof.receipts.filter(r=>r.from>=rows[0].t&&r.to<=rows.at(-1).t),segmentsRepares:result.segmentsRepares,etatSynchronisation:'verifie'};
        };
        if(universal)coverage.push(verifyCoverage(tf,candles,baseSync,nombre));
        const unitResults=await Promise.all(units.map(async unit=>{
          const duration=Market.TF_MS[unit];
          if(!duration)throw Error('Unité non supportée : '+unit);
          const count=Math.ceil((asOf-start)/duration)+301;
          if(count>50000)throw Error('Historique trop ancien : '+unit);
          const result=await sync(unit,count);
          return {unit,duration,result};
        }));
        if(universal){
          for(const {unit,duration,result} of unitResults){
            const limit=Math.ceil((end-start)/duration)+300;
            const rows=result.rows.filter(b=>b.t+duration<=end).slice(-limit);
            coverage.push(verifyCoverage(unit,rows,result,limit));
          }
        }
        if(universal)return res.json({success:true,symbol,provider,tf,obtenues:candles.length,pgSynced:true,jours:+((end-start)/86400000).toFixed(1),coverage,researchEngine:'universal',publicationAutorisee:false});
        const verified=await MTF.prepare({candles,profiles,symbol,tf,provider,archive:repo,market:Market,quality:Quality,signals:Signals,allowVerifiedClosures:true,calendar,repairEvidence,sessionArchive});
        let qualification=null;
        // Never promote the research replay by itself. Only the independent
        // operational evaluator may issue a formal proof; its gates remain intact.
        if(typeof qualifyExact==='function')try{const result=await qualifyExact({id:doc.id,symbol,provider,tf});qualification={attempted:true,qualified:result.qualified===true,id:result.id,reasons:result.reasons};}catch(e){qualification={attempted:true,qualified:false,reason:String(e.message).slice(0,220)};}
        return res.json({success:true,symbol,provider,tf,obtenues:candles.length,pgSynced:true,jours:+((end-start)/86400000).toFixed(1),
          coverage:[{...verified.dataBase,requested:nombre},...verified.dataMtf],qualification,publicationAutorisee:false});
      }catch(e){return res.status(422).json({success:false,error:String(e.message).slice(0,300),...(e.historyQuality?{historyQuality:e.historyQuality}:{})});}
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
          const written=await repo.write(symbol,unit,provider,bars);
          if(!written?.ok)throw Error('Écriture PostgreSQL non confirmée : '+unit);
          return repo.read(symbol,unit,provider,{limite:count,jusqua:asOf-Market.TF_MS[unit]});
        }
        const prefix=require('../engine/fractal-trend-research').eligiblePrefix;
        const m5=prefix(await sync('5m',nombre+91),{step,asOf});
        const fenetre=m5.slice(60).slice(-nombre);
        if(nombre>2400&&fenetre.length<nombre)throw Error('M5 : archive incomplète '+fenetre.length+'/'+nombre);
        if(fenetre.length<800)throw Error('M5 : historique continu insuffisant');
        const start=fenetre[0].t,end=fenetre.at(-1).t+step;
        const coverage=[{timeframe:'5m',count:m5.length,first:m5[0].t,last:m5.at(-1).t+step,ohlcvProof:OHLCV.fingerprint(m5,{symbol,provider,tf:'5m',asOf})}];
        const mtfResults=await Promise.all(['4h','1h','15m'].map(async unit=>{
          const s=Market.TF_MS[unit],count=Math.ceil((asOf-start)/s)+101;
          if(count>10000)throw Error('Historique trop ancien : '+unit);
          await sync(unit,count);
          const rows=prefix(await repo.read(symbol,unit,provider,{limite:count,jusqua:end-s}),{step:s,asOf:end});
          if(rows.filter(x=>x.t+s<=start+step).length<20||end-(rows.at(-1)?.t+s)>=s)
            throw Error('Couverture '+unit+' insuffisante au début ou à la fin');
          return {timeframe:unit,count:rows.length,first:rows[0].t,last:rows.at(-1).t+s,ohlcvProof:OHLCV.fingerprint(rows,{symbol,provider,tf:unit,asOf:end})};
        }));
        coverage.push(...mtfResults);
        return res.json({success:true,provider,symbol,tf,obtenues:fenetre.length,jours:+((end-start)/86400000).toFixed(1),pgSynced:true,coverage});
      }catch(e){return res.status(422).json({success:false,error:String(e.message).slice(0,220)});}
    }

    let phase='provider';
    const failureScope={symbol,provider,tf,requested:nombre};
    try {
      const meta = await Historique.telecharger({ symbol, tf, nombre, provider });
      if(meta.provider!==provider) throw Error('Historique hors fournisseur');
      const candles = Historique.charger(meta.provider, symbol, tf)
        .filter((c) => c && c.closed === true && Number.isFinite(c.t) && c.t + Market.TF_MS[tf] <= Date.now());

      let pgSynced = false;
      let ecrites = 0;
      const scope={symbol,provider:meta.provider,tf,asOf:Date.now()};
      const ohlcvProof=OHLCV.fingerprint(candles,scope);
      if(ohlcvProof.status!=='available')throw Error('Référence OHLCV invalide');
      let archiveParity={status:'unavailable',reason:'PostgreSQL non confirmé'};
      phase='postgres';
      if (DB.isPg()) {
        const repo = Archive.repository();
        await repo.init();
        const wr = await repo.write(symbol, tf, meta.provider, candles, scope.asOf, {preserveRevisions:true});
        pgSynced = !!wr.ok;
        ecrites = wr.ecrites || 0;
        if(!pgSynced)throw Error('Écriture PostgreSQL non confirmée');
        archiveParity=await OHLCV.compareArchiveWindow(candles,scope,repo);
        if(archiveParity.status!=='identical'){
          phase=archiveParity.status==='unavailable'?'postgres':'parity';
          throw Error('Correspondance entre archive et fournisseur non confirmée');
        }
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
        ohlcvProof,archiveParity,
        debut: meta.debut,
        fin: meta.fin,
        jours: meta.jours,
        qualification
      });
    } catch (e) {
      return archiveFailure(req,res,failureScope,phase,e);
    }
  });
}

module.exports = { registerArchiveSyncRoutes };
