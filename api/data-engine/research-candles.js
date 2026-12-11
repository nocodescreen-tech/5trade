'use strict';

// A Deriv stream can emit partial boundary bars a few seconds off the UTC
// grid. Keep the provider's real aligned OHLC; never round or interpolate.
function prepare(raw,{provider,step,now}){
 const closed=raw.filter(x=>x?.closed===true);
 if(!closed.every(b=>Number.isSafeInteger(b.t)&&b.t>=0&&[b.o,b.h,b.l,b.c].every(x=>Number.isFinite(x)&&x>0)&&
   b.l<=Math.min(b.o,b.c)&&b.h>=Math.max(b.o,b.c)))
  throw Error('Historique : bougie clôturée invalide.');
 if(closed.some((b,i)=>i>0&&b.t<=closed[i-1].t))throw Error('Historique : chronologie non fiable.');
 const mature=closed.filter(x=>x.t+step<=now);
 if(provider!=='deriv')return {candles:mature,horsGrille:0};
 const candles=mature.filter(b=>b.t%step===0),horsGrille=mature.length-candles.length;
 if(horsGrille>Math.max(2,Math.min(12,Math.floor(mature.length*.01))))
  throw Error('Trop de bougies Deriv hors grille : historique non vérifiable.');
 return {candles,horsGrille};
}
module.exports={prepare};
