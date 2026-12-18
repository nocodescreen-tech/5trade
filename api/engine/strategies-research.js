'use strict';

// Catalogue expérimental séparé du registre utilisé par le scan et les alertes.
const I=require('./indicators');
const {createHash}=require('node:crypto');
const VERSION='1.0.0';
const MAX_REPLAY_CANDLES=50000;
const CONFIG=Object.freeze({chauffe:100,atr:14,stopAtr:1.5,objectifNetR:2,dureeMax:24});
const crossed=(prev,next,level)=>prev<=level&&next>level?1:prev>=level&&next<level?-1:0;
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
function channel(a){return {high:Math.max(...a.map(x=>x.h)),low:Math.min(...a.map(x=>x.l))};}
function bands(a){
 const c=a.map(x=>x.c),m=mean(c),s=Math.sqrt(mean(c.map(x=>(x-m)**2)));
 return {low:m-2*s,high:m+2*s};
}
// Séries causales pré-calculées : l'indice i ne lit que les valeurs jusqu'à i.
function atrParBougie(bars,p){
 let sum=0,prev=null;
 return bars.map((b,i)=>{
  if(i===0)return null;
  const c=bars[i-1].c,tr=Math.max(b.h-b.l,Math.abs(b.h-c),Math.abs(b.l-c));
  if(i<=p){sum+=tr;if(i<p)return null;prev=sum/p;}
  else prev=(prev*(p-1)+tr)/p;
  return +prev.toFixed(6);
 });
}
const align=(vals,offset)=>(i)=>vals[i-offset];
const definitions=[
 ['ema-9-21','Croisement EMA 9/21','Tendance','Croisement de l’EMA 9 au-dessus ou au-dessous de l’EMA 21, confirmé à la clôture.',bars=>{
  const a=align(I.ema(bars,9),8),b=align(I.ema(bars,21),20);
  return i=>crossed(a(i-1)-b(i-1),a(i)-b(i),0);
 }],
 ['donchian-20','Cassure Donchian 20','Cassure','Clôture au-delà du plus haut ou du plus bas des 20 bougies précédentes.',bars=>i=>{
  const {high,low}=channel(bars.slice(i-20,i)),c=bars[i].c;
  return c>high?1:c<low?-1:0;
 }],
 ['bollinger-20','Réintégration de Bollinger 20/2','Retour à la moyenne','Après une clôture hors bande, la suivante réintègre les bandes : moyenne 20, largeur de deux écarts types.',bars=>i=>{
  const prev=bands(bars.slice(i-20,i)),next=bands(bars.slice(i-19,i+1)),p=bars[i-1].c,c=bars[i].c;
  if(next.high===next.low||c<=next.low||c>=next.high)return 0;
  return p<prev.low?1:p>prev.high?-1:0;
 }],
 ['rsi-pullback-50','Repli RSI 14 dans la tendance EMA 50','Reprise de tendance','Au-dessus d’une EMA 50 montante, le RSI franchit 45 à la hausse. À la vente : sous une EMA 50 descendante, le RSI repasse sous 55.',bars=>{
  const r=align(I.rsi(bars,14),14),m=align(I.ema(bars,50),49);
  return i=>{
   const c=bars[i].c;
   if(c>m(i)&&m(i)>m(i-1)&&crossed(r(i-1),r(i),45)===1)return 1;
   if(c<m(i)&&m(i)<m(i-1)&&crossed(r(i-1),r(i),55)===-1)return -1;
   return 0;
  };
 }],
 ['inside-bar','Cassure de la bougie mère','Compression','Une bougie entièrement à l’intérieur de la précédente, puis clôture hors des bornes de la bougie mère.',bars=>i=>{
  const [mother,inner,b]=bars.slice(i-2,i+1);
  if(inner.h>=mother.h||inner.l<=mother.l)return 0;
  return b.c>mother.h?1:b.c<mother.l?-1:0;
 }],
 ['sweep-10','Balayage et réintégration 10','Fausse cassure','Une mèche dépasse un extrême des 10 bougies précédentes, puis la clôture revient dans le canal. Une double mèche est ignorée.',bars=>i=>{
  const {high,low}=channel(bars.slice(i-10,i)),b=bars[i];
  if(b.c<=low||b.c>=high)return 0;
  const up=b.l<low,down=b.h>high;
  return up===down?0:up?1:-1;
 }],
];
const methods=new Map(definitions.map(([id,_n,_f,_r,evaluer])=>[id,evaluer]));
const strategies=Object.freeze(definitions.map(([id,titre,famille,regle])=>Object.freeze({id,titre,famille,regle,version:VERSION})));
const valid=b=>b?.closed===true&&Number.isSafeInteger(b.t)&&b.t>=0&&[b.o,b.h,b.l,b.c].every(x=>Number.isFinite(x)&&x>0)&&b.l<=Math.min(b.o,b.c)&&b.h>=Math.max(b.o,b.c);
const identity=bars=>createHash('sha256').update(JSON.stringify(bars.map(({t,o,h,l,c})=>[t,o,h,l,c]))).digest('hex');

