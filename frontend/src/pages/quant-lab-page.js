'use strict';
/**
 * 5TRADE PRO V2.0 — Quant Lab & Analytics Page (Lots 11 & 16).
 * Consomme GET /api/trades/quant-metrics, GET /api/modele, GET /api/strategies/profiles
 * et POST /api/backtest/walk-forward.
 */
(function (global) {
  function renderSvgCurve(e, points, { color = 'var(--ok)', fill = 'rgba(16,185,129,0.12)', title, unit = '', emptyText }) {
    if (!Array.isArray(points) || points.length < 2) {
      return e('div', { style: { padding: '18px 12px', borderRadius: 8, background: 'var(--panel2)', border: '1px solid var(--border)', fontSize: 12, color: 'var(--dim)' } },
        emptyText || 'Au moins 2 trades clôturés requis pour tracer la courbe.'
      );
    }
    const vals = points.map((p) => Number(typeof p === 'number' ? p : (p?.equity ?? p?.drawdownPct ?? p?.value ?? 0)));
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = max - min || 1;
    const W = 520;
    const H = 140;
    const padX = 10;
    const padY = 14;
    const coords = vals.map((v, idx) => {
      const x = padX + (idx / Math.max(1, vals.length - 1)) * (W - padX * 2);
      const y = H - padY - ((v - min) / span) * (H - padY * 2);
      return [x.toFixed(1), y.toFixed(1)];
    });
    const linePoints = coords.map(([x, y]) => `${x},${y}`).join(' ');
    const areaPoints = `${coords[0][0]},${H - padY} ${linePoints} ${coords[coords.length - 1][0]},${H - padY}`;
    return e('div', { style: { background: 'var(--panel2)', border: '1px solid var(--border)', borderRadius: 8, padding: 12 } },
      e('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, fontSize: 12 } },
        e('strong', { style: { color: 'var(--txt)' } }, title),
        e('span', { style: { color: 'var(--dim)' } }, `Min: ${min.toFixed(2)}${unit} · Max: ${max.toFixed(2)}${unit} · Dernier: ${vals[vals.length - 1].toFixed(2)}${unit}`)
      ),
      e('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height: 140, role: 'img', 'aria-label': title, style: { display: 'block' } },
        e('polygon', { points: areaPoints, fill }),
        e('polyline', { points: linePoints, fill: 'none', stroke: color, strokeWidth: 2, strokeLinejoin: 'round', strokeLinecap: 'round' })
      )
    );
  }

  const drawdownLabel = value => value === 'realized_close' ? 'selon l’ordre des clôtures' :
    value === 'estimated_entry_order' ? 'estimé : clôtures manquantes ou incohérentes' : 'base non confirmée';

  function SimulatedPerformance(e, data, error) {
    const fmtR = n => Number.isFinite(n) ? n + ' R' : 'Non calculable';
    const m = data?.global, mc = data?.monteCarlo;
    const aligned = mc?.ok === true && ['realized_close','estimated_entry_order'].includes(m?.drawdownBasis) && mc.drawdownBasis === m?.drawdownBasis && mc.drawdownReel === m?.maxDrawdownR;
    return e('section', { className: 'panel', 'aria-label': 'Performance des signaux simulés', style:{padding:18} },
      e('h3', null, 'Signaux simulés · Profit Factor, drawdown et Monte-Carlo'),
      e('p', {className:'research-muted'}, 'Registre distinct du journal de trades. Aucun ordre réel et aucune prévision de rendement.'),
      error ? e('p',{role:'status'},error) : !m ? e('p',{role:'status'},'Données indisponibles.') :
        e('div', {className:'research-metrics'},
          e('div',null,e('small',null,'Profit Factor'),e('strong',null,Number.isFinite(m.profitFactor)?String(m.profitFactor):
            m.sansPerte===true?'Sans perte observée':'Non calculable')),
          e('div',null,e('small',null,'Drawdown de référence'),e('strong',null,m.n?fmtR(m.maxDrawdownR):'Non calculable'),
            m.n>0&&e('small',null,drawdownLabel(m.drawdownBasis))),
          e('div',null,e('small',null,'Monte-Carlo'),
            aligned ? e('strong',null,'Médiane '+fmtR(mc.drawdownMedian)+' · 95e centile '+fmtR(mc.drawdown95)) :
              e('strong',null,mc?.ok===true?'Données incohérentes : simulation non affichée':mc?.raison||'Données insuffisantes'),
            aligned&&e('small',null,mc.iterations+' permutations · scénario de repli, pas une probabilité de perte future'))
        ));
  }


  const batchKey=x=>JSON.stringify([x.provider,x.symbol]);
  const batchLimit=8;
  function batchCatalogue(symbols){
    const unique=new Map();
    for(const x of Array.isArray(symbols)?symbols:[]){
      if(x&&typeof x.symbol==='string'&&x.symbol.trim()&&['deriv','binance','yahoo'].includes(x.provider))
        unique.set(batchKey(x),{symbol:x.symbol,provider:x.provider,label:x.label||x.name||x.symbol});
    }
    return [...unique.values()];
  }
  async function batchRequest(api,path,body){
    const r=await api(path,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const d=await r.json().catch(()=>({}));
    if(!r.ok||d.success===false)throw Error(d.error||('HTTP '+r.status));
    return d;
  }
  async function runInstrumentBatch(api,{instruments,strategyId,tf,source,count,sync},update=()=>{}){
    if(!Array.isArray(instruments)||!instruments.length||instruments.length>batchLimit||batchCatalogue(instruments).length!==instruments.length||!strategyId)
      throw Error('Sélection invalide : 1 à '+batchLimit+' instruments distincts et une fiche requis.');
    const rows=[];
    for(const item of instruments){
      const scope={symbol:item.symbol,provider:item.provider,tf};
      const row={...scope,status:'running'};
      update([...rows,row]);
      try{
        const d=await batchRequest(api,'/backtest/walk-forward/candidates?'+new URLSearchParams(scope));
        const p=d.candidats?.find(x=>x.id===strategyId);
        if(!p?.eligible||d.blocage){
          Object.assign(row,{status:'blocked',reason:d.blocage?.message||p?.motif||'Fiche non admissible sur cet instrument'});
        }else{
          const specialized=p.supplyDemand||p.srRetest;
          if(source==='archive'&&sync)await batchRequest(api,'/market/archive/sync',{...scope,nombre:count,multiTimeframe:!!specialized,...(!specialized?{strategyId}:{})});
          const report=await batchRequest(api,'/backtest/walk-forward'+(p.supplyDemand?'/supply-demand':p.srRetest?'/sr-retest':''),{
            ...scope,source,bougies:source==='archive'?count:800,pas:1,strategyIds:[strategyId],...(specialized?{strategyId}:{})
          });
          if(report.instrument?.symbol!==scope.symbol||report.instrument?.provider!==scope.provider||report.instrument?.timeframe!==scope.tf)
            throw Error('Identité du résultat différente de la sélection');
          Object.assign(row,{status:'done',report});
        }
      }catch(err){Object.assign(row,{status:'error',reason:err.message||'Calcul indisponible'});}
      rows.push({...row});update([...rows]);
    }
    return rows;
  }
  function InstrumentBatchPanel({api,exportProof,onBusy,locked}){
    const {useState,useEffect}=global.React,e=global.React.createElement;
    const [catalog,setCatalog]=useState([]),[keys,setKeys]=useState([]),[filter,setFilter]=useState(''),
      [provider,setProvider]=useState('all'),[tf,setTf]=useState('5m'),[source,setSource]=useState('archive'),
      [count,setCount]=useState('2400'),[sync,setSync]=useState(true),[strategy,setStrategy]=useState(''),
      [choices,setChoices]=useState([]),[rows,setRows]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),
      [loaded,setLoaded]=useState(false);
    useEffect(()=>{
      let current=true;
      batchRequest(api,'/market/symbols').then(d=>{if(current){setCatalog(batchCatalogue(d.symbols));setLoaded(true);}},err=>{if(current){setError(err.message);setLoaded(true);}});
      return ()=>{current=false;};
    },[api]);
    const picked=catalog.filter(x=>keys.includes(batchKey(x)));
    const first=picked[0],scope=first?new URLSearchParams({symbol:first.symbol,provider:first.provider,tf}).toString():'';
    useEffect(()=>{
      let current=true;
      setChoices([]);
      if(scope)batchRequest(api,'/backtest/walk-forward/candidates?'+scope).then(d=>{
        if(current)setChoices(Array.isArray(d.candidats)?d.candidats:[]);
      },err=>{if(current)setError(err.message);});
      return ()=>{current=false;};
    },[api,scope]);
    const visible=catalog.filter(x=>(provider==='all'||x.provider===provider)&&[x.symbol,x.label,x.provider].join(' ').toLowerCase().includes(filter.toLowerCase()));
    const run=async()=>{
      if(busy||locked||!picked.length||!choices.some(x=>x.id===strategy))return;
      setBusy(true);onBusy?.(true);setError('');setRows([]);
      try{await runInstrumentBatch(api,{instruments:picked,strategyId:strategy,tf,source,count:Number(count),sync},setRows);}
      catch(err){setError(err.message);}
      finally{setBusy(false);onBusy?.(false);}
    };
    const select=(value,onChange,options)=>e('select',{className:'inp',disabled:busy,value,onChange:ev=>onChange(ev.target.value)},...options.map(([v,label])=>e('option',{key:v,value:v},label)));
    const labels={running:'Calcul en cours',blocked:'Non admissible',error:'Erreur',done:'Recherche terminée'};
    return e('section',{className:'panel',style:{padding:18},'aria-label':'Qualification multi-instruments'},
      e('h3',null,'Qualification multi-instruments'),
      e('p',{className:'research-muted'},'Choisis jusqu’à '+batchLimit+' instruments du catalogue. Même fiche et unité de déclenchement, frais et résultat vérifiés séparément. Recherche uniquement.'),
      e('div',{style:{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))',gap:8}},
        e('label',null,'Rechercher un instrument',e('input',{className:'inp',disabled:busy,value:filter,placeholder:'XAUUSD, R_75…',onChange:ev=>setFilter(ev.target.value)})),
        e('label',null,'Fournisseur',select(provider,setProvider,[['all','Tous'],['deriv','Deriv'],['binance','Binance'],['yahoo','Yahoo']])),
        e('label',null,'Timeframe',select(tf,setTf,['1m','5m','15m','30m','1h','4h','1d'].map(x=>[x,x]))),
        e('label',null,'Source',select(source,setSource,[['archive','Archive locale'],['live','Fournisseur live']]))
      ),
      e('p',null,keys.length+'/'+batchLimit+' sélectionnés'),
      e('div',{style:{display:'flex',gap:8,flexWrap:'wrap'}},
        e('button',{type:'button',className:'btn ghost',disabled:busy||keys.length>=batchLimit||!visible.length,onClick:()=>setKeys(old=>[...new Set([...old,...visible.map(batchKey)])].slice(0,batchLimit))},'Sélectionner les résultats (max. '+batchLimit+')'),
        e('button',{type:'button',className:'btn ghost',disabled:busy||!keys.length,onClick:()=>setKeys([])},'Tout désélectionner')),
      e('div',{style:{maxHeight:220,overflowY:'auto',display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:8,margin:'12px 0'}},
        ...visible.map(x=>e('label',{key:batchKey(x),style:{display:'flex',gap:8,alignItems:'center'}},e('input',{type:'checkbox',checked:keys.includes(batchKey(x)),disabled:busy||(!keys.includes(batchKey(x))&&keys.length>=batchLimit),onChange:ev=>setKeys(old=>ev.target.checked?[...new Set([...old,batchKey(x)])].slice(0,batchLimit):old.filter(k=>k!==batchKey(x)))}),x.label+' · '+x.symbol+' ('+x.provider+')'))),
      !visible.length&&e('p',{role:'status'},loaded?'Aucun instrument correspondant.':'Chargement du catalogue…'),
      picked.length>0&&e('p',{className:'research-muted'},'Sélection : '+picked.map(x=>x.symbol+' ('+x.provider+')').join(' · ')),
      e('div',{style:{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))',gap:8}},
        e('label',null,'Ma stratégie enregistrée',select(strategy,setStrategy,[['','Choisir une fiche'],...choices.map(x=>[x.id,x.titre||x.id])])),
        source==='archive'&&e('label',null,'Profondeur par instrument',select(count,setCount,[['2400','2 400 bougies'],['5000','5 000 bougies'],['10000','10 000 bougies']])),
        source==='archive'&&e('label',null,e('input',{type:'checkbox',disabled:busy,checked:sync,onChange:ev=>setSync(ev.target.checked)}),' Synchroniser avant le test')),
      e('button',{type:'button',className:'btn primary',disabled:busy||locked||!picked.length||!choices.some(x=>x.id===strategy),onClick:run},busy?'Qualification en cours…':'Lancer les '+picked.length+' backtests'),
      error&&e('p',{role:'alert'},error),
      rows.length>0&&e('div',{className:'research-table-wrap'},e('table',{className:'research-table'},
        e('thead',null,e('tr',null,...['Instrument','Fournisseur','État','Trades OOS','Net R','PF','DD R','Preuve'].map(x=>e('th',{key:x},x)))),
        e('tbody',null,...rows.map(x=>{
          const m=x.report?.outOfSample||{},q=x.report?.qualificationRecherche;
          return e('tr',{key:batchKey(x)},e('td',null,x.symbol+' · '+x.tf),e('td',null,x.provider),
            e('td',null,labels[x.status],x.reason&&e('small',null,' · '+x.reason),q&&e('small',null,q.statut==='criteres_atteints'?' · Critères historiques atteints':' · Qualification non établie')),
            e('td',null,m.n??'—'),e('td',null,m.rTotal??'—'),e('td',null,m.profitFactor??'—'),e('td',null,m.maxDrawdownR??'—'),
            e('td',null,x.report&&e('button',{type:'button',className:'btn ghost sm',onClick:()=>exportProof(x.report,x.report.persistence?.id||x.symbol)},'JSON'),x.report&&e('small',null,x.report.persistence?.persisted?' · Enregistrée':' · Non confirmée')));
        }))))
    );
  }

  function QuantLabPage({ api }) {
    const React = global.React;
    const { useState, useEffect, useCallback } = React;
    const e = React.createElement;

    const [quant, setQuant] = useState(null);
    const [simulation, setSimulation] = useState(null);
    const [simulationError, setSimulationError] = useState('');
    const [modele, setModele] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    // Walk-Forward Backtest state
    const [wfSymbol, setWfSymbol] = useState('frxXAUUSD');
    const [wfProvider, setWfProvider] = useState('deriv');
    const [wfTf, setWfTf] = useState('5m');
    const [wfSource, setWfSource] = useState('live');
    const [wfStrategyId, setWfStrategyId] = useState('');
    const [wfRunning, setWfRunning] = useState(false);
    const [sdSettings, setSdSettings] = useState({});
    const [sdManual, setSdManual] = useState(false);
    const sdNumber = k => typeof sdSettings[k]==='string' && sdSettings[k].trim()!=='' ? Number(sdSettings[k].replace(',','.')) : NaN;
    const sdBound = (k, a, b, integer=false) => {
      const n=sdNumber(k);
      return Number.isFinite(n)&&n>=a&&n<=b&&(!integer||Number.isInteger(n));
    };
    const sdExits=['tp1','tp2','tp3'].map(sdNumber);
    const sdReady=sdBound('pivot',1,8,true)&&sdBound('baseAtrMax',.0001,2)&&sdBound('rejetMecheRatio',.0001,5)&&
      ['H4','H1','M15','M5'].includes(sdSettings.atrStopUT)&&['cloture','retest'].includes(sdSettings.modeEntree)&&
      (sdSettings.modeEntree!=='retest'||sdBound('seuilRetestAtr',0,1)&&sdBound('delaiRetestM5',1,12,true))&&
      ['tp1','tp2','tp3'].every(k=>sdBound(k,0,100,true))&&sdExits.reduce((a,b)=>a+b,0)===100&&sdExits[1]+sdExits[2]>0;
    const sdField = (key,label,choices) => {
      const props={className:'inp',disabled:wfRunning,value:sdSettings[key]||'',onChange:ev=>{
        const val=ev.target.value;
        setSdSettings(p=>({...p,[key]:val}));setWfError('');setWfResult(null);
      }};
      return e('label',{key,style:{display:'grid',gap:4}},label,choices
        ?e('select',props,e('option',{value:''},'Choisir'),...choices.map(x=>e('option',{key:x,value:x},x)))
        :e('input',{...props,inputMode:'decimal'}));
    };
    const [wfError, setWfError] = useState('');
    const [wfResult, setWfResult] = useState(null);
    const [wfCandidates, setWfCandidates] = useState(null);
    const [wfRefresh, setWfRefresh] = useState(0);
    const [wfSyncing, setWfSyncing] = useState(false);
    const [historyLength,setHistoryLength]=useState('2400');
    const [mtfLength,setMtfLength]=useState('2400');
    const historyCount=historyLength==='90d'?Math.max(1000,Math.ceil(90*86400000/({'5m':300000,'15m':900000,'1h':3600000,'4h':14400000}[wfTf]||900000))):Number(historyLength);
    const [wfSyncMsg, setWfSyncMsg] = useState('');
    const [qualifying, setQualifying] = useState(false);
    const [qualResults, setQualResults] = useState(null);
    const [loopRunning, setLoopRunning] = useState(false);
    const [loopResults, setLoopResults] = useState(null);
    const [proofHistory,setProofHistory]=useState(null);
    const [proofRefresh,setProofRefresh]=useState(0);
    const [batchBusy,setBatchBusy]=useState(false);
    const scope = wfSymbol.trim() ? new URLSearchParams({symbol:wfSymbol.trim(),provider:wfProvider,tf:wfTf}).toString() : '';
    const scoped = scope && wfCandidates?.scope === scope ? wfCandidates : null;
    const fiches = scoped?.list || [];
    const eligible = fiches.filter(p => p.eligible === true);
    const blocked = (scoped?.list || []).filter(p => p.eligible !== true);
    const selected = fiches.find(p => p.id === wfStrategyId);
    const proofScope=selected?.id||'';
    useEffect(()=>{
      let current=true;
      if(!proofScope){setProofHistory(null);return undefined;}
      setProofHistory({id:proofScope,loading:true});
      (async()=>{
        try{
          const r=await api('/backtest/research-proofs?'+new URLSearchParams({ficheId:proofScope}));
          const d=await r.json();
          if(!r.ok||!Array.isArray(d.proofs))throw Error(d.error||'Historique indisponible');
          if(current)setProofHistory({id:proofScope,rows:d.proofs});
        }catch(err){if(current)setProofHistory({id:proofScope,error:err.message});}
      })();
      return ()=>{current=false;};
    },[api,proofScope,proofRefresh]);
    const exportProof=(report,id)=>{
      const blob=new Blob([JSON.stringify(report,null,2)],{type:'application/json'});
      const url=URL.createObjectURL(blob),a=document.createElement('a');
      a.href=url;a.download='5trade-backtest-'+String(id).slice(0,12)+'.json';a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    };
    useEffect(() => {
      const ls = global.FiveTradeLiveStream;
      if (!ls || typeof ls.subscribe !== 'function') return undefined;
      return ls.subscribe((ev) => {
        if (['archive.synced', 'strategy.updated'].includes(ev?.type)) setWfRefresh(n => n + 1);
      });
    }, []);
    useEffect(() => {
      let current = true;
      if (!scope) setWfCandidates(null);
      if (!scope) return undefined;
      const timer = setTimeout(async () => {
        try {
          const r = await api('/backtest/walk-forward/candidates?' + scope);
          const d = await r.json();
          if (!r.ok || !Array.isArray(d.candidats)) throw new Error(d.error || 'Stratégies indisponibles.');
          if (current) setWfCandidates({scope,list:d.candidats,blocage:d.blocage || null});
        } catch (err) {
          if (current) setWfCandidates({scope,list:[],error:err.message || 'Stratégies indisponibles.'});
        }
      }, 200);
      return () => { current = false; clearTimeout(timer); };
    }, [api, scope, wfRefresh]);

    useEffect(() => {
      setWfError('');
      setWfResult(null);
    }, [scope]);

    const load = useCallback(async () => {
      setLoading(true);
      setError('');
      try {
        const [qRes, mRes, pRes] = await Promise.all([api('/trades/quant-metrics'), api('/modele'),
          Promise.resolve().then(()=>api('/performance',{cache:'no-store'})).catch(()=>null)]);
        const pData = pRes?.ok ? await pRes.json().catch(()=>null) : null;
        const pOk = pData?.success === true && pData.mode === 'signaux_simules' && pData.ordersExecuted === false;
        setSimulation(pOk?pData:null);
        setSimulationError(pOk?'':'Performance des signaux simulés indisponible.');
        const qData = await qRes.json().catch(() => ({}));
        const mData = await mRes.json().catch(() => ({}));
        if (!qRes.ok || qData.success === false) throw new Error(qData.error || 'Métriques quant indisponibles');
        setQuant(qData);
        setModele(mRes.ok && mData?.success ? mData : null);
      } catch (err) {
        setError(err.message || 'Erreur lors du chargement Quant Lab');
      } finally {
        setLoading(false);
      }
    }, [api]);

    useEffect(() => { load(); }, [load]);

    const runWalkForward = async (ev, regleRechercheId) => {
      ev.preventDefault();
      if (wfRunning||batchBusy) return;
      if (!selected) {
        setWfError('Choisissez une stratégie admissible pour ce marché et cette unité.');
        return;
      }
      if (!selected.eligible || scoped?.blocage || (selected.supplyDemand && sdManual && !sdReady)) return;
      setWfRunning(true);
      setWfError('');
      setWfResult(null);
      try {
        const r = await api('/backtest/walk-forward'+(selected.supplyDemand?'/supply-demand':selected.srRetest?'/sr-retest':''), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbol: wfSymbol.trim(),
            provider: wfProvider,
            tf: wfTf,
            source: wfSource,
            strategyIds: [selected.id],
            ...(regleRechercheId?{regleRechercheId}:{}),
            ...((selected.supplyDemand||selected.srRetest)?{strategyId:selected.id}:{}),
            ...(selected.supplyDemand&&sdManual?{reglages:{
              pivot:sdNumber('pivot'),baseAtrMax:sdNumber('baseAtrMax'),rejetMecheRatio:sdNumber('rejetMecheRatio'),
              atrStopUT:sdSettings.atrStopUT,modeEntree:sdSettings.modeEntree,seuilRetestAtr:sdNumber('seuilRetestAtr'),
              delaiRetestM5:sdNumber('delaiRetestM5'),sorties:sdExits}}:{}),
            bougies: wfSource === 'archive' ? Number(mtfLength) : 800,
            pas: 1
          })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.success === false) throw new Error(d.error || `Walk-forward refusé (HTTP ${r.status})`);
        setWfResult(d);
        if(d.persistence?.persisted)setProofRefresh(n=>n+1);
      } catch (err) {
        setWfError(err.message || 'Erreur lors du backtest walk-forward');
      } finally {
        setWfRunning(false);
      }
    };

    const syncArchive = async () => {
      if (wfSyncing || batchBusy || !wfSymbol.trim()) return;
      setWfSyncing(true);
      setWfSyncMsg('');
      setWfError('');
      try {
        const r = await api('/market/archive/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ symbol: wfSymbol.trim(), tf: wfTf, provider: wfProvider, nombre: selected?Number(mtfLength):historyCount, multiTimeframe: !!(selected?.supplyDemand || selected?.srRetest), ...(selected && !selected.supplyDemand && !selected.srRetest ? {strategyId:selected.id}: {}) })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.success === false) throw new Error(d.error || `Synchronisation refusée (HTTP ${r.status})`);
        setWfSource('archive');
        setWfResult(null);setQualResults(null);setLoopResults(null);
        setWfSyncMsg(`Archive synchronisée : ${d.obtenues} bougies (${d.jours} j)${d.pgSynced ? ' · PostgreSQL OK' : ''}${d.coverage ? ' · '+d.coverage.map(x=>x.timeframe+': '+x.count).join(' / ') : ''}`);
        if (d.qualification?.ok) setQualResults(d.qualification);
        setWfRefresh(n => n + 1);
      } catch (err) {
        setWfError(err.message || 'Erreur lors de la synchronisation archive');
      } finally {
        setWfSyncing(false);
      }
    };

    const runAutoQualify = async () => {
      if (qualifying || batchBusy || !wfSymbol.trim()) return;
      setQualifying(true);
      setWfError('');
      try {
        const r = await api('/strategies/qualify-all', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ symbol: wfSymbol.trim(), tf: wfTf, provider: wfProvider, nombre:historyCount, autoSync: true })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.success === false) throw new Error(d.error || `Qualification refusée (HTTP ${r.status})`);
        setQualResults(d);
        setWfRefresh(n => n + 1);
      } catch (err) {
        setWfError(err.message || 'Erreur lors de la qualification OOS');
      } finally {
        setQualifying(false);
      }
    };

    const runOosLoop = async () => {
      if (loopRunning || batchBusy || !wfSymbol.trim()) return;
      setLoopRunning(true);
      setWfError('');
      try {
        const r = await api('/backtest/oos-loop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ symbol: wfSymbol.trim(), tf: wfTf, provider: wfProvider, nombre:historyCount, autoSync: true })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.success === false) throw new Error(d.error || `Backtest Loop refusé (HTTP ${r.status})`);
        setLoopResults(d);
      } catch (err) {
        setWfError(err.message || 'Erreur lors du Backtest Loop OOS');
      } finally {
        setLoopRunning(false);
      }
    };

    const fmt = (v, suffix = '') => (v === null || v === undefined ? '— (données insuffisantes)' : `${v}${suffix}`);
    const metrics = quant?.metrics || {};
    const ledgers = quant?.ledgerCounts || {};
    const adherence = quant?.planAdherence || {};
    const overtrading = quant?.overtrading || {};

    const kpis = [
      ['Trades clôturés', metrics.tradeCount ?? 0],
      ['Win Rate', fmt(metrics.winRate, ' %')],
      ['Profit Factor', metrics.sansPerte===true?'Sans perte observée':fmt(metrics.profitFactor)],
      ['Expectancy', fmt(metrics.expectancy)],
      ['R moyen', fmt(metrics.averageR, ' R')],
      ['Drawdown max', fmt(metrics.maxDrawdownPct, ' %')],
      ['Sharpe Ratio', fmt(metrics.sharpeRatio)],
      ['Sortino Ratio', fmt(metrics.sortinoRatio)],
      ['Recovery Factor', fmt(metrics.recoveryFactor)],
      ['Série perdante max', metrics.maxLosingStreak ?? 0]
    ];

    const byMarketEntries = Object.entries(metrics.byMarket || {});
    const bySessionEntries = Object.entries(metrics.bySession || {});

    return e('div', { style: { display: 'grid', gap: 16 } },
      e('section', { className: 'panel', style: { padding: 18 } },
        e('div', { className: 'research-head' },
          e('div', null,
            e('div', { className: 'research-eyebrow' }, 'QUANT LAB V2 · BACKTEST & ANALYTICS'),
            e('h2', null, 'Métriques quantitatives & séparation des registres'),
            e('p', null, 'Aucune métrique n\'est fabriquée : tout ratio sans échantillon minimal ou sans perte réalisée reste explicitement null.')
          ),
          e('button', { type: 'button', className: 'btn ghost sm', disabled: loading, onClick: load },
            loading ? 'Chargement…' : 'Actualiser'
          )
        ),
        error && e('p', { role: 'alert', className: 'research-error', style: { marginTop: 10 } }, error)
      ),
      !loading && quant && e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Journal de trades · indicateurs calculés'),
        e('p', {className:'research-muted'}, 'Drawdown : '+drawdownLabel(metrics.drawdownBasis)+(Number.isFinite(metrics.initialCapital)?' · capital de référence du calcul : '+metrics.initialCapital+' (pas un solde courtier).':'.')),
        e('div', { className: 'research-metrics' },
          kpis.map(([label, val]) => e('div', { key: label },
            e('small', null, label),
            e('strong', null, String(val))
          ))
        )
      ),
      !loading && quant && e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Courbe d\'équité & Drawdown du journal'),
        e('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14 } },
          renderSvgCurve(e, metrics.equityCurve, {
            title: 'Courbe d\'équité (PnL cumulé)',
            color: 'var(--ok)',
            fill: 'rgba(16,185,129,0.12)',
            emptyText: 'Enregistrez au moins 2 trades clôturés pour tracer la courbe d\'équité.'
          }),
          renderSvgCurve(e, metrics.drawdownCurve, {
            title: 'Courbe de drawdown (%)',
            color: 'var(--bad)',
            fill: 'rgba(239,68,68,0.12)',
            unit: ' %',
            emptyText: 'Enregistrez au moins 2 trades clôturés pour tracer le drawdown.'
          })
        )
      ),
      !loading && SimulatedPerformance(e, simulation, simulationError),
      e(InstrumentBatchPanel,{api,exportProof,onBusy:v=>{setBatchBusy(v);if(!v)setProofRefresh(n=>n+1);},locked:wfRunning||wfSyncing||qualifying||loopRunning}),
      e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Qualification d’une stratégie enregistrée'),
        e('p', { className: 'research-muted', style: { marginTop: 0, marginBottom: 12, fontSize: 12 } },
          'Sélectionne une fiche de ta bibliothèque. Le Walk-Forward rejoue ses règles après frais sur des périodes distinctes. Les modèles intégrés sont testés à part. Aucun ordre ni activation.'
        ),
        e('form', { onSubmit: runWalkForward, style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, alignItems: 'end' } },
          e('label', { htmlFor: 'wf-symbol', style: { display: 'grid', gap: 4, fontSize: 12 } },
            'Instrument',
            e('input', { id: 'wf-symbol', name: 'wfSymbol', disabled: wfRunning, className: 'inp', value: wfSymbol, onChange: (ev) => setWfSymbol(ev.target.value) })
          ),
          e('label', { htmlFor: 'wf-provider', style: { display: 'grid', gap: 4, fontSize: 12 } },
            'Fournisseur',
            e('select', { id: 'wf-provider', name: 'wfProvider', disabled: wfRunning, className: 'inp', value: wfProvider, onChange: (ev) => setWfProvider(ev.target.value) },
              e('option', { value: 'deriv' }, 'deriv'),
              e('option', { value: 'yahoo' }, 'yahoo'),
              e('option', { value: 'binance' }, 'binance')
            )
          ),
          e('label', { htmlFor: 'wf-tf', style: { display: 'grid', gap: 4, fontSize: 12 } },
            'Timeframe',
            e('select', { id: 'wf-tf', name: 'wfTf', disabled: wfRunning, className: 'inp', value: wfTf, onChange: (ev) => setWfTf(ev.target.value) },
              ['5m', '15m', '1h', '4h'].map((t) => e('option', { key: t, value: t }, t))
            )
          ),
          e('label', { htmlFor: 'wf-source', style: { display: 'grid', gap: 4, fontSize: 12 } },
            'Source historique',
            e('select', { id: 'wf-source', name: 'wfSource', disabled: wfRunning, className: 'inp', value: wfSource, onChange: (ev) => { setWfSource(ev.target.value); setWfError(''); setWfResult(null); } },
              e('option', { value: 'archive' }, 'Archive locale'),
              e('option', { value: 'live' }, 'Fournisseur live')
            )
          ),
          e('label', { htmlFor: 'wf-strategy', style: { display: 'grid', gap: 4, fontSize: 12 } },
            'Ma stratégie enregistrée',
            e('select', { id: 'wf-strategy', name: 'wfStrategyId', className: 'inp', disabled: wfRunning || !fiches.length,
              value: selected?.id || '', onChange: (ev) => {
                const id=ev.target.value, choice=fiches.find(p=>p.id===id);
                setWfStrategyId(id); setWfError(''); setWfResult(null); setSdManual(false); setSdSettings({});
                if((choice?.supplyDemand||choice?.srRetest) && choice.instrument && (!choice.eligible || scoped?.blocage)){
                  setWfProvider('deriv');setWfTf('5m');setWfSymbol(choice.instrument);setWfSource('live');
                }
              } },
              e('option', { value: '' }, !scope?'Choisir un instrument':!scoped?'Chargement des fiches…':scoped.error?'Chargement impossible':fiches.length?'Choisir une stratégie':'Aucune stratégie enregistrée'),
              ...fiches.map(p => e('option', { key: p.id, value: p.id }, (p.titre || p.id) + (p.eligible ? '' : (p.supplyDemand||p.srRetest)&&p.instrument?' · test sur '+p.instrument+' M5':' · non admissible')))
            )
          ),
          selected?.srRetest && e('div',{className:'research-muted',style:{gridColumn:'1 / -1'}},
            e('strong',null,'Préparation automatique S/R Retest'),
            e('p',null,selected.preparation?.resume),
            e('p',null,'Rebond et cassure-retest en recherche. N’altère pas la fiche et ne déclenche ni alerte ni ordre. Step Index et Range Break ne sont pas encore couverts.')),
          selected && e('label',{style:{display:'grid',gap:4}},
            'Profondeur de l’archive de la fiche',e('select',{className:'inp',value:mtfLength,disabled:wfSyncing||wfRunning,onChange:ev=>{setMtfLength(ev.target.value);setWfResult(null);setWfSyncMsg('');setWfError('');}},
              e('option',{value:'2400'},'2 400 bougies'),
              e('option',{value:'5000'},'5 000 bougies'),
              e('option',{value:'10000'},'10 000 bougies')),
            e('small',null,wfSource==='archive'?'Synchroniser les unités déclarées avant le rejeu étendu.':'Flux live : 800 bougies ; synchroniser pour utiliser la profondeur choisie.')),
          selected?.supplyDemand && e('fieldset',{style:{gridColumn:'1 / -1',padding:10}},
            e('legend',null,'Préparation automatique Supply/Demand'),
            e('p',{className:'research-muted'},'Le système prépare une variante de recherche. Les hypothèses ci-dessous ne sont pas écrites dans ta fiche et ne s’appliquent ni aux alertes ni aux ordres.'),
            !sdManual&&e('p',null,selected.preparation?.resume),
            selected.rechercheExecutable && !sdManual && e('div',{className:'research-result'},
              e('strong',null,selected.rechercheExecutable.libelle),
              e('p',null,selected.rechercheExecutable.source.citation,' · ',
                e('a',{href:selected.rechercheExecutable.source.url,target:'_blank',rel:'noopener noreferrer'},'Voir la source')),
              e('button',{type:'button',className:'btn ghost',disabled:wfRunning||!selected.eligible||!!scoped?.blocage,
                onClick:ev=>runWalkForward(ev,selected.rechercheExecutable.id)},'Tester ce complément dans le Walk-Forward')),
            !selected.rechercheExecutable&&!sdManual&&e('p',{className:'research-muted'},
              selected.rechercheDiagnostic==='objectifs_contradictoires'
                ?'Deux compléments sourcés se contredisent : l’un indique une sortie intégrale au TP2, l’autre au TP3. Aucun n’est appliqué. Le rejeu standard reste disponible.'
                :selected.rechercheDiagnostic==='aucun_objectif_source'
                  ?'Aucune proposition d’objectif sourcée n’est enregistrée pour cette fiche. Le rejeu standard reste disponible.'
                  :'Aucun complément sourcé compatible. Seules les sorties intégrales au TP2 ou TP3, confirmées par la citation, sont reliées au rejeu de cette famille.'),
            e('button',{type:'button',className:'btn ghost',disabled:wfRunning,onClick:()=>{setSdManual(v=>!v);setWfResult(null);setWfError('');}},
              sdManual?'Revenir à la préparation automatique':'Personnaliser (facultatif)'),
            sdManual&&e('div',{style:{display:'grid',gap:8,gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))'}},
              sdField('pivot','Bougies par côté du pivot (1–8)'),
              sdField('baseAtrMax','Taille de base (ATR, 0–2)'),
              sdField('rejetMecheRatio','Ratio mèche/corps (0–5)'),
              sdField('atrStopUT','Unité ATR du stop',['H4','H1','M15','M5']),
              sdField('modeEntree','Déclenchement',['cloture','retest']),
              sdSettings.modeEntree==='retest'&&sdField('seuilRetestAtr','Tolérance du retest (0–1 ATR)'),
              sdSettings.modeEntree==='retest'&&sdField('delaiRetestM5','Délai du retest (1–12 M5)'),
              sdField('tp1','Part au TP1 (%)'),sdField('tp2','Part au TP2 (%)'),sdField('tp3','Part au TP3 (%)')),
            sdManual&&!sdReady&&e('p',{role:'status'},'Complète les champs applicables. Les trois parts doivent totaliser 100 %, avec une part au TP2 ou TP3.')),
          e('button', { type: 'submit', className: 'btn primary', disabled: batchBusy || wfRunning || selected?.eligible !== true || !!scoped?.blocage || (selected?.supplyDemand && sdManual && !sdReady) },
            wfRunning ? 'Calcul walk-forward…' : (selected?.srRetest||selected?.supplyDemand&&!sdManual)?'Lancer le Walk-Forward automatique':'Qualifier ma stratégie (Walk-Forward)'
          ),
          e('label',{style:{display:'grid',gap:4}},'Historique modèles intégrés',e('select',{className:'inp',value:historyLength,disabled:wfSyncing||wfRunning||qualifying||loopRunning,onChange:ev=>{setHistoryLength(ev.target.value);setQualResults(null);setLoopResults(null);setWfSyncMsg('');}},e('option',{value:'2400'},'2 400 bougies'),e('option',{value:'90d'},'90 jours continus cibles (1 000 minimum)'),e('option',{value:'50000'},'50 000 bougies maximum'))),
          e('button', { type: 'button', className: 'btn ghost', disabled: batchBusy || wfSyncing || wfRunning || !wfSymbol.trim(), onClick: syncArchive },
            wfSyncing ? 'Synchronisation…' : (selected?.supplyDemand||selected?.srRetest)?'Synchroniser M5/M15/H1/H4 ('+Number(mtfLength).toLocaleString('fr-FR')+')':(selected?'Synchroniser les unités de la fiche (':'Synchroniser l’archive (')+(selected?Number(mtfLength):historyCount).toLocaleString('fr-FR')+')'
          ),
          e('button', { type: 'button', className: 'btn ghost', disabled: batchBusy || qualifying || wfSyncing || !wfSymbol.trim(), onClick: runAutoQualify },
            qualifying ? 'Qualification OOS…' : 'Comparer les modèles intégrés (OOS)'
          ),
          e('button', { type: 'button', className: 'btn ghost', disabled: batchBusy || loopRunning || wfSyncing || !wfSymbol.trim(), onClick: runOosLoop },
            loopRunning ? 'Backtest Loop…' : 'Backtest Loop OOS (Vela)'
          )
        ),
        wfSyncMsg && e('p', { role: 'status', className: 'research-muted', style: { marginTop: 8, color: 'var(--green)' } }, wfSyncMsg),
        loopResults?.leaderboard?.length > 0 && e('div', { style: { marginTop: 12, padding: 12, borderRadius: 8, background: 'var(--panel2)', border: '1px solid var(--border)' } },
          e('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, fontSize: 12.5 } },
            e('strong', null, `Backtest Loop OOS · ${loopResults.testedVariants} variantes de modèles intégrés`),
            e('span', { style: { color: loopResults.qualifiedCount > 0 ? 'var(--green)' : 'var(--dim)' } }, `${loopResults.qualifiedCount} variante(s) aux critères historiques atteints`)
          ),
          e('p',{className:'research-muted'},'Historique obtenu : '+(loopResults.totalCandles??'inconnu')+' / '+(loopResults.requestedCandles??'inconnu')+' bougies · '+(Number.isFinite(loopResults.coverageDays)?loopResults.coverageDays.toFixed(1)+' jours calendaires':'durée inconnue')+' · sélection exploratoire, aucune publication.'),
          e('div', { className: 'research-table-wrap' },
            e('table', { className: 'research-table' },
              e('thead', null, e('tr', null, e('th', null, 'Modèle intégré'), e('th', null, 'Sortie'), e('th', null, 'Verdict'), e('th', null, 'Trades'), e('th', null, 'Net R'), e('th', null, 'PF'), e('th', null, 'DD'))),
              e('tbody', null, loopResults.leaderboard.map((r, idx) => e('tr', { key: `${r.strategyId}-${r.modeSortie}-${idx}` },
                e('td', null, e('strong', null, r.strategyId)),
                e('td', null, r.modeSortie),
                e('td', null, e('span', { style: { color: r.verdict === 'QUALIFIED' ? 'var(--green)' : '#f87171', fontWeight: 700 } }, r.verdict==='QUALIFIED'?'Critères atteints':'Critères non atteints')),
                e('td', null, r.trades),
                e('td', null, r.netR ?? '—'),
                e('td', null, r.profitFactor ?? '—'),
                e('td', null, r.drawdownR != null ? r.drawdownR + 'R' : '—')
              )))
            )
          )
        ),
        loopResults?.leaderboard?.some(r=>r.robustness) && e('section',{className:'research-panel'},
          e('h4',null,'Robustesse des variantes (recherche uniquement)'),
          e('p',{className:'research-muted'},'Monte Carlo par permutation : total historique inchangé. Bootstrap par blocs : scénarios conditionnels, pas une prévision. Stress : rejeu intégral avec coûts majorés.'),
          ...loopResults.leaderboard.filter(r=>r.robustness).map(r=>e('details',{key:r.strategyId+'-'+r.modeSortie},
            e('summary',null,r.strategyId+' · '+r.modeSortie),
            r.chronological && e('div',null,
              e('p',null,'Stabilité chronologique : '+r.chronological.positiveWindows+'/'+r.chronological.windows.length+' fenêtres positives · '+(r.chronological.sufficient?'échantillons minimaux atteints':'échantillons ou intégrité insuffisants')),
              e('p',{className:'research-muted'},r.chronological.caveat),
              ...r.chronological.windows.map((w,i)=>e('p',{key:w.sha256},'Fenêtre '+(i+1)+' · '+new Date(w.from).toISOString().slice(0,10)+' → '+new Date(w.to).toISOString().slice(0,10)+' · '+w.trades+' trades · Net R '+(Number.isFinite(w.netR)?w.netR.toFixed(3):'—')+' · interruptions '+w.interrupted+' · suspens '+w.unresolved))),
            e('p',null,r.robustness.monteCarlo.ok?'Monte Carlo DD P95 : '+r.robustness.monteCarlo.drawdown95+' R · '+r.robustness.monteCarlo.iterations+' permutations':r.robustness.monteCarlo.raison),
            e('p',null,r.robustness.bootstrap.ok?'Bootstrap : '+r.robustness.bootstrap.negativePathsPct+' % de trajectoires historiques rééchantillonnées négatives':r.robustness.bootstrap.reason),
            r.robustness.sensitivity && e('div',null,
              e('p',{className:'research-muted'},'Sensibilité du stop ATR autour de '+r.robustness.sensitivity.baseline+' ; aucune optimisation automatique.'),
              ...r.robustness.sensitivity.variants.map(s=>e('p',{key:s.stopAtr},'ATR ×'+s.stopAtr+' · '+s.trades+' trades · Net R '+(s.netR?.toFixed(3)??'—')+' · PF '+(s.profitFactor?.toFixed(3)??'—')))),
            e('div',{className:'research-table-wrap'},e('table',{className:'research-table'},
              e('thead',null,e('tr',null,...['Coût','Trades','Net R','PF','DD','Interrompus'].map(x=>e('th',{key:x},x)))),
              e('tbody',null,...r.robustness.stress.map(s=>e('tr',{key:s.factor},
                e('td',null,'×'+s.factor),e('td',null,s.trades),e('td',null,Number.isFinite(s.netR)?s.netR.toFixed(3):'—'),
                e('td',null,Number.isFinite(s.profitFactor)?s.profitFactor.toFixed(3):'—'),e('td',null,Number.isFinite(s.drawdownR)?s.drawdownR.toFixed(3)+' R':'—'),
                e('td',null,s.gapPositions+s.gapEntrees+s.suspens))))))))),
        loopResults?.quality && e('p',{className:'research-muted'},
          'Couverture : '+(loopResults.quality.requestedComplete?'nombre demandé atteint':loopResults.quality.missingRequested+' bougies manquantes par rapport à la demande')+
          ' · interruptions OOS : '+loopResults.quality.oosGapCount+' · coûts estimés avant OOS.'),
        loopResults?.robustnessRanking?.length>0 && e('section',{className:'research-panel'},
          e('h4',null,'Classement par robustesse historique'),
          e('p',{className:'research-muted'},'Ordre : contrôles historiques, critères OOS, fenêtres positives, stress réussis, drawdown P95 puis Net R. Aucune autorisation de publication.'),
          ...loopResults.robustnessRanking.map((r,i)=>e('details',{key:r.strategyId+'-'+r.modeSortie},
            e('summary',null,(i+1)+'. '+r.strategyId+' · '+r.modeSortie+' · '+(r.status==='HISTORICAL_CHECKS_PASSED'?'Contrôles historiques atteints':'Robustesse non établie')),
            e('p',null,'Stress réussis : '+r.stressPassed+'/3'),
            ...r.reasons.map((reason,j)=>e('p',{key:j,className:'research-muted'},reason))))),
        loopResults?.rolling?.length>0 && e('section',{className:'research-panel'},
          e('h4',null,'Walk-Forward : sélection sur entraînement'),
          e('p',{className:'research-muted'},'Sélection du mode de sortie par modèle, sur données antérieures uniquement. Aucun ordre ni validation prospective.'),
          ...loopResults.rolling.map(r=>e('details',{key:r.strategyId},
            e('summary',null,r.strategyId+' · '+r.folds.filter(f=>f.selected).length+'/'+r.folds.length+' fenêtres sélectionnées'),
            ...r.folds.map((f,i)=>e('p',{key:f.testHash},'Fenêtre '+(i+1)+' · '+new Date(f.testFrom).toISOString().slice(0,10)+' → '+new Date(f.testTo).toISOString().slice(0,10)+' · '+(f.selected??'aucun candidat admissible')+' · '+(f.validation?f.validation.trades+' trades, Net R '+(f.validation.netR?.toFixed(3)??'—'):'validation non exécutée')))))),
        qualResults?.results?.length > 0 && e('div', { style: { marginTop: 12, padding: 12, borderRadius: 8, background: 'var(--panel2)', border: '1px solid var(--border)' } },
          e('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, fontSize: 12.5 } },
            e('strong', null, `Modèles intégrés (OOS), pas tes fiches · ${qualResults.results[0]?.symbol} ${qualResults.results[0]?.tf}`),
            e('span', { style: { color: 'var(--dim)' } }, `${qualResults.results.filter(r => r.verdict === 'QUALIFIED').length} / ${qualResults.results.length} aux critères historiques atteints`)
          ),
          e('div', { style: { display: 'grid', gap: 6 } },
            qualResults.results.map((r) => e('div', {
              key: r.strategyId,
              style: { display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, padding: '6px 8px', borderRadius: 6, background: 'rgba(15,23,42,.45)', fontSize: 12 }
            },
              e('span', null, e('strong', null, r.strategyId), ' · ',
                e('span', { style: { color: r.verdict === 'QUALIFIED' ? 'var(--green)' : '#f87171', fontWeight: 700 } }, r.verdict==='QUALIFIED'?'Critères atteints':'Critères non atteints')
              ),
              e('span', { style: { color: 'var(--muted)' } },
                `Trades: ${r.trades} · Win: ${r.winRate != null ? (r.winRate * 100).toFixed(1) + '%' : '—'} · NetR: ${r.netR ?? '—'} · PF: ${r.profitFactor ?? '—'} · DD: ${r.drawdownR ?? '—'}R`
              )
            ))
          )
        ),
        !scope && e('p', {className:'research-muted'}, 'Saisissez un instrument.'),
        scope && !scoped && e('p', {role:'status',className:'research-muted'}, 'Vérification des stratégies pour ce marché…'),
        scoped?.error && e('div', {role:'alert',className:'research-error'}, scoped.error,' ',
          e('button',{type:'button',className:'btn ghost sm',onClick:()=>{setWfCandidates(null);setWfRefresh(n=>n+1);}},'Recharger les fiches')),
        scoped?.blocage && e('div',{role:'status',className:'research-muted'},scoped.blocage.message,' ',
          e('button',{type:'button',className:'btn ghost sm',onClick:()=>setWfRefresh(n=>n+1)},'Revérifier les coûts')),
        scoped && !scoped.error && !eligible.length && e('p',{className:'research-muted'}, fiches.some(p=>(p.supplyDemand||p.srRetest)&&p.instrument)
          ?'Aucune fiche testable dans ce périmètre. Sélectionne une fiche proposant un test M5 pour passer automatiquement sur son instrument et en M5.'
          :'Aucune stratégie testable sur cet instrument, ce fournisseur et cette unité.'),
        selected && !selected.eligible && e('p',{role:'status',className:'research-error'},
          (selected.titre||selected.id)+' ne peut pas être testée sur ce marché : '+(selected.motif||'contrat incomplet')),
        blocked.length>0 && e('details', {style:{marginTop:12},open:!eligible.length || undefined},
          e('summary', null, 'Fiches non admissibles (' + blocked.length + ')'),
          e('ul', null, ...blocked.map(p=>e('li',{key:p.id},e('strong',null,p.titre||p.id), ' : ' + (p.motif || 'contrat incomplet'))))),
        wfError && e('p', { role: 'alert', className: 'research-error', style: { marginTop: 10 } }, wfError),
        proofScope && proofHistory?.id===proofScope && e('details',{style:{marginTop:12}},
          e('summary',null,'Historique des preuves de recherche'),
          e('p',{className:'research-muted'},'Les 20 dernières preuves de cette fiche, tous instruments confondus. Résultats historiques uniquement, pas une autorisation de publication.'),
          e('button',{type:'button',className:'btn ghost sm',disabled:proofHistory.loading,onClick:()=>setProofRefresh(n=>n+1)},'Actualiser les preuves'),
          proofHistory.loading&&e('p',{role:'status'},'Chargement…'),
          proofHistory.error&&e('p',{role:'alert'},proofHistory.error),
          proofHistory.rows?.length===0&&e('p',null,'Aucune preuve enregistrée.'),
          ...(proofHistory.rows||[]).map(p=>{
            const r=p.payload;
            return e('div',{key:p.id,className:'research-result'},
              e('strong',null,(r.instrument?.symbol||'—')+' · '+(r.instrument?.timeframe||'—')+' · '+new Date(p.created_at).toLocaleString('fr-FR')),
              e('p',null,(r.mode==='fiche_exacte_recherche'?'Fiche exacte · ':'Variante de recherche · ')+(r.candidates?.[0]?.version||'Version inconnue')+' · '+(r.data?.count??0)+' bougies · '+(r.outOfSample?.n??0)+' trades clôturés'),
              e('p',null,r.qualificationRecherche?.statut==='criteres_atteints'?'Critères historiques atteints · recherche uniquement':'Qualification historique non établie'),
              e('button',{type:'button',className:'btn ghost sm',onClick:()=>exportProof(r,p.id)},'Exporter JSON'));
          })),
        wfResult && e('div', { style: { marginTop: 12, padding: 12, borderRadius: 8, background: 'var(--panel2)', border: '1px solid var(--border)', fontSize: 12 } },
          e('div', { style: { fontWeight: 700, marginBottom: 6, color: 'var(--ok)' } },
            `Walk-Forward terminé · ${wfResult.instrument?.symbol || wfSymbol} (${wfResult.instrument?.timeframe || wfTf}) · ${wfResult.data?.count || 0} bougies`
          ),
          e('div', { style: { color: 'var(--dim)' } }, wfResult.limite || 'Validation chronologique hors échantillon.'),
          wfResult.replayCoverage && e('p',null,'Rejeu : '+wfResult.replayCoverage.actual+'/'+wfResult.replayCoverage.requested+' bougies · pas '+wfResult.replayCoverage.pas+' · '+(wfResult.coverage?.validationCandles??0)+' bougies en fenêtres OOS · '+(wfResult.coverage?.unusedTail??0)+' en fin non testée'),
          wfResult.evidence && e('details',null,
            e('summary',null,'Preuves du rejeu versionné'),
            wfResult.persistence && e('p',null,wfResult.persistence.persisted?'Preuve enregistrée dans PostgreSQL · '+wfResult.persistence.id:'Preuve non enregistrée : '+wfResult.persistence.reason),
            e('p',null,'Historique : '+wfResult.data.count+'/'+(wfResult.data.requested??wfResult.replayCoverage?.requested??wfResult.data.count)+' bougies · entraînement '+(wfResult.evidence.train??wfResult.replayCoverage?.train??'—')+' · validation '+(wfResult.evidence.test??wfResult.replayCoverage?.test??'—')+' · cycles max '+(wfResult.evidence.maxFolds??wfResult.replayCoverage?.maxFolds??'—')),
            e('p',{style:{overflowWrap:'anywhere'}},'SHA-256 fiche : '+wfResult.evidence.ficheHash),
            wfResult.evidence.feeHash&&e('p',{style:{overflowWrap:'anywhere'}},'SHA-256 frais : '+wfResult.evidence.feeHash),
            ...(wfResult.dataMtf||[]).map(x=>e('p',{key:x.timeframe,style:{overflowWrap:'anywhere'}},x.timeframe+' · '+x.count+' bougies · SHA-256 '+x.sha256)),
            e('button',{type:'button',className:'btn',onClick:()=>{
              const blob=new Blob([JSON.stringify(wfResult,null,2)],{type:'application/json'});
              const url=URL.createObjectURL(blob),a=document.createElement('a');
              a.href=url;a.download='5trade-backtest-'+wfResult.data.sha256.slice(0,12)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
            }},'Exporter les preuves JSON')),
          wfResult.preparation&&e('div',null,wfResult.preparation.regle?'Complément testé : '+wfResult.preparation.regle.libelle+' · '+wfResult.preparation.regle.version:wfResult.preparation.origine==='reglages_explicites'?'Réglages personnalisés':'Préparation de recherche automatique : '+wfResult.preparation.origine),
          e('div',null,(wfResult.outOfSample?.n ?? 0)===0
            ? ((wfResult.folds||[]).some(f=>f.selected)?'Aucun trade clôturé sur les fenêtres de validation.':'Aucune fenêtre de validation lancée : aucun candidat retenu à l’entraînement.')
            : 'Hors échantillon : ' + wfResult.outOfSample.n + ' résultat(s) clôturé(s). ' +
              (Number.isFinite(wfResult.outOfSample.expectancyR) ? 'Espérance nette : ' + wfResult.outOfSample.expectancyR.toFixed(2) + ' R.' : 'Espérance non mesurable.')),
          wfResult.qualificationRecherche && e('div',{className:'research-result'},
            e('strong',null,wfResult.qualificationRecherche.statut==='criteres_atteints'
              ?(wfResult.mode==='variante_recherche'?'Critères atteints pour la variante · recherche uniquement':'Critères historiques atteints · recherche uniquement'):'Qualification historique non établie'),
            ...(wfResult.qualificationRecherche.motifs||[]).map(m=>e('p',{key:m},m))),
          Array.isArray(wfResult.candidates) && wfResult.candidates.length>0 && e('ul',{'aria-label':'Fiches réellement testées'},...wfResult.candidates.map(c=>{
            const name=eligible.find(p=>p.id===c.id)?.titre || c.id;
            const version=c.typeVersion==='variante_recherche'||wfResult.mode==='variante_recherche'?'Variante de recherche : '+c.version:c.version==='snapshot-non-publie'?'Copie figée non publiée (recherche uniquement)':
              c.version!=null?'Version enregistrée : '+c.version:'Version non fournie par ce résultat ; relancez le Walk-Forward';
            return e('li',{key:c.id},e('strong',null,name),' : '+version,
              c.etatVersion==='brouillon'&&' · Recherche, publication non autorisée',
              c.raisonVersion&&' · '+c.raisonVersion,
              c.sha256&&e('span',{title:c.sha256},' · Empreinte '+c.sha256.slice(0,12)));
          })),
          (wfResult.folds||[]).length>0 && e('section',{className:'research-panel'},
            e('h4',null,'Pourquoi le moteur retient ou refuse chaque entraînement'),
            e('p',{className:'research-muted'},'Fenêtres de validation exécutées : '+(wfResult.folds||[]).filter(f=>f.selected).length+'/'+wfResult.folds.length+' · Chaque entraînement doit atteindre le nombre minimal de trades et une espérance nette positive.'),
            ...wfResult.folds.map((f,i)=>e('details',{key:i,open:!f.selected},
              e('summary',null,'Fenêtre '+(i+1)+' : '+(f.selected?'Candidat retenu':'Aucun candidat retenu')),
              ...(f.training||[]).map(t=>e('div',{key:t.id,className:'research-result'},
                e('strong',null,(eligible.find(p=>p.id===t.id)?.titre||t.id)+' · '+(t.n??0)+' trades clôturés'),
                e('p',null,'Net R : '+(t.n?t.rTotal??'—':'—')+' · PF : '+(t.profitFactor??'—')+' · Espérance : '+(t.expectancyR??'—')+' R · DD : '+(t.n?t.maxDrawdownR??'—':'—')+' R'),
                e('p',null,(t.selectionReasons?.length?t.selectionReasons:[t.reason].filter(Boolean)).join(' · ')||'Voir les métriques de sélection'),
                t.diagnostic&&e('div',null,
                  e('p',null,'Clôtures analysées : '+t.diagnostic.evaluated+' · Candidats : '+t.diagnostic.candidates+' · Entrées exécutées en rejeu : '+t.diagnostic.entries+' · Refus à l’ouverture suivante : '+t.diagnostic.rejectedAtOpen+' · Doublons : '+t.diagnostic.duplicates),
                  t.diagnostic.openRejections&&e('p',null,'Refus à l’ouverture : stop franchi / risque invalide '+t.diagnostic.openRejections.invalidRisk+' · TP1 dépassé '+t.diagnostic.openRejections.pastFirstTarget+' · ratio inférieur à 2R '+t.diagnostic.openRejections.below2R),
                  ...Object.entries(t.diagnostic.byReason||{}).sort((a,b)=>b[1]-a[1]).map(([reason,n])=>e('p',{key:reason},reason+' : '+n+' clôtures'))))),
              e('p',null,f.reason||(f.validation?.n??0)+' résultat(s) hors échantillon.'))))
        )
      ),
      typeof global.StrategyResearchPanel==='function'&&e(global.StrategyResearchPanel,{
        key:'strategy-research:'+scope,api,symbol:wfSymbol.trim(),provider:wfProvider,tf:wfTf}),
      typeof global.PaperTicketPanel==='function'&&e(global.PaperTicketPanel,{
        key:'paper-ticket:'+scope,api,symbol:wfSymbol.trim(),provider:wfProvider,tf:wfTf}),
      typeof global.SupplyDemandResearchPanel==='function'&&e(global.SupplyDemandResearchPanel,{
        key:'supply-demand:'+scope,api,symbol:wfSymbol.trim(),provider:wfProvider}),
      typeof global.ObFiveReplayPanel==='function'&&e(global.ObFiveReplayPanel,{
        key:JSON.stringify([wfSymbol.trim(),wfProvider]),api,symbol:wfSymbol.trim(),provider:wfProvider}),
      !loading && quant && e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Séparation stricte des registres & discipline'),
        e('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 } },
          Object.entries(ledgers).map(([k, count]) => e('span', {
            key: k,
            className: 'badge',
            style: { background: 'var(--panel2)', color: 'var(--txt)', border: '1px solid var(--border)' }
          }, `${k} : ${count}`))
        ),
        e('div', { style: { display: 'grid', gap: 6, fontSize: 13, color: 'var(--txt)' } },
          e('div', null, `Respect du plan : ${adherence.adherencePct !== null && adherence.adherencePct !== undefined ? `${adherence.adherencePct} % (${adherence.evaluated} évalués)` : 'Non évalué (0 trade tagué)'}`),
          e('div', { style: { color: overtrading.overtradingDetected ? 'var(--bad)' : 'var(--ok)' } },
            overtrading.overtradingDetected
              ? `Alerte surtrading (${(overtrading.warnings || []).length} avertissement(s))`
              : 'Aucun signal de surtrading détecté sur les données enregistrées.'
          )
        )
      ),
      !loading && (byMarketEntries.length > 0 || bySessionEntries.length > 0) && e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Ventilation par marché et par session'),
        e('div', { className: 'research-table-wrap' },
          e('table', { className: 'research-table' },
            e('thead', null, e('tr', null, e('th', null, 'Segment'), e('th', null, 'Trades'), e('th', null, 'Gagnants'), e('th', null, 'PnL net'))),
            e('tbody', null, [
              ...byMarketEntries.map(([m, s]) => [`Marché · ${m}`, s]),
              ...bySessionEntries.map(([ses, s]) => [`Session · ${ses}`, s])
            ].map(([label, s]) => e('tr', { key: label },
              e('td', null, label),
              e('td', null, String(s.trades)),
              e('td', null, String(s.wins)),
              e('td', { style: { color: s.pnl >= 0 ? 'var(--ok)' : 'var(--bad)' } }, String(s.pnl))
            )))
          )
        )
      ),
      modele?.modele && e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, `Modèle statistique R attendu (v${modele.modele.version || '?'})`),
        e('p', { className: 'research-muted', style: { margin: 0 } },
          `Arbres : ${modele.modele.arbres ?? '—'} · Features mesurées : ${modele.modele.features ?? '—'}`
        )
      )
    );
  }

  global.QuantLabPage = QuantLabPage;
})(typeof window !== 'undefined' ? window : globalThis);
