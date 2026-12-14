'use strict';
const step=300000;
const variant=Object.freeze({lookback:12,zoneAtr:.5,stopAtr:.1,targetR:2,maxBars:24});
function setup(c,prefix,atr,variantConfig=variant){
 const p=c?.pivotOppose, current=prefix.at(-1);
 if(!p||!current||!(atr>0))return null;
 const up=c.sens==='haussiere',sz=variantConfig.zoneAtr*atr;
 const bars=prefix.slice(-(variantConfig.lookback+1),-1).filter(b=>b.t>=p.confirmedAt);
 if(!bars.some(b=>b.l<=p.price+sz&&b.h>=p.price-sz))return null;
 const stop=p.price+(up?-1:1)*variantConfig.stopAtr*atr;
 return {up,stop};
}
function sortie(plan,rows,i,end,config=variant){
 const signal=rows[i],fill=rows[i+1],sgn=plan.up?1:-1;
 if(!fill||fill.t!==signal.t+step||fill.t+step>end)return {status:'censure',next:i};
 const entry=fill.o,risk=(entry-plan.stop)*sgn;
 if(!(risk>0))return {status:'ouverture_hors_risque',next:i};
 const target=entry+sgn*risk*config.targetR;
 for(let j=i+1;j<=i+config.maxBars;j++){
  const b=rows[j];
  if(!b||b.t!==rows[j-1].t+step||b.t+step>end)return {status:'censure',next:j-1};
  const s=plan.up?b.l<=plan.stop:b.h>=plan.stop;
  const t=plan.up?b.h>=target:b.l<=target;
  if((b.o-plan.stop)*sgn<=0)return {status:'stop',next:j,brutR:(b.o-entry)*sgn/risk};
  if((b.o-target)*sgn>=0)return {status:'objectif',next:j,brutR:config.targetR};
  if(s)return {status:t?'double_touche_stop_prioritaire':'stop',next:j,brutR:-1};
  if(t)return {status:'objectif',next:j,brutR:config.targetR};
  if(j===i+config.maxBars)return {status:'delai',next:j,brutR:(b.c-entry)*sgn/risk};
 }
}
module.exports={variant,setup,sortie};
