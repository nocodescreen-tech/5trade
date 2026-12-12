'use strict';
const {prepare}=require('../../api/data-engine/research-candles');
const {ruleEmaCross}=require('../../api/engine/signals');
const SYMBOL='frxEURUSD', PROVIDER='deriv', TF='15m', STEP=900000;
const WARM=100, HORIZON=16;
const CANDIDATE='EMA9/21-EURUSD-M15-research-exit-v1';

// Research only. Use the following opening print, never the close used to form a decision.
function observer(bars,{start=0,cross=ruleEmaCross}={}){
  let pending=null,open=null;
  const observations=[];
  const close=(row,reason,fill)=>observations.push({...row,reason,
    exitAt:fill?.t??null,exitOpen:fill?.o??null,netReturn:null});
  for(let i=start;i<bars.length;i++){
    const b=bars[i],prev=bars[i-1];
    if(prev&&b.t!==prev.t+STEP){
      if(open)close(open,'continuite_non_verifiee',null);
      open=pending=null;
      continue;
    }
    if(pending?.action==='exit'&&open){
      close(open,pending.reason,b);open=null;
    }else if(pending?.action==='enter'&&!open){
      open={direction:pending.direction,signalAt:pending.signalAt,entryAt:b.t,entryOpen:b.o,index:i};
    }
    pending=null;
    const d=cross(bars.slice(0,i+1))?.direction;
    if(open){
      const opposed=['BUY','SELL'].includes(d)&&d!==open.direction;
      if(opposed||i-open.index+1>=HORIZON)
        pending={action:'exit',reason:opposed?'croisement_inverse':'horizon_16'};
    }else if(['BUY','SELL'].includes(d)){
      pending={action:'enter',direction:d,signalAt:b.t+STEP};
    }
  }
  if(open)close(open,'fin_de_fenetre_sans_sortie',null);
  return {observations,entreeNonObservee:pending?.action==='enter'};
}
function rapport(input,now=Date.now()){
  if(input?.symbol!==SYMBOL||input?.provider!==PROVIDER||input?.tf!==TF||
     !['live','rest'].includes(input?.source)||input?.offline||
     !Array.isArray(input.candles)||input.candles.length>800||
     input.candles.some(b=>b?.provider&&b.provider!==PROVIDER))
    throw new Error('Instrument EUR/USD M15 Deriv exact et série directe requis.');
  const {candles,horsGrille}=prepare(input.candles,{provider:PROVIDER,step:STEP,now});
  if(candles.length<400)throw new Error('400 bougies clôturées sont requises.');
  const start=Math.floor(candles.length*.7);
  if(start<WARM)throw new Error('Amorçage EMA insuffisant.');
  const r=observer(candles,{start});
  const sorties={};
  for(const o of r.observations)sorties[o.reason]=(sorties[o.reason]||0)+1;
  return {candidate:CANDIDATE,symbol:SYMBOL,provider:PROVIDER,tf:TF,clotures:candles.length,
    horsGrille,periodeHorsEchantillon:{debut:candles[start].t,fin:candles.at(-1).t+STEP},
    sorties,...r,fraisVerifies:false,rentabiliteVerifiee:false,publication:false,ordres:false};
}
module.exports={rapport,observer};
