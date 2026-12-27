'use strict';
const {swings,atr}=require('./structure');
const {eligiblePrefix,describeStructure}=require('./fractal-trend-research');
const {UT,cassure}=require('./supply-demand-research');
const PREFS=Object.freeze({
 id:'sr-reference-v2',pivot:2,h1Lookback:120,reactionSpacing:3,retestM15:8,m5Delay:6,rejectionWickRatio:1,
 sorties:Object.freeze([0,100,0]),
 resume:'Hypothèses de recherche : pivots à deux bougies, 120 H1, réactions espacées de 3 H1, retest sous 8 M15, confirmation sous 6 M5, mèche ≥ corps, marge en ATR H1 et sortie au TP2. Un rebond exige un retournement M5 après rejet ; une cassure-retest exige une nouvelle cassure M5 dans le sens du flip. La tendance H4 est indiquée, sans filtre ajouté.'
});
const CLOCKS=Object.freeze({...UT,D1:864e5,M30:18e5,M1:6e4});
const end=(bar,tf)=>bar.t+CLOCKS[tf];
const side=d=>d==='BUY'?1:-1;
const touche=(b,z)=>b.l<=z.hi&&b.h>=z.lo;
const dansSens=(b,d)=>(b.c-b.o)*side(d)>0;
const edge=(z,d)=>d==='BUY'?z.hi:z.lo;
const back=(z,d)=>d==='BUY'?z.lo:z.hi;
const dehors=(b,z,d)=>(b.c-back(z,d))*side(d)<0;
const franchit=(b,z,d)=>(b.c-edge(z,d))*side(d)>0;
const correspond=d=>!!d?.id&&(!d.type||d.type==='strategy')&&d.actif!==false&&
 /^s\s*\/\s*r retest indices synthétiques deriv$/iu.test(String(d.title||'').trim())&&
 [/\bh4\b/i,/\bh1\b/i,/\bm15\b/i,/\bm5\b/i,/\batr\b/i,/retest/i,/rebond/i,/0[,.]25/].every(x=>x.test(String(d.content||'')));
const scope=/^(R_(?:10|25|50|75|100)|1HZ(?:10|25|50|75|100)V)$/;

