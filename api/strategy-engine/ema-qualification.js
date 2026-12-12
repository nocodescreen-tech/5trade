'use strict';
const { createHash }=require('node:crypto');
const { prepare }=require('../data-engine/research-candles');
const { ema }=require('../engine/indicators');
const { ruleEmaCross }=require('../engine/signals');
const { classifier }=require('../market-intelligence/instrument-classifier');

const UT=Object.freeze({'5m':300000,'15m':900000,'1h':3600000,'4h':14400000});
const MAX=800, MIN=400, WARM=100, MIN_HOLDOUT=100;
const VERSION='1.0.0';
const fail=(message,status=422)=>Object.assign(Error(message),{status});

function verifierCible({symbol,provider,tf}={},actifs=[]){
  if(typeof symbol!=='string'||typeof provider!=='string'||!Object.hasOwn(UT,tf)||
    !actifs.some(x=>x?.actif!==false&&x.symbol===symbol&&x.provider===provider))
    throw fail('Paire, fournisseur et unité exacts requis dans les instruments actifs.');
  const classe=classifier(symbol,{provider}).classe;
  if(!['forex','metaux','crypto','indices','energie'].includes(classe))
    throw fail('Marché non couvert pour cette qualification EMA.');
  return {symbol,provider,tf,classe};
}
function compilerRapport(cible, flux, now=Date.now()){
  const step=UT[cible.tf];
  if(!step||!Number.isSafeInteger(now)||flux?.provider!==cible.provider||flux.offline||
     !['live','rest'].includes(flux.source)||!Array.isArray(flux.candles)||flux.candles.length>MAX||
     flux.candles.some(x=>x?.provider&&x.provider!==cible.provider))
    throw fail('Provenance fournisseur non vérifiée. Aucun cache de secours.',503);
  const {candles,horsGrille}=prepare(flux.candles,{provider:cible.provider,step,now});
  if(candles.length<MIN)throw fail('Historique clôturé insuffisant : au moins 400 bougies requises.');
  if(candles.some((x,i)=>x.t%step!==0||i>0&&(x.t-candles[i-1].t)%step!==0))
    throw fail('Des clôtures sortent de la grille de cette unité.');
  const split=Math.min(candles.length-MIN_HOLDOUT,Math.floor(candles.length*.7));
  const fast=ema(candles,9),slow=ema(candles,21);
  const counts=()=>({haussiers:0,baissiers:0,exclusApresTrou:0,comparaisons:0});
  const train=counts(),holdout=counts();
  let discrepancies=0;
  for(let i=WARM;i<candles.length;i++){
    const out=i<split?train:holdout;
    if(candles[i].t-candles[i-1].t!==step){out.exclusApresTrou++;continue;}
    const prev=fast[i-9]-slow[i-21], next=fast[i-8]-slow[i-20];
    const expected=prev<=0&&next>0?'BUY':prev>=0&&next<0?'SELL':null;
    // Compare reference batch with the actual runtime rule receiving only the prefix.
    const got=ruleEmaCross(candles.slice(0,i+1))?.direction||null;
    if(got!==expected)discrepancies++;
    out.comparaisons++;
    if(got==='BUY')out.haussiers++;
    if(got==='SELL')out.baissiers++;
  }
  const last=candles.at(-1).t+step;
  const empreinte=createHash('sha256').update(JSON.stringify([cible,
    candles.map(({t,o,h,l,c})=>[t,o,h,l,c])])).digest('hex');
  const complete=discrepancies===0&&holdout.haussiers>0&&holdout.baissiers>0;
  return {version:VERSION,regle:'R9',reference:'EMA 9/21 · croisement à la clôture, distinct du BOS (R2)',
    ...cible,source:flux.source,clotures:candles.length,horsGrille,empreinte,dernierCloseAt:last,
    fluxFrais:now>=last&&now-last<step,
    entrainement:{debut:candles[WARM].t+step,fin:candles[split-1].t+step,...train},
    horsEchantillon:{debut:candles[split].t+step,fin:last,...holdout},
    discrepancies,coherenceTechnique:complete,publication:false,ordres:false,
    limites:['Vérification de concordance uniquement.','Ni coûts d’exécution, ni rentabilité mesurés.',
      'La validation d’une fiche complète et de la chaîne d’alertes reste séparée.']};
}
module.exports={UT,MAX,verifierCible,compilerRapport};
