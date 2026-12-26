'use strict';
(function(global){
 const ENDPOINT='/backtest/imported-research/market-sessions/boundary-evidence',DAY=86400000,STEP=60000;
 const SHA=/^[a-f0-9]{64}$/;
 const iso=t=>Number.isSafeInteger(t)?new Date(t).toISOString().replace('T',' ').replace('.000Z',' UTC'):'—';
 const dateOf=t=>new Date(t).toISOString().slice(0,10);
 const safeFlags=x=>x?.qualification===false&&x.publication===false&&x.ordres===false&&x.conventionAttested===false&&x.exemptsCoverage===false;
 const sameScope=(a,b)=>!!a&&!!b&&['provider','symbol','tf','step','t'].every(k=>a[k]===b[k]);
 function validCandidate(d,r){
  if(!d||!safeFlags(d)||d.volumeAvailable!==false||!d.scope||d.scope.provider!=='deriv'||d.scope.provider!==r.provider||d.scope.symbol!==r.symbol||d.scope.tf!==r.tf||!Number.isSafeInteger(d.scope.step)||d.scope.step<STEP||!Number.isSafeInteger(d.scope.t)||d.scope.t<=0||!Number.isFinite(new Date(d.scope.t).getTime())||d.scope.t%d.scope.step!==0||
     !['SESSION_CLOSE_BOUNDARY_CANDIDATE','SESSION_CLOSE_BOUNDARY_NON_FLAT','OUTSIDE_SESSION_CANDLE'].includes(d.code)||!SHA.test(d.candleSha256||'')||!SHA.test(d.calendarReceiptSha256||'')||!d.candle||
     d.candle.provider!=='deriv'||d.candle.closed!==true||d.candle.t!==d.scope.t||![d.candle.o,d.candle.h,d.candle.l,d.candle.c].every(x=>Number.isFinite(x)&&x>0)||d.candle.h<Math.max(d.candle.o,d.candle.c,d.candle.l)||d.candle.l>Math.min(d.candle.o,d.candle.c,d.candle.h))return false;
  const date=dateOf(d.scope.t);
  if(d.day!==date||date<r.from||date>=r.to)return false;
  if(d.tickReviewEligible===true)return d.code==='SESSION_CLOSE_BOUNDARY_CANDIDATE'&&d.scope.tf==='1m'&&d.scope.step===STEP&&d.sessionCloseUtc===d.scope.t&&d.candle.o===d.candle.h&&d.candle.h===d.candle.l&&d.candle.l===d.candle.c;
  return d.tickReviewEligible===false;
 }
 function candidates(r){
  return (Array.isArray(r?.perDay)?r.perDay:[]).flatMap(day=>(Array.isArray(day.presentsHorsSeanceDetails)?day.presentsHorsSeanceDetails:[]).filter(d=>validCandidate(d,r)&&day.date===d.day&&day.etat==='archive'&&day.sha256===d.calendarReceiptSha256));
 }
 function queryFor(d,r){
  if(!validCandidate(d,r)||d.tickReviewEligible!==true)throw Error('Aucune preuve M1 à la borne exacte disponible.');
  const start=Date.parse(d.day+'T00:00:00Z');
  return new URLSearchParams({provider:'deriv',symbol:d.scope.symbol,tf:'1m',from:d.day,to:dateOf(start+DAY),boundaryT:String(d.scope.t)});
 }
 async function read(api,c,r,signal){
  const url=ENDPOINT+'?'+queryFor(c,r),res=await api(url,{signal});
  let d;try{d=await res.json()}catch{throw Error('Preuve de borne indisponible.');}
  if(!res.ok||d?.success!==true)throw Error(d?.error||'Preuve de borne refusée.');
  const proof=d.proof,returned=d.candidate,request=proof?.request;
  if(d.mode!=='observation_impression_borne'||d.conventionAttested!==false||d.qualification!==false||d.publication!==false||d.ordres!==false||d.coverage?.couvertureVerifiee!==false||d.coverage?.anomalieConservee!==true||
     !sameScope(returned?.scope,c.scope)||returned?.candleSha256!==c.candleSha256||returned?.calendarReceiptSha256!==c.calendarReceiptSha256||!safeFlags(proof)||!sameScope(proof.scope,c.scope)||
     proof.candleSha256!==c.candleSha256||proof.calendarReceiptSha256!==c.calendarReceiptSha256||proof.volumeAvailable!==false||request?.startUtc!==c.scope.t||request.endUtcInclusive!==c.scope.t+59000||request.countLimit!==1000||
     !['BOUNDARY_CLOSE_PRINT_OBSERVED','NON_PROUVE'].includes(proof.status))
   throw Error('Preuve hors périmètre ou autorisation inattendue. Anomalie conservée.');
  if(proof.status==='BOUNDARY_CLOSE_PRINT_OBSERVED'&&(proof.returnedCount!==1||proof.returnedAtQuota!==false||proof.returnedAfterBoundaryCount!==0||proof.firstTickUtc!==c.scope.t||proof.lastTickUtc!==c.scope.t||proof.exactTickPrice!==c.candle.c||proof.candleMatchesSingleBoundaryTick!==true||!SHA.test(proof.tickEvidenceSha256||'')))
   throw Error('Impression à borne non démontrée par la réponse.');
  return proof;
 }
 function Panel({api,result}){
  const {createElement:e,useEffect,useRef,useState}=global.React;
  const details=candidates(result),sample=details.slice(0,12),pending=useRef(null),[busy,setBusy]=useState(''),[proof,setProof]=useState(null),[error,setError]=useState('');
  useEffect(()=>()=>pending.current?.abort(),[]);
  const examine=async c=>{
   if(pending.current)return;
   const controller=new AbortController();pending.current=controller;setBusy(c.candleSha256);setProof(null);setError('');
   try{const p=await read(api,c,result,controller.signal);if(!controller.signal.aborted)setProof(p);}
   catch(err){if(!controller.signal.aborted)setError(err.message);}
   finally{if(pending.current===controller){pending.current=null;if(!controller.signal.aborted)setBusy('');}}
  };
  if(!result.summary?.presentsHorsSeance)return null;
  return e('section',{'aria-label':'Bougies hors séance · diagnostic de borne',style:{border:'1px solid var(--border)',borderRadius:8,padding:12,marginTop:12,minWidth:0}},
   e('h4',null,'Bougies hors séance : '+result.summary.presentsHorsSeance),
   e('p',{className:'research-muted'},'Anomalies conservées. Une impression à l’heure de fermeture n’atteste pas une convention officielle de séance. Aucune exemption, qualification, publication ni ordre.'),
   !sample.length&&e('p',null,'Détails de borne non disponibles dans cette preuve.'),
   ...sample.map(d=>e('div',{key:d.candleSha256,style:{padding:'8px 0',borderBottom:'1px solid var(--border)'}},
     e('strong',null,iso(d.scope.t)+' · '+(d.code==='SESSION_CLOSE_BOUNDARY_CANDIDATE'?'Candidate à la borne exacte':d.code==='SESSION_CLOSE_BOUNDARY_NON_FLAT'?'Bougie non plate à la borne':'Bougie hors séance')),
     e('p',{className:'research-muted'},'O '+d.candle.o+' · H '+d.candle.h+' · L '+d.candle.l+' · C '+d.candle.c+' · volume négocié non fourni'),
     d.tickReviewEligible===true?e('button',{type:'button',className:'btn ghost sm',disabled:!!busy,onClick:()=>examine(d)},busy===d.candleSha256?'Examen…':'Examiner la bougie hors séance'):e('small',null,'Pas de vérification tick M1 à borne exacte pour cette bougie.'))),
   result.summary.presentsHorsSeance>sample.length&&e('p',null,(result.summary.presentsHorsSeance-sample.length)+' autre(s) anomalie(s) non détaillée(s) dans cet échantillon.'),
   error&&e('p',{role:'alert',className:'research-error'},error+' Anomalie conservée.'),
   proof&&e('div',{role:'status','aria-live':'polite',style:{marginTop:9,overflowWrap:'anywhere'}},
    e('strong',null,proof.status==='BOUNDARY_CLOSE_PRINT_OBSERVED'?'Impression à borne observée':'Impression à borne non prouvée'),
    e('p',null,proof.reason||'Aucune attestation suffisante.'),
    e('p',null,'Fenêtre interrogée : '+iso(proof.request.startUtc)+' → '+iso(proof.request.endUtcInclusive)+' (fin demandée incluse).'),
    proof.status==='BOUNDARY_CLOSE_PRINT_OBSERVED'&&e('p',null,'1 tick à '+iso(proof.lastTickUtc)+' · '+proof.exactTickPrice+' · aucun tick ultérieur dans cette réponse.'),
    proof.tickEvidenceSha256&&e('small',null,'SHA-256 preuve : '+proof.tickEvidenceSha256),
    e('p',null,'Convention officielle non attestée. Couverture structurelle non établie.')));
 }
 global.SessionBoundaryPanel=Panel;if(typeof module!=='undefined')module.exports={validCandidate,candidates,queryFor,read};
})(typeof window!=='undefined'?window:globalThis);
