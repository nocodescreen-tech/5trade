'use strict';

// Rejeu d'un ordre papier. Aucun accès au courtier, au compte ou au registre.
function replay(candles,p,{step}={}){
 if(!p||!['BUY','SELL'].includes(p.side)||!Number.isSafeInteger(p.decisionAt)||
  ![p.size,p.stopDistance,p.targetDistance,p.cost].every(Number.isFinite)||
  !(p.size>0&&p.stopDistance>0&&p.targetDistance>0&&p.cost>=0)||
  Math.max(p.size,p.stopDistance,p.targetDistance,p.cost)>1e6||!Number.isSafeInteger(step)||step<=0)
  throw Error('Paramètres papier invalides.');
 const ok=b=>b?.closed===true&&Number.isSafeInteger(b.t)&&[b.o,b.h,b.l,b.c].every(x=>Number.isFinite(x)&&x>0)&&
  b.l<=Math.min(b.o,b.c)&&b.h>=Math.max(b.o,b.c);
 if(!Array.isArray(candles)||candles.length>800||!candles.every((b,i)=>ok(b)&&(!i||b.t>candles[i-1].t)))
  throw Error('Historique non vérifié.');
 const anchor=candles.findIndex(b=>b.t+step===p.decisionAt);
 if(anchor<0)throw Error('La clôture sélectionnée ne figure pas dans cet historique.');
 const after=candles.slice(anchor+1,anchor+25);
 const common={mode:'ordre_papier_sur_historique',ordreCourtier:false,livraison:false,decisionAt:p.decisionAt,coutPrix:p.cost};
 if(!after.length||after[0].t!==p.decisionAt)return {...common,statut:'non_execute',motif:'Aucune ouverture suivante contiguë.'};
 const entry=after[0].o,dir=p.side==='BUY'?1:-1,stop=entry-dir*p.stopDistance,target=entry+dir*p.targetDistance;
 if(stop<=0||target<=0||![stop,target].every(Number.isFinite)||stop===entry||target===entry)
  throw Error('Stop ou objectif incompatible avec le prix simulé.');
 const plan={...common,entree:entry,stop,objectif:target,entreeAt:after[0].t,taille:p.size,cote:p.side};
 for(let i=0;i<after.length;i++){
  const b=after[i];
  if(b.t!==p.decisionAt+i*step)return {...plan,statut:'indetermine',motif:'Historique discontinu avant la fin.'};
  const stopHit=dir>0?b.l<=stop:b.h>=stop,tpHit=dir>0?b.h>=target:b.l<=target;
  let exit=null,motif;
  if(dir*(b.o-stop)<=0){exit=b.o;motif:'Stop à l’ouverture';}
  else if(dir*(b.o-target)>=0){exit=target;motif:'Objectif à l’ouverture';}
  else if(stopHit){exit=stop;motif=tpHit?'Stop retenu (double touche intrabougie)':'Stop';}
  else if(tpHit){exit=target;motif='Objectif';}
  else if(i===23){exit=b.c;motif:'Durée maximale de 24 bougies';}
  if(exit!==null)return {...plan,statut:'cloture',sortie:exit,sortieAt:b.t+step,motif,resultatNet:(dir*(exit-entry)-p.cost)*p.size};
 }
 return {...plan,statut:'non_cloture',motif:'Pas d’issue dans les clôtures disponibles.'};
}
module.exports={replay};
