'use strict';

const crypto=require('node:crypto');
const {eligiblePrefix}=require('./fractal-trend-research');
const S=require('./supply-demand-research');
const V1=require('./supply-demand-mtf-v1');
const WF=require('./walk-forward');
const F=require('../core/frais');
const SourcedRule=require('../strategy-engine/sourced-replay-rule');
const units={H4:'4h',H1:'1h',M15:'15m',M5:'5m'};
const scope=/^(R_(?:10|25|50|75|100|150|250)|1HZ(?:10|25|50|75|100|150|250)V|BOOM\d+|CRASH\d+|JD\d+)$/;
// v3 corrects optional nonpositive TP3; v2 fingerprints remain immutable.
const engine='supply-demand-h4-h1-m15-m5-replay-v3';
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');

function correspond(doc){
 if(V1.matchesFamily(doc))return V1.matches(doc);
 const title=String(doc?.title||'').toLowerCase().replace(/\s+/g,' ').trim();
 const source=String(doc?.content||'');
 return !!doc?.id&&(!doc.type||doc.type==='strategy')&&doc.actif!==false&&
  /^supply\s*\/\s*demand deriv indices h4\s*[-–—]\s*m5$/.test(title)&&
  [/\bh4\b/i,/\bh1\b/i,/\bm15\b/i,/\bm5\b/i,/\batr\b/i,/\b(RBR|DBR)\b/i,/\b(DBD|RBD)\b/i].every(r=>r.test(source));
}
function candidats(docs,{symbol,provider,tf},actifs,fees,frais=F){
 const actifsDeriv=actifs.filter(x=>x.actif!==false&&x.provider==='deriv'&&scope.test(x.symbol));
 actifsDeriv.sort((a,b)=>Number(frais.fraisPour(b.symbol,1,fees).connu)-Number(frais.fraisPour(a.symbol,1,fees).connu)
  ||Number(b.symbol==='R_75')-Number(a.symbol==='R_75'));
 const eligible=provider==='deriv'&&tf==='5m'&&actifsDeriv.some(x=>x.symbol===symbol);
 return docs.filter(correspond).map(d=>{
  if(V1.matches(d)){
   const ok=provider==='deriv'&&tf==='5m'&&V1.SCOPE.test(symbol);
   return {id:d.id,titre:d.title,eligible:ok,supplyDemand:true,sourceV1:true,instrument:'R_75',preparation:V1.PREP,
    motif:ok?null:'La fiche V1.0 couvre exclusivement R_10, R_25, R_50, R_75 et R_100 chez Deriv en M5.'};
  }
  const diagnostic=SourcedRule.diagnostiquer(d);
  return {id:d.id,titre:d.title,eligible,supplyDemand:true,
  instrument:actifsDeriv[0]?.symbol||null,preparation:{id:AUTOMATIQUE.id,resume:AUTOMATIQUE.resume},
  rechercheExecutable:diagnostic.regle,rechercheDiagnostic:diagnostic.etat,
  motif:eligible?null:'Cette fiche se teste sur un indice synthétique Deriv actif avec un déclenchement en M5.'};
 });
}
function configurer(input={}){
 const params=S.configurer(input);
 const sorties=input.sorties;
 if(!Array.isArray(sorties)||sorties.length!==3||sorties.some(x=>!Number.isInteger(x)||x<0||x>100)||
   sorties.reduce((a,b)=>a+b,0)!==100)
  throw Error('Indiquer trois pourcentages entiers de sortie, pour un total de 100 %.');
 if(!sorties[1]&&!sorties[2])throw Error('Prévoir une sortie au deuxième ou au troisième objectif.');
 return {params,sorties:[...sorties]};
}
// Stable baseline for research only. Do not tune using the validation data
// or write these choices to the saved strategy, live profile or account.
const AUTOMATIQUE=Object.freeze({
 id:'sd-reference-v2',
 reglages:Object.freeze({pivot:2,baseAtrMax:1,rejetMecheRatio:1,atrStopUT:'H1',
  modeEntree:'cloture',sorties:Object.freeze([0,100,0])}),
 resume:'Pivot confirmé sur 2 bougies de chaque côté, base ≤ 1 ATR, mèche ≥ corps, ATR du stop en H1, déclenchement à la clôture, sortie intégrale au TP2 (2R au niveau prévu).'
});
function preparer(input,doc,ruleId){
 if(V1.matchesFamily(doc)){
  if(!V1.matches(doc)||input!==undefined||ruleId!==undefined)throw Error('Le texte V1.0 et ses réglages figés doivent être conservés.');
  return {origine:V1.ID,reglages:{params:{version:V1.ID},sorties:[30,70,0],hypotheses:V1.assumptions}};
 }
 if(ruleId!==undefined){
  if(input!==undefined)throw Error('Choisir le complément sourcé ou les réglages personnalisés, pas les deux.');
  const {regle,etat}=SourcedRule.diagnostiquer(doc);
  if(etat==='objectifs_contradictoires')throw Error('Les compléments sourcés se contredisent (TP2 et TP3). Aucun ne peut être testé comme règle de la fiche.');
  if(!regle||regle.id!==ruleId)throw Error('Complément absent, non pris en charge ou modifié : recharge la liste des fiches.');
  return {origine:regle.version,regle,reglages:{...configurer({...AUTOMATIQUE.reglages,sorties:regle.target===2?[0,100,0]:[0,0,100]}),regleId:regle.id}};
 }
 if(input===undefined)return {reglages:configurer(AUTOMATIQUE.reglages),origine:AUTOMATIQUE.id};
 return {reglages:configurer(input),origine:'reglages_explicites'};
}