// Diagnostic de la dernière clôture disponible, sans changement de registre.
function observer(candles,{step,now}={}){
 if(!Number.isSafeInteger(step)||step<=0||!Number.isSafeInteger(now)||
  !Array.isArray(candles)||candles.length<CONFIG.chauffe||candles.length>800||
  !candles.every(valid)||candles.some((b,i)=>b.t+step>now||(i>0&&(b.t<=candles[i-1].t||(b.t-candles[i-1].t)%step!==0))))
  throw new Error('Historique clôturé insuffisant, incohérent ou futur.');
 const i=candles.length-1,b=candles[i],clotureAt=b.t+step;
 if(now-clotureAt>=step)throw new Error('Dernière clôture périmée.');
 if(candles.slice(-3).some((x,j,arr)=>j>0&&x.t-arr[j-1].t!==step))
  throw new Error('Dernières bougies discontinues.');
 const lectures=strategies.map(({id,titre,version})=>{
  const side=methods.get(id)(candles)(i);
  return {id,titre,version,lecture:side>0?'detection_haussiere':side<0?'detection_baissiere':'aucun_motif'};
 });
 return {clotureAt,lectures,empreinte:identity(candles),mode:'observation_recherche',
   publication:{eligible:false,envoiEffectue:false,motif:'Les stratégies de recherche ne publient aucune alerte externe.'},ordres:false};
}

// Simulation uniquement : deux demi-positions, même stop initial, aucun
// déplacement implicite. En cas d'ordre intrabougie inconnu, le stop prime.
const MODE_SORTIE = Object.freeze({ UNIQUE:'unique', DOUBLE:'tp1_tp2' });
const niveauObjectif=(entry,side,dist,cost,r)=>entry+side*(r*(dist+cost)+cost);
function sortieDouble(trade,b,{coutPrix,step,index}){
 const {side,entree,stop,tp1,tp2,risquePrix}=trade;
 const legs=trade.executions;
 const reste=()=>1-legs.reduce((x,j)=>x+j.part,0);
 function fermer(niveau,prix,part,at){
  if(part>0)legs.push({niveau,prix,part,at,netR:part*(side*(prix-entree)-coutPrix)/(risquePrix+coutPrix)});
 }
 const at=b.t+step,hit=(p)=>side>0?b.h>=p:b.l<=p;
 const stopOuverture=side*(b.o-stop)<=0;
 if(stopOuverture){
  fermer('SL',b.o,reste(),b.t);
  return {motif:'stop_ouverture',ambigu:false};
 }
 // Un objectif franchi à l’ouverture précède les extrêmes de la bougie.
 if(!legs.length&&side*(b.o-tp1)>=0)fermer('TP1',tp1,.5,b.t);
 if(side*(b.o-tp2)>=0){fermer('TP2',tp2,reste(),b.t);return {motif:'tp2_ouverture',ambigu:false};}
 const hitStop=side>0?b.l<=stop:b.h>=stop;
 if(hitStop){
  const ambigu=hit(legs.length?tp2:tp1);
  fermer('SL',stop,reste(),at);
  return {motif:ambigu?'stop_prioritaire':'stop',ambigu};
 }
 if(!legs.length&&hit(tp1))fermer('TP1',tp1,.5,at);
 if(hit(tp2)){fermer('TP2',tp2,reste(),at);return {motif:'tp2',ambigu:false};}
 if(index-trade.index+1>=CONFIG.dureeMax){
  fermer('DUREE',b.c,reste(),at);
  return {motif:'duree',ambigu:false};
 }
 return null;
}

