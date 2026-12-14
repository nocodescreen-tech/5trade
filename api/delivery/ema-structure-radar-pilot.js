'use strict';
const History=require('../data-engine/research-candles');
const Ema=require('../engine/ema-structure-research');
const {verifiedClosedGaps}=require('../data-engine/radar-session-quality');
const scope={symbole:'frxEURUSD',provider:'deriv',tf:'15m',pivot:2};
const step=900000;
const {uniqueTitle}=require('./profile-surveillance-cycle');
async function lire({market,symboles,profils,clock=Date.now,now=clock(),sessionMode=process.env.RADAR_DERIV_EURUSD_SESSION??'1'}){
 const doc=uniqueTitle(profils,'ema 9/21 crossover + structure de marche');
 if(!doc||!symboles.some(x=>x?.symbol===scope.symbole&&x.provider===scope.provider))return null;
 const base={...scope,id:doc.id,titre:doc.titre,publication:false,ordres:false,minimum:Ema.MIN,
   mode:'hypothese_recherche',observeAt:now,clotureAt:null,retenues:0,statut:'non_evalue'};
 try {
  const r=await market.getCandles(scope.symbole,scope.tf,300,scope.provider);
  now=clock();
  if(r?.offline||r?.proxy||r?.provider!==scope.provider||!['live','rest'].includes(r?.source)||
    !Array.isArray(r?.candles)||r.candles.length>300||r.candles.some(b=>b?.provider&&b.provider!==scope.provider))
   return {...base,observeAt:now,raison:'Fournisseur, provenance ou historique non vérifiables.'};
  const {candles}=History.prepare(r.candles,{provider:scope.provider,step,now});
  const last=candles.at(-1);
  const close=last?last.t+step:null;
  if(close===null||now-close>=step)return {...base,observeAt:now,clotureAt:close,raison:'Clôture absente ou périmée.'};
  let i=candles.length-1;
  while(i>0&&candles[i].t-candles[i-1].t===step)i--;
  const continuous=candles.length-i;
  let retained=candles.slice(i), confirmed=0;
  // The recent tail stays continuous. Only the earlier warm-up may bridge
  // a fully documented closure, never an in-session hole.
  if(continuous>=2*scope.pivot+2&&continuous<Ema.MIN&&candles.length>=Ema.MIN){
   const window=candles.slice(-Ema.MIN);
   const evidence=await verifiedClosedGaps({market,symbol:scope.symbole,requestedProvider:scope.provider,
    feed:r,tf:scope.tf,rows:window,now,mode:sessionMode});
   now=clock();
   if(now-close>=step)return {...base,observeAt:now,clotureAt:close,raison:'Clôture périmée pendant la vérification du calendrier.'};
   if(evidence){retained=window;confirmed=evidence.closedConfirmed;}
  }
  const o=Ema.observer(retained,{step,swingsWindow:scope.pivot,at:now});
  const raison={
    historique_insuffisant:'Pas assez de clôtures consécutives.',
    range:'Pas de tendance exploitable.',
    structure_indeterminee:'Structure indéterminée.',
    croisement_absent:'Aucun croisement à cette clôture.',
    croisement_hors_structure:'Croisement écarté : contraire à la structure.'
  }[o.raison]||(o.entree?'Motif de recherche détecté.':'Règles non concluantes.');
  return {...base,observeAt:now,clotureAt:close,retenues:retained.length,statut:o.statut,raison,
    ...(o.statut==='evalue'&&o.clotureAt===close?{regles:{
      version:'ema-structure-observation-v1',structure:o.structure,
      croisement:o.croisement==='BUY'?'hausse':o.croisement==='SELL'?'baisse':'aucun',
      alignement:o.entree?'confirme':o.raison==='croisement_hors_structure'?'oppose':'non_confirme'
    }}:{}),
    ...(confirmed?{fermeturesConfirmees:confirmed,consecutivesRecentes:continuous}:{})};
 }catch(e){return {...base,observeAt:clock(),raison:'Données Deriv insuffisantes ou non vérifiables.'};}
}
module.exports={lire};