function version(doc,reglages,engineId=engine){
 return {id:doc.id,version:'recherche-'+hash([engineId,doc.id,doc.title,doc.content,reglages]).slice(0,16),
  typeVersion:'variante_recherche',raisonVersion:'Variante expérimentale de la fiche : réglages explicites, ni registre live ni publication',
  reglages};
}

// Conservative OHLC sequencing, fixed stop, percentage scale-outs. Entry is at
// the next opening, never on the candle whose close confirmed the candidate.
function avancer(position,b,sorties){
 const {side,p,entree,risk}=position;
 const stopOuverture=(b.o-p.stop)*side<=0;
 const toucheStop=(side===1?b.l<=p.stop:b.h>=p.stop);
 const net=px=>(px-entree)*side/risk;
 if(stopOuverture||toucheStop){
  position.gross+=position.reste*net(stopOuverture?b.o:p.stop)/100;
  position.reste=0;return 'sl';
 }
 for(let j=0;j<3;j++){
  const target=p['tp'+(j+1)];
  if(position.pris.has(j)||!sorties[j]||!Number.isFinite(target)||target<=0||((side===1?b.h:b.l)-target)*side<0)continue;
  position.pris.add(j);position.gross+=sorties[j]*net(target)/100;position.reste-=sorties[j];
 }
 return position.reste===0?'tp'+(Math.max(...position.pris)+1):null;
}
const STAGE_LABELS={h4_bias:'H4 : tendance directionnelle absente',h1_zone:'H1 : aucune zone valide alignée sur le biais',m15_history:'M15 : premier retour à la zone non vérifiable',m15_touch:'M15 : aucun retour dans la zone',m15_rejection:'M15 : premier retour sans rejet conforme',m5_history:'M5 : début de la confirmation non vérifiable',m5_confirmation:'M5 : aucune cassure de structure confirmée',m5_trigger:'M5 : déclenchement absent ou déjà passé',risk_plan:'Stop ou potentiel de 2R non mesurable'};
const SR_STAGE_LABELS={sr_h1_zone:'S/R H1 : aucune zone à deux réactions confirmées',
 sr_m15_setup:'S/R M15 : aucun rebond ni cassure-retest confirmé',
 sr_m5_waiting:'S/R M5 : attente de la première clôture après le setup M15',
 sr_m5_history:'S/R M5 : début de la confirmation non vérifiable',
 sr_m5_expired:'S/R M5 : délai de confirmation dépassé',
 sr_m5_invalidated:'S/R M5 : clôture invalidant la zone',
 sr_m5_confirmation:'S/R M5 : structure non confirmée',
 sr_m5_already_confirmed:'S/R M5 : première confirmation déjà passée',
 sr_risk_plan:'S/R : confirmation M5 mais stop ou potentiel de 2R non mesurable'};
