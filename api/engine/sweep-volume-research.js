'use strict';
// Research-only implementation. Never registers a live strategy or submits orders.
const {volumeProfile}=require('./volumeProfile');
const VERSION='sweep-volume-paper-v1';
const fields={swingWindow:[1,10,true],swingLookback:[10,200,true],volatilityWindow:[3,50,true],contractionRatio:[0.05,1,false],minBodyRatio:[0.05,1,false],profileWindow:[20,200,true],stopBuffer:[0,1e6,false],tp1Fraction:[0.05,0.95,false],maxHolding:[1,200,true],costPoints:[0,1e6,false]};
function validate(p){
  if(!p||typeof p!=='object'||Array.isArray(p))throw Error('Paramètres explicites requis');
  for(const [key,[min,max,integer]] of Object.entries(fields)){
    if(!Number.isFinite(p[key])||p[key]<min||p[key]>max||(integer&&!Number.isInteger(p[key])))throw Error('Paramètre invalide ou absent : '+key);
  }
  if(p.swingLookback<2*p.swingWindow+1)throw Error('Fenêtre swing insuffisante');
  return Object.fromEntries(Object.keys(fields).map(k=>[k,p[k]]));
}
function validBar(c){return c&&c.closed===true&&['t','o','h','l','c','v'].every(k=>Number.isFinite(c[k]))&&c.v>=0&&c.l>0&&c.h>=Math.max(c.o,c.c)&&c.l<=Math.min(c.o,c.c);}
const meanRange=a=>a.reduce((s,c)=>s+c.h-c.l,0)/a.length;
function pivot(bars,w,key){
  for(let i=bars.length-w-1;i>=w;i--){
    const v=bars[i][key];
    if(bars.slice(i-w,i+w+1).every((c,j)=>j===w||(key==='h'?v>c.h:v<c.l)))return {price:v,t:bars[i].t};
  }
  return null;
}
function setup(bars,p){
  const n=bars.length-1,bar=bars[n],prior=bars.slice(0,n);
  const recent=prior.slice(-p.volatilityWindow),earlier=prior.slice(-2*p.volatilityWindow,-p.volatilityWindow);
  if(recent.length!==p.volatilityWindow||earlier.length!==p.volatilityWindow)return null;
  const base=meanRange(earlier);
  if(!(base>0)||meanRange(recent)>base*p.contractionRatio)return null;
  const sw=prior.slice(-p.swingLookback),lo=pivot(sw,p.swingWindow,'l'),hi=pivot(sw,p.swingWindow,'h');
  const range=bar.h-bar.l;
  if(!(range>0)||Math.abs(bar.c-bar.o)/range<p.minBodyRatio)return null;
  const long=lo&&bar.l<lo.price&&bar.c>lo.price&&bar.c>bar.o;
  const short=hi&&bar.h>hi.price&&bar.c<hi.price&&bar.c<bar.o;
  if(!!long===!!short)return null;
  const side=long?1:-1;
  // Only closed bars up to and including the decision candle.
  const history=bars.slice(-p.profileWindow);
  if(history.length<p.profileWindow)return null;
  const vp=volumeProfile(history);
  if(!vp.disponible)return null;
  const stop=long?bar.l-p.stopBuffer:bar.h+p.stopBuffer;
  const tp1=vp.poc,tp2=long?vp.vah:vp.val;
  if(!(stop>0&&side*(bar.c-stop)>0&&side*(tp1-bar.c)>0&&side*(tp2-tp1)>0))return null;
  return {side,stop,tp1,tp2,decisionTime:bar.t,swing:long?lo:hi,volumeMethod:vp.methode};
}
function replay(candles,params){
  const p=validate(params);
  if(!Array.isArray(candles)||candles.length>2400||candles.length<Math.max(2*p.volatilityWindow,p.swingLookback,p.profileWindow)+2)throw Error('Historique insuffisant ou supérieur à 2400 bougies');
  if(!candles.every(validBar)||candles.some((c,i)=>i>0&&c.t<=candles[i-1].t))throw Error('Bougies non clôturées, invalides ou non chronologiques');
  if(!candles.some(c=>c.v>0))throw Error('Volume absent : POC/Value Area non évaluables');
  const trades=[];let position=null,signal=null,rejected=0;
  for(let i=0;i<candles.length;i++){
    const b=candles[i];
    if(signal&&!position){
      const entry=b.o,{side,stop,tp1}=signal;
      if(side*(entry-stop)>0&&side*(tp1-entry)>0&&Math.abs(entry-stop)>p.costPoints){
        position={...signal,entry,entryTime:b.t,entryIndex:i,risk:Math.abs(entry-stop),partial:false,gross:0};
      }else rejected++;
      signal=null;
    }
    if(position){
      const t=position,side=t.side;
      const hitStop=side===1?b.l<=t.stop:b.h>=t.stop;
      const hit1=side===1?b.h>=t.tp1:b.l<=t.tp1;
      const hit2=side===1?b.h>=t.tp2:b.l<=t.tp2;
      let exit=null,reason=null;
      const remaining=()=>t.partial?1-p.tp1Fraction:1;
      // The opening price is known before the intrabar extremes. Credit an
      // already crossed target first, at its limit price (no invented improvement).
      const stopAtOpen=side*(b.o-t.stop)<=0;
      const takePartial=()=>{t.gross+=p.tp1Fraction*side*(t.tp1-t.entry);t.partial=true;};
      if(stopAtOpen){exit=b.o;reason='stop';}
      else{
        if(!t.partial&&side*(b.o-t.tp1)>=0)takePartial();
        if(side*(b.o-t.tp2)>=0&&t.partial){exit=t.tp2;reason='tp2';}
        // Remaining ambiguous intrabar ordering is resolved against the strategy.
        else if(hitStop){exit=t.stop;reason='stop';}
        else{
          if(!t.partial&&hit1)takePartial();
          if(hit2&&t.partial){exit=t.tp2;reason='tp2';}
          else if(i-t.entryIndex+1>=p.maxHolding){exit=b.c;reason='time';}
        }
      }
      if(reason){const gross=t.gross+remaining()*side*(exit-t.entry);trades.push({...t,exit,exitTime:b.t,reason,grossR:gross/t.risk,netR:(gross-p.costPoints)/t.risk});position=null;}
    }
    if(!position&&i<candles.length-1)signal=setup(candles.slice(0,i+1),p);
  }
  const netR=trades.reduce((s,t)=>s+t.netR,0),wins=trades.filter(t=>t.netR>0).length;
  let peak=0,equity=0,drawdownR=0;for(const t of trades){equity+=t.netR;peak=Math.max(peak,equity);drawdownR=Math.max(drawdownR,peak-equity);}
  return {version:VERSION,researchOnly:true,params:p,bougies:candles.length,closed:trades.length,open:position?1:0,rejected,wins,netR,expectancyR:trades.length?netR/trades.length:null,winRate:trades.length?wins/trades.length:null,drawdownR,trades,limitations:['Mono-timeframe uniquement','Volume profile OHLCV estimé, non transaction par transaction','Stop prioritaire si ambiguïté intrabougie','Entrée à la prochaine ouverture ; coût aller-retour explicite','Paramètres proposés à tester, aucun résultat ne valide une stratégie réelle']};
}
module.exports={VERSION,validate,setup,replay};