function zonesH1(h1,p=PREFS){
 const h=h1.slice(-p.h1Lookback),a=atr(h,14);
 if(!(a>0))return [];
 const tol=.25*a,groupes=[];
 for(const point of swings(h,p.pivot)){
   const type=point.type==='low'?'support':'resistance';
   const g=groupes.find(x=>x.type===type&&point.i-x.lastI>=p.reactionSpacing&&
    Math.max(x.max,point.price)-Math.min(x.min,point.price)<=tol);
   if(g){
     g.min=Math.min(g.min,point.price);g.max=Math.max(g.max,point.price);g.points.push(point.price);
     g.lastI=point.i;g.verifiedAt=end(h[point.i+p.pivot],'H1');
   }else groupes.push({type,min:point.price,max:point.price,points:[point.price],lastI:point.i,firstAt:point.t});
 }
 return groupes.filter(g=>g.points.length>=2).map(g=>{
   const ref=g.points.reduce((s,v)=>s+v,0)/g.points.length;
   return {type:g.type,ref,lo:ref-tol,hi:ref+tol,reactions:g.points.length,firstAt:g.firstAt,verifiedAt:g.verifiedAt};
 });
}
function rejet(prev,b,z,d,p=PREFS){
 if(!touche(b,z)||!dansSens(b,d)||!franchit(b,z,d)||!prev)return false;
 const [lo,hi]=[Math.min(b.c,b.o),Math.max(b.c,b.o)];
 const wick=d==='BUY'?lo-b.l:b.h-hi;
 const engulf=!dansSens(prev,d)&&prev.c!==prev.o&&lo<=Math.min(prev.o,prev.c)&&hi>=Math.max(prev.o,prev.c);
 return engulf||wick>=(hi-lo)*p.rejectionWickRatio;
}
function declenchements(m15,z,d,p=PREFS,tf='M15'){
 const out=[];
 for(let i=Math.max(1,m15.length-3);i<m15.length;i++){
   const b=m15[i],prev=m15[i-1];
   if(b.t<z.verifiedAt)continue;
   const deBase=(d==='BUY')===(z.type==='support');
   if(deBase){
     if(rejet(prev,b,z,d,p))out.push({type:'rebond',at:end(b,tf)});
     continue;
   }
   if(!franchit(b,z,d)||!touche(b,z)||dehors(b,z,d))continue;
   for(let j=i-1;j>=Math.max(1,i-p.retestM15)&&m15[j].t>=z.verifiedAt;j--){
     const c=m15[j];
     if(!franchit(c,z,d))break; // closing back inside erases prior flip.
     if(!franchit(m15[j-1],z,d)){
       // First retest after a closed break; no repeat following an earlier touch.
       if(!m15.slice(j+1,i).some(x=>touche(x,z)))out.push({type:'cassure_retest',at:end(b,tf),breakAt:end(c,tf)});
       break;
     }
   }
 }
 return out;
}
// All pivots must already be confirmed before the new event bar.
function confirmationStructure(pre,bar,d,configuration,p=PREFS){
 const pivot=cassure(pre,bar,d,p.pivot);
 if(!pivot)return null;
 if(configuration==='rebond'&&describeStructure(swings(pre,p.pivot))!==(d==='BUY'?'baissiere':'haussiere'))return null;
 return pivot;
}
function niveaux(z,d,prix,a,zones){
 const s=side(d),stop=back(z,d)-s*.25*a,r=(prix-stop)*s;
 if(!(stop>0&&r>0))return null;
 const obstacle=zones.filter(x=>x!==z&&x.type===(d==='BUY'?'resistance':'support'))
   .map(x=>((d==='BUY'?x.lo:x.hi)-prix)*s).filter(x=>x>0).sort((x,y)=>x-y)[0];
 if(obstacle!=null&&obstacle<2*r)return null;
 const tp1=prix+s*r,tp2=prix+s*2*r,tp3=prix+s*3*r;
 if(!(tp1>0&&tp2>0))return null;
 return {entree:prix,stop,tp1,tp2,tp3:tp3>0&&(obstacle==null||obstacle>=3*r)?tp3:null,risquePrix:r,rrPrincipal:2,plafondRisquePct:.5};
}
const etatBase=()=>({mode:'recherche',publication:false,ordres:false,candidat:null});
function lowerBound(bars,t){
 let lo=0,hi=bars.length;
 while(lo<hi){const mid=(lo+hi)>>>1;if(bars[mid].t<t)lo=mid+1;else hi=mid;}
 return lo;
}
function inspecter({series,asOf}={}){
 const b={};
 try{
   for(const [k,step] of Object.entries(UT)){
    b[k]=eligiblePrefix(series?.[k],{step,asOf});
    if(b[k].length<20||asOf-end(b[k].at(-1),k)>=step)throw Error('Série '+k+' insuffisante ou périmée');
   }
 }catch(e){return {...etatBase(),statut:'non_evalue',raison:e.message};}
 return inspectPrefix(b,asOf);
}
// Only used by the historical worker. Validate ALL eligible series once,
// freeze their value snapshots and expose causal prefixes by binary search.
// An open, malformed, duplicate or non-contiguous eligible candle is still
// rejected by eligiblePrefix; later unclosed rows never enter any prefix.
function prepareReplayInspector(series,{asOf}={}){
 const frozen=Object.freeze(Object.fromEntries(Object.entries(UT).map(([k,step])=>[
  k,Object.freeze(eligiblePrefix(series?.[k],{step,asOf}).map(b=>Object.freeze({...b})))
 ])));
 const inspect=({asOf:at}={})=>{
  if(!Number.isSafeInteger(at)||at<0||at>asOf)return {...etatBase(),statut:'non_evalue',raison:'Instant hors fenêtre historique vérifiée'};
  // Exact suffixes suffice for this fixed specialist contract: H4/H1
  // lookbacks are 120 bars; M15 examines last 3 + at most 8 retest bars
  // plus preceding candle (20 also preserves the minimum-series check).
  // A setup close is from those last 3 M15 candles, hence no more than
  // 9 M5 intervals before at when tails are valid. Keep 120 earlier M5
  // candles for structure, those 9 intervals, the 6-delay and slack.
  // This is a retrieval optimization, not a reduced strategy lookback.
  const suffix={H4:120,H1:PREFS.h1Lookback,M15:Math.max(20,3+PREFS.retestM15+1),
   M5:120+Math.ceil(3*UT.M15/UT.M5)+PREFS.m5Delay+2};
  const b=Object.fromEntries(Object.entries(UT).map(([k,step])=>{
   const hi=lowerBound(frozen[k],at-step+1);
   return [k,frozen[k].slice(Math.max(0,hi-suffix[k]),hi)];
  }));
  return inspectPrefix(b,at,true);
 };
 return Object.freeze({series:frozen,inspect});
}
function inspectPrefix(b,asOf,fast=false){
 const etat=etatBase();
 for(const [k,step] of Object.entries(UT))if(b[k].length<20||asOf-end(b[k].at(-1),k)>=step)
  return {...etat,statut:'non_evalue',raison:'Série '+k+' insuffisante ou périmée'};
 const p=PREFS,m5=b.M5.at(-1),biais=describeStructure(swings(b.H4.slice(-120),p.pivot));
 const out={...etat,statut:'evalue',biais};
 const zones=zonesH1(b.H1,p),a=atr(b.H1.slice(-p.h1Lookback),14);
 if(!zones.length)return {...out,stage:'sr_h1_zone',raison:'Aucune zone H1 à deux réactions confirmées'};
 // Diagnostic only: report the deepest stage reached by any setup at this
 // closure. Never use these counters to admit, reject or re-rank candidates.
 const stages=['sr_m15_setup','sr_m5_waiting','sr_m5_history','sr_m5_expired',
  'sr_m5_invalidated','sr_m5_confirmation','sr_m5_already_confirmed','sr_risk_plan'];
 let stageIndex=0;
 const reached=n=>{stageIndex=Math.max(stageIndex,n);};
 let confirmationWithoutPlan=false;
 for(const d of ['BUY','SELL'])for(const z of zones.slice().reverse()){
   const setups=declenchements(b.M15,z,d,p);
   for(const setup of setups.reverse()){
     const first=fast?lowerBound(b.M5,setup.at):null,seg=fast?b.M5.slice(first):b.M5.filter(c=>c.t>=setup.at);
     if(!seg.length){reached(1);continue;}
     if(seg[0].t!==setup.at){reached(2);continue;}
     if(seg.length>p.m5Delay){reached(3);continue;}
     if(seg.some(c=>dehors(c,z,d))){reached(4);continue;}
     // First M5 close through a confirmed swing after the M15 setup.
     const conf=seg.find((c,i)=>confirmationStructure(fast?b.M5.slice(Math.max(0,first+i-120),first+i):b.M5.filter(x=>x.t<c.t).slice(-120),c,d,setup.type,p));
     if(conf!==m5){reached(conf?6:5);continue;}
     const plan=niveaux(z,d,m5.c,a,zones);
     if(!plan){confirmationWithoutPlan=true;reached(7);continue;}
     return {...out,stage:'ready',raison:'Candidat historique uniquement',candidat:{direction:d,zone:{...z,detectee:setup.at},
       configuration:setup.type,confirmationM15:setup.at,entreeAt:end(m5,'M5'),niveaux:plan}};
   }
 }
 return {...out,stage:stages[stageIndex],raison:confirmationWithoutPlan?'Confirmation M5 obtenue mais stop ou potentiel de 2R non mesurable':'Aucune séquence complète : zone H1 → rebond ou cassure-retest M15 → confirmation M5'};
}
function candidats(docs,{symbol,provider,tf},actifs,fees,frais){
 const available=actifs.filter(a=>a.actif!==false&&a.provider==='deriv'&&scope.test(a.symbol));
 available.sort((a,b)=>Number(frais.fraisPour(b.symbol,1,fees).connu)-Number(frais.fraisPour(a.symbol,1,fees).connu)
   ||Number(b.symbol==='R_75')-Number(a.symbol==='R_75'));
 const eligible=provider==='deriv'&&tf==='5m'&&available.some(a=>a.symbol===symbol);
 return docs.filter(correspond).map(d=>({id:d.id,titre:d.title,eligible,srRetest:true,
  instrument:available[0]?.symbol||null,preparation:{id:PREFS.id,resume:PREFS.resume},
  motif:eligible?null:'Variante S/R testable sur les Volatility Deriv actifs en M5. Step Index et Range Break ne sont pas encore couverts.'}));
}
function inspecterVariante({series,asOf,profile={contextTf:'H4',zoneTf:'H1',confirmTf:'M15',execTf:'M5'}}={}){
 const normTf=(t)=>{const s=String(t||'').trim().toUpperCase();return s.replace(/^(\d+)([MHD])$/,'$2$1');};
 const contextTf=normTf(profile.contextTf||'H4');
 const zoneTf=normTf(profile.zoneTf||contextTf);
 const confirmTf=normTf(profile.confirmTf||profile.execTf||'M15');
 const execTf=normTf(profile.execTf||confirmTf);
 const requiredKeys=[...new Set([contextTf,zoneTf,confirmTf,execTf])];
 const stepMap=CLOCKS;
 const b={},etat={mode:'recherche',publication:false,ordres:false,candidat:null,profile:{contextTf,zoneTf,confirmTf,execTf}};
 try{
   for(const k of requiredKeys){
     const step=stepMap[k];
     if(!step)throw Error('Unité non supportée : '+k);
     b[k]=eligiblePrefix(series?.[k],{step,asOf});
     if(b[k].length<20||asOf-end(b[k].at(-1),k)>=step)throw Error('Série '+k+' insuffisante ou périmée');
   }
 }catch(e){return {...etat,statut:'non_evalue',raison:e.message};}
 const p=PREFS,execLast=b[execTf].at(-1),biais=describeStructure(swings(b[contextTf].slice(-120),p.pivot));
 const out={...etat,statut:'evalue',biais};
 const zones=zonesH1(b[zoneTf],p),a=atr(b[zoneTf].slice(-p.h1Lookback),14);
 if(!zones.length)return {...out,raison:`Aucune zone ${zoneTf} à deux réactions confirmées`};
 let confirmationWithoutPlan=false;
 for(const d of ['BUY','SELL'])for(const z of zones.slice().reverse()){
   const setups=declenchements(b[confirmTf],z,d,p,confirmTf);
   for(const setup of setups.reverse()){
     const seg=b[execTf].filter(c=>c.t>=setup.at);
     // A signal candle cannot also serve as its own subsequent confirmation.
     if(!seg.length||seg[0].t!==setup.at||seg.length>p.m5Delay||seg.some(c=>dehors(c,z,d)))continue;
     const conf=seg.find(c=>confirmationStructure(b[execTf].filter(x=>x.t<c.t).slice(-120),c,d,setup.type,p));
     if(conf!==execLast)continue;
     const plan=niveaux(z,d,execLast.c,a,zones);
     if(!plan){confirmationWithoutPlan=true;continue;}
     return {...out,raison:'Candidat historique uniquement',candidat:{direction:d,zone:{...z,detectee:setup.at},
       configuration:setup.type,confirmationAt:setup.at,entreeAt:end(execLast,execTf),niveaux:plan}};
   }
 }
 return {...out,raison:confirmationWithoutPlan?`Confirmation ${execTf} obtenue mais stop ou potentiel de 2R non mesurable`:`Aucune séquence complète : zone ${zoneTf} → rebond ou cassure-retest ${confirmTf} → confirmation ${execTf}`};
}
function candidatsPourProfil(docs,{symbol,provider,tf,profile},actifs,fees,frais){
 const execTf=String(profile?.execTf||tf||'5m').toLowerCase().replace(/^m(\d+)$/,'$1m').replace(/^h(\d+)$/,'$1h');
 const available=actifs.filter(a=>a.actif!==false&&(!provider||a.provider===provider));
 const eligible=Boolean(symbol)&&available.some(a=>a.symbol===symbol)&&(!tf||String(tf).toLowerCase()===execTf);
 const matchSr=d=>correspond(d)||/s\s*\/\s*r|support.*r[eé]sistance/i.test(String(d?.title||''));
 return (docs||[]).filter(matchSr).map(d=>({id:d.id,titre:d.title,eligible,srRetest:true,
   instrument:available[0]?.symbol||null,execTf,profile:profile||null,
   motif:eligible?null:`Variante S/R paramétrable pour ${execTf} sur un instrument actif.`}));
}
module.exports={prepareReplayInspector,candidats,candidatsPourProfil,PREFS,scope,correspond,confirmationStructure,zonesH1,rejet,declenchements,niveaux,inspecter,inspecterVariante};