function rejouer(window,series,reglages,{symbol,fees,inspect=S.inspecter,entryPlan}={}){
 const trades=[],utilisees=new Set();
 const diagnostic={evaluated:0,candidates:0,duplicates:0,entries:0,rejectedAtOpen:0,blockedByPosition:0,byReason:{},openRejections:{invalidRisk:0,pastFirstTarget:0,below2R:0,unavailableTarget:0}};
 let ouverte=null,enAttente=null;
 function fermer(b,resultat){
  const f=F.coutEnR(symbol,ouverte.entree,ouverte.risk,fees);
  trades.push({at:ouverte.at,clotureAt:b.t+S.UT.M5,resultat,rNet:ouverte.gross-f.enR,fraisConnus:f.connu});
  ouverte=null;
 }
 for(let i=0;i<window.length-1;i++){
  const b=window[i];
  if(enAttente){
   const c=enAttente,side=c.direction==='BUY'?1:-1,entree=b.o;
   const custom=entryPlan?.(c,entree,symbol,fees);
   if(custom&&!custom.plan){diagnostic.rejectedAtOpen++;diagnostic.openRejections[custom.reason]=(diagnostic.openRejections[custom.reason]||0)+1;enAttente=null;}else{
   const p=custom?.plan||c.niveaux;
   const risk=side*(entree-p.stop);
   // Never silently reallocate an exit to a different target or coerce
   // a missing target (null) into a numeric price.
   const targetsAvailable=reglages.sorties.every((fraction,j)=>!fraction||Number.isFinite(p['tp'+(j+1)])&&p['tp'+(j+1)]>0);
   if(targetsAvailable&&risk>0&&(p.tp1-entree)*side>0&&(custom?.plan||(p.tp2-entree)*side>=2*risk)){
    ouverte={at:b.t,side,p,entree,risk,gross:0,reste:100,pris:new Set()};diagnostic.entries++;
   }else {
    diagnostic.rejectedAtOpen++;
    const key=!targetsAvailable?'unavailableTarget':!(risk>0)?'invalidRisk':!((p.tp1-entree)*side>0)?'pastFirstTarget':'below2R';
    diagnostic.openRejections[key]++;
   }
   enAttente=null;
   }
  }
  if(ouverte){
   const resultat=avancer(ouverte,b,reglages.sorties);
   if(resultat)fermer(b,resultat);
  }
  if(i===window.length-2&&ouverte){
   const {gross,reste,entree,risk,side}=ouverte;
   ouverte.gross=gross+reste*(b.c-entree)*side/(risk*100);
   fermer(b,'expire');
  }
  if(ouverte){diagnostic.blockedByPosition++;continue;}
  if(i>=window.length-2)continue;
  const asOf=b.t+S.UT.M5;
  const lecture=inspect({series,asOf,params:reglages.params});
  if(lecture.statut==='non_evalue')throw Error(lecture.raison);
  diagnostic.evaluated++;
  const c=lecture.candidat;
  if(!c||c.entreeAt!==asOf){
   // Preserve the versioned legacy reason totals, separately recording the
   // finer S/R observations without modifying the old decision evidence.
   if(lecture.stage?.startsWith('sdv1_')){diagnostic.byStage??={};diagnostic.byStage[lecture.raison]=(diagnostic.byStage[lecture.raison]||0)+1;}
   if(Object.hasOwn(SR_STAGE_LABELS,lecture.stage)){
    const label=SR_STAGE_LABELS[lecture.stage];
    diagnostic.byStage??={};
    diagnostic.byStage[label]=(diagnostic.byStage[label]||0)+1;
   }
   const reason=(Object.hasOwn(STAGE_LABELS,lecture.stage)?STAGE_LABELS[lecture.stage]:null)||(['Pas de biais H4 directionnel','Pas de séquence zone fraîche → rejet M15 → confirmation M5','Stop ou potentiel de 2R non mesurable','Aucune zone H1 à deux réactions confirmées','Aucune séquence complète : zone H1 → rebond ou cassure-retest M15 → confirmation M5','Confirmation M5 obtenue mais stop ou potentiel de 2R non mesurable'].includes(lecture.raison)?lecture.raison:'Autre absence de candidat confirmé');
   diagnostic.byReason[reason]=(diagnostic.byReason[reason]||0)+1;continue;
  }
  diagnostic.candidates++;
  const key=entryPlan&&c.zone.id?c.zone.id:c.zone.detectee+':'+c.direction;
  if(!utilisees.has(key)){utilisees.add(key);enAttente=c;}else diagnostic.duplicates++;
 }
 const eligible=Math.max(0,window.length-2);
 return {trades,diagnostic,coverage:{pas:1,skipsSampling:0,eligible,evaluated:diagnostic.evaluated,skipsPosition:diagnostic.blockedByPosition,unprocessed:eligible-diagnostic.evaluated-diagnostic.blockedByPosition}};
}
async function executer({series,symbol,doc,reglages,fees,train,test,maxFolds=3,inspect,prepareInspect,engineId,entryPlan}){
 const candles=series.M5,seriesValidees={},finalClose=candles.at(-1)?.t+S.UT.M5;
 const prepared=prepareInspect?prepareInspect(series,{asOf:finalClose}):null;
 // Do not mix feeds, hide gaps or drop candles within a window.
 for(const [k,step] of Object.entries(S.UT)){
  const asOf=finalClose;
  const bars=prepared?prepared.series[k]:eligiblePrefix(series[k],{step,asOf});
  seriesValidees[k]=bars;
  const warmup=k==='M5'?15:20;
  const start=series.fenetre[0]?.t+S.UT.M5;
  if(bars.filter(b=>b.t+step<=start).length<warmup||asOf-(bars.at(-1)?.t+step)>=step)
   throw Error('Historique '+k+' incomplet au début ou à la fin.');
 }
 // Folds may revisit the same closure. The version has fixed settings, and
 // detector inputs depend only on the frozen series and closure timestamp.
 const byClose=new Map(),historique=inspect||prepared?null:S.autoriserPrefixes(seriesValidees),detector=prepared?prepared.inspect:inspect||S.inspecter;
 const cachedInspect=(input)=>{
  if(!byClose.has(input.asOf)){
   const v=detector(input,historique);
   byClose.set(input.asOf,{statut:v.statut,raison:v.raison,stage:v.stage,candidat:v.candidat||null});
  }
  return byClose.get(input.asOf);
 };
 const result=await WF.walkForward({candles:series.fenetre,candidates:[version(doc,reglages,engineId)],train,test,maxFolds,
  run:(window,p)=>rejouer(window,series,p.reglages,{symbol,fees,inspect:cachedInspect,entryPlan})});
 // A research variant never promotes or rewrites the saved strategy. Keep
 // the existing official verdict closed until an exact registry version exists.
 return {...result,mode:'variante_recherche',publicationAutorisee:false,
  qualificationRecherche:result.ok?WF.qualificationRecherche(result.candidates,result.folds,result.outOfSample,{varianteFigee:true}):undefined};
}

