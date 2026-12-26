'use strict';
(function(global){
 const derivVolatility=new Set(['R_10','R_25','R_50','R_75','R_100','1HZ100V']);
 const weeklyDataAvailable=(provider,symbol)=>provider==='binance'||provider==='deriv'&&derivVolatility.has(symbol);
 const fmt=t=>Number.isFinite(t)?new Date(t).toISOString().replace('T',' ').slice(0,16)+' UTC':'—';
 function depthEvidence(h){
  const closed=h.requestedBasis==='closed',total=h.total;
  const measured=closed?h.count:total;
  return {summary:measured+'/'+h.requested+' '+(closed?'clôtures W1 demandées':'barres W1 demandées')+' · '+(closed?'':h.count+' clôtures · ')+h.openWeeks+' en formation',missing:measured<h.requested};
 }
 function verifyPacket(d,symbol,provider){
  if(!d||d.success!==true||d.symbol!==symbol||d.provider!==provider||!weeklyDataAvailable(provider,symbol)||d.timeframe!=='1w'||
    d.engineSupported!==false||d.publicationAutorisee!==false||d.history?.qualification?.eligible!==false||
    d.history?.alignment!=='monday_00_utc'||!Array.isArray(d.candles)||!['closed','total'].includes(d.history.requestedBasis)||d.history.total!==d.candles.length||d.history.count+d.history.openWeeks!==d.history.total||d.history.requestedComplete!==!depthEvidence(d.history).missing)throw Error('Réponse hebdomadaire hors périmètre.');
  if(provider==='deriv'&&(d.history.derived!==true||d.history.nativeTimeframe!=='1d'||d.history.openWeekAvailable!==false||d.history.volumeAvailable!==false||d.history.requestedBasis!=='closed'||d.history.requested<1||d.history.requested>4||d.history.dailyCount!==d.history.count*7||d.history.weeks?.length!==d.history.count||!d.history.weeks.every(w=>w.dailyCount===7&&w.dailyDates?.length===7&&w.days?.length===7&&/^[a-f0-9]{64}$/.test(w.d1Sha256)&&/^[a-f0-9]{64}$/.test(w.calendarSha256))||!d.candles.every(b=>b.provider==='deriv'&&b.closed===true&&b.v===null)))throw Error('Preuves W1 dérivées hors périmètre.');
  return d;
 }
 function WeeklyNativePanel({api,symbol,provider,renderChart=null}){
  const React=global.React,{useState,useEffect,useRef}=React,e=React.createElement;
  const derived=provider==='deriv',providerLabel=derived?'Deriv dérivé D1':'Binance natif';
  const [source,setSource]=useState('live'),[count,setCount]=useState(derived?1:300),[state,setState]=useState(null),[error,setError]=useState(''),
   [busy,setBusy]=useState(false),[syncing,setSyncing]=useState(false),[refresh,setRefresh]=useState(0);
  const scope=JSON.stringify([symbol,provider,source,count]),scopeRef=useRef(scope);scopeRef.current=scope;
  const packet=state?.scope===scope?state.data:null,history=packet?.history;
  const token=useRef(null);
  useEffect(()=>{
   if(!symbol||!weeklyDataAvailable(provider,symbol))return undefined;
   const controller=new AbortController();
   const run=async()=>{
    if(token.current)return;token.current=controller;setBusy(true);setError('');
    try{
     const q=new URLSearchParams({symbol,provider,source,count:String(count),closedOnly:renderChart?'0':'1'});
     const res=await api('/market/weekly/candles?'+q,{signal:controller.signal});
     const d=await res.json();if(!res.ok)throw Error(d.error||'Données W1 indisponibles.');
     if(!controller.signal.aborted&&scopeRef.current===scope){
      const data=verifyPacket(d,symbol,provider);
      setState(old=>({scope,data:old?.scope===scope&&old.data?.history?.sha256===data.history.sha256&&old.data.pgSynced?
       {...data,pgSynced:true,history:{...data.history,segmentsRepares:old.data.history.segmentsRepares||[],repairEvidence:old.data.history.repairEvidence||[]}}:data}));
     }
    }catch(err){if(!controller.signal.aborted&&scopeRef.current===scope){setState(null);setError(err.message);}}
    finally{if(token.current===controller)token.current=null;if(!controller.signal.aborted&&scopeRef.current===scope)setBusy(false);}
   };
   run();const timer=renderChart&&source==='live'&&!derived?setInterval(run,60000):null;
   return ()=>{controller.abort();if(token.current===controller)token.current=null;if(timer)clearInterval(timer);};
  },[api,scope,refresh]);
  const alive=useRef(true);useEffect(()=>{alive.current=true;return ()=>{alive.current=false;};},[]);
  const sync=async()=>{
   if(syncing||busy||!symbol||!weeklyDataAvailable(provider,symbol))return;
   const prior=scope;setSyncing(true);setError('');
   try{
    const r=await api('/market/weekly/archive/sync',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({symbol,provider,count})});
    const data=await r.json();if(!r.ok)throw Error(data.error||'Synchronisation W1 refusée.');
    verifyPacket(data,symbol,provider);
    if(alive.current&&scopeRef.current===prior){setSource('archive');setState({scope:JSON.stringify([symbol,provider,'archive',count]),data});}
   }catch(err){if(alive.current&&scopeRef.current===prior)setError(err.message);}
   finally{if(alive.current)setSyncing(false);}
  };
  if(!weeklyDataAvailable(provider,symbol))return e('p',{role:'status'},'W1 indisponible pour cet instrument/fournisseur. Aucune substitution.');
  const last=packet?.candles?.at(-1),depth=history&&depthEvidence(history);
  return e('section',{className:'panel','aria-label':derived?'Observation hebdomadaire Deriv W1 dérivé':'Observation hebdomadaire Binance W1',style:{padding:14,minWidth:0,maxWidth:'100%',overflow:'hidden',boxSizing:'border-box'}},
   e('h3',{style:{marginTop:0}},'W1 · '+(derived?'Dérivé de sept D1 Deriv':'Données natives Binance')+' · '+symbol),
   derived&&e('p',{className:'research-muted'},'Dérivation non native : sept D1 clôturées, chaque jour attesté 24h/24. Maximum 4 semaines. Semaine actuelle non disponible, volume non fourni. Aucun POC/TPO ni qualification.'),
   e('p',{className:'research-muted'},'Semaine UTC : lundi 00:00 à dimanche 23:59:59.999. Lecture et archives de recherche uniquement. Le rejeu causal MTF, la qualification, les signaux et la surveillance W1 ne sont pas validés ; aucun ordre ni publication.'),
   e('div',{style:{display:'flex',flexWrap:'wrap',gap:8,alignItems:'end'}},
    e('label',null,'Source W1 ',e('select',{className:'fld','aria-label':'Source hebdomadaire W1',value:source,disabled:syncing,onChange:ev=>setSource(ev.target.value)},
     e('option',{value:'live'},providerLabel),e('option',{value:'archive'},'Archive PostgreSQL'))),
    e('label',null,'Profondeur W1 ',e('select',{className:'fld','aria-label':'Profondeur hebdomadaire W1',value:count,disabled:syncing,onChange:ev=>setCount(Number(ev.target.value))},
     ...(derived?[1,2,3,4]:[100,300,500,1000]).map(n=>e('option',{key:n,value:n},n+' semaines')))),
    e('button',{type:'button',className:'btn ghost sm',disabled:busy||syncing,onClick:()=>setRefresh(n=>n+1)},busy?'Lecture…':'Lire les données W1'),
    e('button',{type:'button',className:'btn ghost sm',disabled:busy||syncing,onClick:sync},syncing?'Synchronisation W1…':'Synchroniser l’archive W1')),
   error&&e('p',{role:'alert',className:'research-error'},error),
   history&&e('div',{'data-testid':'weekly-evidence',style:{marginTop:12,minWidth:0}},
    e('p',{role:'status'},depth.summary+' · '+(history.continuity?'Série continue':'Série incomplète')+' · '+(packet.pgSynced?'PostgreSQL vérifié':history.source)),
    e('p',null,'Période : '+fmt(history.first)+' → '+fmt(history.lastClose)+' · '+history.missingWeeks+' semaine(s) absente(s) de la série.'),
    depth.missing&&e('p',{className:'research-muted'},'La profondeur demandée n’est pas entièrement disponible. Aucune bougie supplémentaire n’a été fabriquée.'),
    e('p',{style:{overflowWrap:'anywhere'}},'Empreinte des clôtures SHA-256 : ',e('code',null,history.sha256)),
    history.repairEvidence?.length>0&&e('details',null,e('summary',null,'Réparations W1 : '+(history.segmentsRepares?.length||0)+' segment(s) intégralement réparé(s) et relu(s)'),...history.repairEvidence.map(g=>e('p',{key:g.from},fmt(g.from)+' → '+fmt(g.to)+' · '+g.count+'/'+g.expected+' téléchargées, '+g.verified+'/'+g.expected+' relues conformes · '+(g.complete?'réparation vérifiée':g.status==='partiel_verifie'?'partiel — semaines encore absentes ou hors fenêtre relue':g.status==='hors_fenetre_relue'?'hors fenêtre relue — non attesté':'non réparé')))),
    history.gaps?.length>0&&e('details',null,e('summary',null,'Intervalles manquants'),...history.gaps.slice(0,20).map(g=>e('p',{key:g.from},fmt(g.from)+' → '+fmt(g.to)+' · '+g.missing+' semaine(s)'))),
    derived&&e('details',null,e('summary',null,history.dailyCount+' D1 natives et '+history.dailyCount+' jours calendaires attestés'),...history.weeks.map(w=>e('div',{key:w.from},e('p',null,fmt(w.from)+' → '+fmt(w.to)+' · '+w.dailyCount+' D1 fermées'),e('p',{style:{overflowWrap:'anywhere'}},'SHA-256 D1 : '+w.d1Sha256),e('p',{style:{overflowWrap:'anywhere'}},'SHA-256 calendrier : '+w.calendarSha256)))),
    e('strong',null,'Qualification W1 : non disponible'),
    e('ul',null,...history.qualification.reasons.map(reason=>e('li',{key:reason},reason))),
    last&&e('p',null,(last.closed?'Dernière clôture':'Semaine en formation')+' · '+fmt(last.t)+' · O '+last.o+' · H '+last.h+' · L '+last.l+' · C '+last.c)),
   renderChart&&packet?.candles?.length?renderChart(packet.candles):null);
 }
 global.WeeklyNativePanel=WeeklyNativePanel;global.weeklyDataAvailable=weeklyDataAvailable;
 if(typeof module==='object'&&module.exports)module.exports={verifyPacket,fmt,depthEvidence,weeklyDataAvailable};
})(typeof window==='undefined'?globalThis:window);