function replay(candles,id,{step,coutPrix,modeSortie=MODE_SORTIE.UNIQUE,stopAtr=CONFIG.stopAtr,allowReopenOffset=false}={}){
 const preparer=methods.get(id);
 if(!Number.isFinite(stopAtr)||stopAtr<1||stopAtr>2)throw Error('Multiplicateur ATR de recherche hors limites (1–2)');
 if(!Object.values(MODE_SORTIE).includes(modeSortie)||!preparer||!Number.isSafeInteger(step)||step<=0||!Number.isFinite(coutPrix)||coutPrix<0||coutPrix>1e6)
  throw new Error('Stratégie, unité et coût aller-retour explicite requis.');
 if(!Array.isArray(candles)||candles.length<CONFIG.chauffe+2||candles.length>MAX_REPLAY_CANDLES||
   !candles.every(valid)||candles.some((b,i)=>{if(i===0)return false;const dt=b.t-candles[i-1].t;return dt<=0||dt<step||((!allowReopenOffset||dt<=step)&&dt%step!==0);}))
  throw new Error('Historique clôturé insuffisant, invalide ou mal aligné.');
 const evaluer=preparer(candles),atr=atrParBougie(candles,CONFIG.atr);
 let pending=null, trade=null, gapEntrees=0, gapPositions=0, plansRefuses=0, stopsAmbigus=0, ouvert=0, signaux=0;
 const trades=[];
 for(const [i,b] of candles.entries()){
  const gap=i>0&&b.t-candles[i-1].t!==step;
  if(gap){if(trade)gapPositions++;if(pending)gapEntrees++;trade=pending=null;}
  if(pending&&!trade){
   const {side,dist,decisionAt}=pending,entry=b.o;
   const stop=entry-side*dist,target=niveauObjectif(entry,side,dist,coutPrix,CONFIG.objectifNetR);
   const tp1=niveauObjectif(entry,side,dist,coutPrix,1);
   if(stop>0&&target>0&&Number.isFinite(stop)&&Number.isFinite(target)&&entry!==stop&&entry!==target)
     trade={side,decisionAt,entree:entry,entreeAt:b.t,stop,target,index:i,risquePrix:dist,
       ...(modeSortie===MODE_SORTIE.DOUBLE?{tp1,tp2:target,executions:[]}:{})};
   else plansRefuses++;
   pending=null;
  }
  if(trade&&modeSortie===MODE_SORTIE.DOUBLE){
   const result=sortieDouble(trade,b,{coutPrix,step,index:i});
   if(result){
    if(result.ambigu)stopsAmbigus++;
    const {side,entree,stop,tp1,tp2,index,risquePrix,...proof}=trade;
    const last=proof.executions.at(-1);
    trades.push({...proof,direction:side>0?'achat':'vente',entree,stop,tp1,tp2,target:tp2,
      sortie:last.prix,sortieAt:last.at,motif:result.motif,netR:proof.executions.reduce((sum,x)=>sum+x.netR,0)});
    trade=null;
   }
  }else if(trade){
   const {side,stop,target,entree,risquePrix,index,...proof}=trade;
   const hitStop=side>0?b.l<=stop:b.h>=stop,hitTarget=side>0?b.h>=target:b.l<=target;
   const atStop=side*(b.o-stop)<=0,atTarget=side*(b.o-target)>=0;
   let sortie=null,motif;
   if(atStop){sortie=b.o;motif='stop_ouverture';}
   else if(atTarget){sortie=target;motif='objectif_ouverture';}
   else if(hitStop){if(hitTarget)stopsAmbigus++;sortie=stop;motif=hitTarget?'stop_prioritaire':'stop';}
   else if(hitTarget){sortie=target;motif='objectif';}
   else if(i-index+1>=CONFIG.dureeMax){sortie=b.c;motif='duree';}
   if(sortie!==null){
    trades.push({...proof,direction:side>0?'achat':'vente',entree,stop,target,sortie,
      sortieAt:b.t+step,motif,netR:(side*(sortie-entree)-coutPrix)/(risquePrix+coutPrix)});
    trade=null;
   }
  }
  if(i>=CONFIG.chauffe-1&&!trade){
   const side=evaluer(i);
   if(side){
    signaux++;
    const dist=stopAtr*atr[i];
    if(Number.isFinite(dist)&&dist>0)pending={side,dist,decisionAt:b.t+step};
    else plansRefuses++;
   }
  }
 }
 if(trade)ouvert=1;
 const n=trades.length, net=trades.reduce((s,t)=>s+t.netR,0);
 const gains=trades.filter(x=>x.netR>0),pertes=trades.filter(x=>x.netR<0);
 let equity=0,peak=0,drawdown=0;
 for(const t of trades){equity+=t.netR;peak=Math.max(peak,equity);drawdown=Math.max(drawdown,peak-equity);}
 return {id,version:VERSION,mode:'recherche_seulement',ordres:false,modeSortie,signaux,clotures:n,
  suspens:ouvert+(pending?1:0),gapEntrees,gapPositions,plansRefuses,stopsAmbigus,
  metriques:{netR:n?net:null,esperanceR:n?net/n:null,winRate:n?gains.length/n:null,drawdownR:n?drawdown:null,
   profitFactor:pertes.length?gains.reduce((s,t)=>s+t.netR,0)/-pertes.reduce((s,t)=>s+t.netR,0):null},
  trades};
}
module.exports={strategies,CONFIG,VERSION,MAX_REPLAY_CANDLES,MODE_SORTIE,replay,observer,identity};