function candidatsPourProfil(docs,{symbol,provider,tf,profile},actifs,fees,frais=F){
 const execTf=String(profile?.execTf||tf||'5m').toLowerCase().replace(/^m(\d+)$/,'$1m').replace(/^h(\d+)$/,'$1h');
 const available=(actifs||[]).filter(x=>x.actif!==false&&(!provider||x.provider===provider));
 const eligible=Boolean(symbol)&&available.some(x=>x.symbol===symbol)&&(!tf||String(tf).toLowerCase()===execTf);
 const matchSd=d=>correspond(d)||/supply.*demand|offre.*demande/i.test(String(d?.title||''));
 return (docs||[]).filter(matchSd).map(d=>{
  const diagnostic=SourcedRule.diagnostiquer(d);
  return {id:d.id,titre:d.title,eligible,supplyDemand:true,execTf,profile:profile||null,
   instrument:available[0]?.symbol||null,preparation:{id:AUTOMATIQUE.id,resume:AUTOMATIQUE.resume},
   rechercheExecutable:diagnostic.regle,rechercheDiagnostic:diagnostic.etat,
   motif:eligible?null:`Variante Supply/Demand paramétrable pour ${execTf} sur un instrument actif.`};
 });
}
function preparerVariante(doc,{profile,reglages=AUTOMATIQUE}={}){
 return {doc,profile:profile||{contextTf:'H4',zoneTf:'H1',confirmTf:'M15',execTf:'M5'},reglages,mode:'variante_recherche',publicationAutorisee:false};
}

module.exports={units,scope,correspond,configurer,version,avancer,rejouer,executer,hash,AUTOMATIQUE,preparer,preparerVariante,candidats,candidatsPourProfil};
