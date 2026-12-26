'use strict';
(function(global){
 const ENDPOINT='/backtest/imported-research/market-sessions';
 const DAY=86400000;
 const MARKETS=[['frxEURUSD','EUR/USD'],['frxXAUUSD','XAU/USD']];
 const UNITS={'1m':60000,'5m':300000,'15m':900000,'30m':1800000,'1h':3600000,'2h':7200000,'4h':14400000,'8h':28800000,'1d':86400000};
 const KEYS=[['clotures','Bougies clôturées archivées'],['ouvertAttendu','Créneaux ouverts attendus'],
  ['absentesPendantOuverture','Bougies manquantes en séance'],['fermeturesConfirmees','Créneaux fermés selon Deriv'],
  ['absentesNonVerifiees','Absences sans preuve de séance'],['presentsHorsSeance','Bougies hors séance']];
 const dateStr=ms=>new Date(ms).toISOString().slice(0,10);
 function utcDay(s){
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return NaN;
  const n=Date.parse(s+'T00:00:00Z');
  return Number.isFinite(n)&&dateStr(n)===s?n:NaN;
 }
 function defaults(now=Date.now()){
  const today=Math.floor(now/DAY)*DAY;
  return {symbol:'frxEURUSD',tf:'5m',from:dateStr(today-5*DAY),to:dateStr(today)};
 }
 function scope(input,now=Date.now()){
  const from=utcDay(input?.from),to=utcDay(input?.to),today=Math.floor(now/DAY)*DAY;
  if(!MARKETS.some(([s])=>s===input?.symbol)||!Object.hasOwn(UNITS,input?.tf)||
    !Number.isFinite(from)||!Number.isFinite(to)||to>today||to-from<DAY||to-from>60*DAY||(to-from)/UNITS[input.tf]>50000)
   throw Error('Choisis de 1 à 60 jours UTC terminés, au plus 50 000 créneaux. La fin est exclue.');
  return {provider:'deriv',symbol:input.symbol,tf:input.tf,from:input.from,to:input.to};
 }
 function validMacro(macro,summary){
  if(macro==null)return true; // Older server or period outside the pilot.
  const counts=[macro.evaluated,macro.excluded,macro.unknown];
  return macro.mode==='source_officielle_partielle'&&macro.calendarComplete===false&&macro.researchOnly===true&&
   counts.every(n=>Number.isSafeInteger(n)&&n>=0)&&macro.evaluated+macro.excluded===summary.clotures&&
   Array.isArray(macro.restrictedAt)&&macro.restrictedAt.every((s,i,all)=>typeof s==='string'&&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)&&(!i||s>all[i-1]))&&
   macro.unknown+macro.restrictedAt.length===macro.evaluated;
 }
 async function load(api,input,sync=false,now=Date.now()){
  const body=scope(input,now),res=await (sync
    ?api(ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
    :api(ENDPOINT+'?'+new URLSearchParams(body)));
  let data;
  try{data=await res.json();}catch{throw Error('Diagnostic des séances indisponible.');}
  if(!res.ok||data?.success!==true)throw Error(data?.error||'Diagnostic des séances indisponible.');
  const r=data.result;
  if(!r||r.mode!=='diagnostic_structurel_sessions'||r.macroPointInTime!==false||
   r.qualification!==false||r.publication!==false||r.ordres!==false||
   Object.keys(body).some(k=>r[k]!==body[k])||
   !Array.isArray(r.perDay)||!Array.isArray(data.joursNonSynchronises)||
   !KEYS.every(([k])=>Number.isSafeInteger(r.summary?.[k])&&r.summary[k]>=0)||!validMacro(r.macroPilot,r.summary)||!validMacroAudit(r.macroObservationAudit,r.summary))
   throw Error('Réponse de diagnostic inattendue. Aucun résultat exploitable.');
  return {...data,scope:body};
 }
 function validMacroAudit(a,summary){
  if(a==null)return true;
  if(a.mode!=='observations_prospectives_bls'||a.calendarComplete!==false||a.researchOnly!==true||a.qualification!==false||
     a.publication!==false||a.ordres!==false||a.coverage?.source!=='bls-ics'||a.coverage?.calendarComplete!==false)return false;
  if(a.status==='indisponible')return typeof a.reason==='string'&&!Object.hasOwn(a,'restricted');
  if(!['partiel','aucune_observation'].includes(a.status)||!Array.isArray(a.restricted)||!Array.isArray(a.snapshots)||
    ![a.sessionVerified,a.sessionExcluded,a.observedDecisions,a.withoutRecentObservation,a.ambiguousDecisions,a.unknown].every(n=>Number.isSafeInteger(n)&&n>=0))return false;
  return a.sessionVerified+a.sessionExcluded===summary.clotures&&
   a.observedDecisions+a.withoutRecentObservation+a.ambiguousDecisions===a.sessionVerified&&
   a.restricted.length+a.unknown===a.sessionVerified&&a.restricted.length<=a.observedDecisions;
 }
 async function observeMacro(api){
  const r=await api(ENDPOINT+'/macro-observation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source:'bls'})});
  let data;try{data=await r.json()}catch{throw Error('Observation BLS non confirmée.');}
  if(!r.ok||data?.success!==true)throw Error(data?.error||'Observation BLS non confirmée.');
  if(data.calendarComplete!==false||data.qualification!==false||data.publication!==false||data.ordres!==false||
     data.coverage?.source!=='bls-ics'||data.coverage?.calendarComplete!==false||data.snapshot?.calendarComplete!==false||
     !Number.isSafeInteger(data.snapshot?.observedAt)||!/^[a-f0-9]{64}$/.test(data.snapshot?.bodySha256||'')||
     !Array.isArray(data.snapshot?.events)||data.snapshot.events.length!==data.snapshot.eventCount)
   throw Error('Observation BLS incompatible avec la recherche.');
  return data;
 }
 function months(now=Date.now()){
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit'}).formatToParts(now).map(x=>[x.type,x.value]));
  return [parts.year+'-'+parts.month,new Date(Date.UTC(+parts.year,+parts.month,1)).toISOString().slice(0,7)];
 }
 async function observeMonthly(api,month){
  const r=await api(ENDPOINT+'/macro-monthly-observation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({month})});
  let data;try{data=await r.json()}catch{throw Error('Observation mensuelle non confirmée.');}
  if(!r.ok||data?.success!==true)throw Error(data?.error||'Observation mensuelle non confirmée.');
  if(data.calendarComplete!==false||data.qualification!==false||data.publication!==false||data.ordres!==false||
     data.snapshot?.source!=='bls-monthly:'+month||data.snapshot?.month!==month||data.snapshot?.calendarComplete!==false||
     !Number.isSafeInteger(data.snapshot?.observedAt)||!/^[a-f0-9]{64}$/.test(data.snapshot?.bodySha256||'')||
     !Array.isArray(data.snapshot?.events)||data.snapshot.events.length!==data.snapshot.eventCount||
     data.comparison?.calendarComplete!==false||!Array.isArray(data.revisionEvents))throw Error('Preuve mensuelle incompatible.');
  return data;
 }
 function Panel({api,exportProof}){
  const {createElement:e,useState,useRef}=global.React;
  const [input,setInput]=useState(()=>defaults()),[mode,setMode]=useState(''),[error,setError]=useState(''),[report,setReport]=useState(null),[observation,setObservation]=useState(null);
  const [month,setMonth]=useState(()=>months()[1]),[monthly,setMonthly]=useState(null);
  const pending=useRef(false);
  const change=(k,v)=>{setInput(s=>({...s,[k]:v}));setReport(null);setError('');};
  const run=async sync=>{
   if(pending.current)return;pending.current=true;setMode(sync?'sync':'read');setError('');setReport(null);
   try{setReport(await load(api,input,sync));}catch(err){setError(err.message);}
   finally{pending.current=false;setMode('');}
  };
  const collect=async()=>{if(pending.current)return;pending.current=true;setMode('macro');setError('');setObservation(null);
   try{setObservation(await observeMacro(api));}catch(err){setError(err.message);}finally{pending.current=false;setMode('');}};
  const collectMonthly=async()=>{if(pending.current)return;pending.current=true;setMode('monthly');setError('');setMonthly(null);
   try{setMonthly(await observeMonthly(api,month));}catch(err){setError(err.message);}finally{pending.current=false;setMode('');}};
  const r=report?.result;
  const field=(k,label,choices)=>e('label',{style:{display:'grid',gap:5}},label,choices
   ?e('select',{className:'inp','aria-label':label,value:input[k],disabled:!!mode,onChange:ev=>change(k,ev.target.value)},...choices.map(([value,name])=>e('option',{key:value,value},name)))
   :e('input',{className:'inp',type:'date','aria-label':label,value:input[k],max:dateStr(Date.now()),disabled:!!mode,onChange:ev=>change(k,ev.target.value)}));
  const dayLabels={archive:'Séance archivée',absent:'Horaire absent',contradictoire:'Horaires contradictoires',non_verifie:'Horaire non vérifié',perime:'Horaire périmé, à revalider'};
  return e('section',{className:'panel',style:{padding:18},'aria-label':'Séances historiques Deriv','aria-busy':!!mode},
    e('h3',null,'Séances Forex et métaux · Deriv'),
    e('p',{className:'research-muted'},'Distingue une fermeture officielle d’une bougie manquante pendant une séance ouverte. Diagnostic uniquement : aucun test de rentabilité, aucune publication ni ordre.'),
    e('div',{style:{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(145px,1fr))',gap:9}},
     field('symbol','Instrument',MARKETS),field('tf','Unité',Object.keys(UNITS).map(tf=>[tf,tf.slice(-1).toUpperCase()+tf.slice(0,-1)])),
     field('from','Début UTC'),field('to','Fin UTC (date exclue)')),
    e('div',{style:{display:'flex',gap:8,flexWrap:'wrap',marginTop:12}},
      e('button',{type:'button',className:'btn ghost',disabled:!!mode,onClick:()=>run(false)},mode==='read'?'Lecture…':'Lire les archives'),
      e('button',{type:'button',className:'btn primary',disabled:!!mode,onClick:()=>run(true)},mode==='sync'?'Synchronisation…':'Synchroniser les horaires')),
    e('p',{className:'research-muted'},'La synchronisation télécharge au plus 7 nouvelles dates par clic et réutilise les reçus contrôlés depuis moins de 7 jours. Elle ne télécharge pas les bougies : le diagnostic utilise les archives Quant Lab, sur 60 jours UTC terminés maximum et 50 000 créneaux.'),
    e('button',{type:'button',className:'btn ghost',disabled:!!mode,onClick:collect},mode==='macro'?'Observation BLS…':'Observer le calendrier BLS maintenant'),
    e('p',{className:'research-muted'},'Collecte USD partielle (CPI, PPI, Employment Situation), bornée à 31 jours prospectifs; la même observation est réutilisée pendant 6 h. Une lecture actuelle ne renseigne pas le passé. Aucun calendrier EUR/BEA/Fed complet.'),
    observation&&e('div',null,e('p',{role:'status'},(observation.reused?'Observation existante réutilisée':'Observation enregistrée')+' · '+new Date(observation.snapshot.observedAt).toISOString()+' · '+observation.snapshot.eventCount+' événement(s) sélectionné(s) · calendrier incomplet.'),
      observation.snapshot.selectionStatus==='aucun_evenement_prospectif_confirme_dans_le_flux'&&e('p',{className:'research-muted'},'Aucun événement prospectif sélectionné dans cette réponse BLS. Cela ne prouve pas l’absence d’annonces.'),
      observation.snapshot.sourceSelectedEventBounds&&e('p',{className:'research-muted'},'Dernier événement sélectionné présent dans le flux complet : '+observation.snapshot.sourceSelectedEventBounds.last+' (UTC).'),
      e('small',{style:{overflowWrap:'anywhere'}},'SHA-256 source : '+observation.snapshot.bodySha256),
      e('ul',null,...observation.snapshot.events.map(ev=>e('li',{key:ev.id},ev.title+' · '+(ev.scheduledAt||'date non fournie')+' · '+ev.status)))),
    e('div',{style:{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}},
      e('label',null,'Mois de la liste officielle BLS ',e('select',{className:'inp',value:month,disabled:!!mode,onChange:ev=>{setMonth(ev.target.value);setMonthly(null);}},...months().map(m=>e('option',{key:m,value:m},m)))),
      e('button',{type:'button',className:'btn ghost',disabled:!!mode,onClick:collectMonthly},mode==='monthly'?'Observation mensuelle…':'Observer la liste mensuelle')),
    e('p',{className:'research-muted'},'Source HTML officielle distincte, mois courant ou suivant, 31 jours prospectifs maximum. Pas de couverture historique rétroactive ; un événement absent du flux ICS ou de la liste n’est pas une annulation.'),
    monthly&&e('div',null,e('p',{role:'status'},'Liste '+month+' · '+new Date(monthly.snapshot.observedAt).toISOString()+' · '+monthly.snapshot.eventCount+' événement(s) retenu(s) · recherche uniquement'),
      e('small',{style:{overflowWrap:'anywhere'}},'SHA-256 brut : '+monthly.snapshot.bodySha256),
      e('ul',null,...monthly.snapshot.events.map(ev=>e('li',{key:ev.id},ev.title+' · '+ev.referencePeriod+' · '+ev.scheduledAt))),
      e('p',null,'Comparaison ICS : '+monthly.comparison.status),
      e('ul',null,...(monthly.comparison.result||[]).map(x=>e('li',{key:x.monthlyId},x.family+' · '+x.status))),
      e('ul',null,...monthly.revisionEvents.map((x,i)=>e('li',{key:i},x.id+' · '+x.change))),
      exportProof&&e('button',{type:'button',className:'btn ghost sm',onClick:()=>exportProof(monthly,'bls-mensuel-'+month)},'Exporter la preuve mensuelle JSON')),
    error&&e('p',{role:'alert',className:'research-error'},error),
    r&&e('div',null,
      e('p',{role:'status'},r.couvertureVerifiee===true?'Couverture structurelle vérifiée.':'Couverture structurelle non établie.'),
      e('div',{className:'research-metrics'},...KEYS.map(([k,label])=>e('div',{key:k},e('small',null,label),e('strong',null,r.summary[k].toLocaleString('fr-FR'))))),
      typeof global.SessionBoundaryPanel==='function'&&e(global.SessionBoundaryPanel,{key:[r.historySha256,r.from,r.to,r.symbol,r.tf,...r.perDay.map(day=>day.sha256)].join('|'),api,result:r}),
      report.joursNonSynchronises.length>0&&e('details',null,e('summary',null,'Dates non synchronisées : '+report.joursNonSynchronises.length),e('ul',null,...report.joursNonSynchronises.map(date=>e('li',{key:date},date+' · '+(report.raisonsNonSynchronisees?.[date]||'Non confirmé'))))),
      r.perDay.length>0&&e('details',null,e('summary',null,'Consulter les jours contrôlés'),
       e('ul',null,...r.perDay.map(day=>e('li',{key:day.date},day.date+' · '+(dayLabels[day.etat]||'Horaire non vérifié')+
        (Number.isSafeInteger(day.absentesPendantOuverture)?' · '+day.absentesPendantOuverture+' manquante(s) en séance':'')+
        (day.presentsHorsSeance>0?' · '+day.presentsHorsSeance+' hors séance':'')+
        (day.receiptVersion?' · '+day.receiptVersion:'')+
        (Number.isFinite(day.lastObservedAt)?' · revalidé '+new Date(day.lastObservedAt).toISOString():'')+
        (Number.isFinite(day.expiresAt)?' · expiration '+new Date(day.expiresAt).toISOString():''))))),
      r.macroPilot&&e('details',null,e('summary',null,'Pilote documentaire : PPI américain du 15 décembre (non point-in-time)'),
        e('p',null,r.macroPilot.restrictedAt.length+' en fenêtre PPI · '+r.macroPilot.unknown+
          ' sans verdict macro · '+r.macroPilot.excluded+' écartées faute de séance couverte.'),
        e('p',null,'Clôtures réellement archivées. Un seul événement officiel, pas un calendrier complet.'),
        r.macroPilot.restrictedAt.length>0&&e('ul',null,...r.macroPilot.restrictedAt.map(at=>
          e('li',{key:at},at.slice(0,10)+' à '+at.slice(11,16)+' UTC')))),
      r.macroObservationAudit&&e('details',null,e('summary',null,'Observations prospectives BLS (recherche partielle)'),
       e('p',null,r.macroObservationAudit.reason),
       r.macroObservationAudit.status!=='indisponible'&&r.macroObservationAudit.snapshots?.some(s=>s.used&&s.selectionStatus==='aucun_evenement_prospectif_confirme_dans_le_flux')&&e('p',null,'Une réponse BLS utilisée ne contenait aucun événement choisi dans son horizon prospectif. Couverture non démontrée.'),
       r.macroObservationAudit.status!=='indisponible'&&e('p',null,r.macroObservationAudit.restricted.length+' clôture(s) restreinte(s) selon une observation déjà disponible · '+r.macroObservationAudit.unknown+' sans verdict macro complet · '+r.macroObservationAudit.withoutRecentObservation+' sans observation récente. Aucun feu vert.'),
       Array.isArray(r.macroObservationAudit.revisionEvents)&&r.macroObservationAudit.revisionEvents.length>0&&e('ul',null,...r.macroObservationAudit.revisionEvents.map((x,i)=>e('li',{key:i},x.id+' · '+x.change+' · '+new Date(x.observedAt).toISOString())))),
      e('p',{className:'research-muted'},'Les horaires sont observés après la séance, sans preuve point-in-time. Le calendrier macro historique reste distinct et n’est pas validé par ce diagnostic.'),
      exportProof&&e('button',{type:'button',className:'btn ghost sm',onClick:()=>exportProof(report,'seances-'+report.scope.symbol+'-'+report.scope.from)},'Exporter le diagnostic JSON')));
 }
 global.MarketSessionsPanel=Panel;
 if(typeof module!=='undefined')module.exports={defaults,scope,load,observeMacro,months,observeMonthly};
})(typeof window!=='undefined'?window:globalThis);
