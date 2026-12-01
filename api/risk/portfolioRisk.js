'use strict';
// Local journal model, not a broker margin calculation. No diversification
// discount on worst-case stop losses. Unknown entries never authorize risk.
const {deviseDe}=require('../core/instruments');
const numeric=v=>typeof v==='number'&&Number.isFinite(v)?v:null;
function montant(pos){
 const r=numeric(pos?.risk),s=numeric(pos?.size);
 const x=r>0&&s>0?r*s:null;
 return Number.isFinite(x)&&x>0?x:null;
}
function risqueTotal(positions,capital){
 if(!Array.isArray(positions)||!Number.isFinite(capital)||capital<=0)return {risqueTotalPct:null,risqueAjustePct:null,risqueConnuPct:null,complete:false,nonChiffrees:null,reductionCorrelation:0,detail:[],raison:'Capital ou positions invalides'};
 let total=0,unknown=0;
 const detail=positions.map(p=>{
  const x=montant(p);
  if(x===null){unknown++;return {pair:p?.pair,direction:p?.direction,risquePct:null,risqueMontant:null,motif:'Risque ou taille non chiffré'};}
  const pct=x/capital*100;
  if(!Number.isFinite(pct)){unknown++;return {pair:p?.pair,risquePct:null,risqueMontant:null,motif:'Montant hors limites'};}
  total+=pct;return {pair:p.pair,direction:p.direction,risquePct:pct,risqueMontant:x};
 });
 const known=unknown===positions.length&&positions.length?null:Number.isFinite(total)?total:null;
 const complete=unknown===0&&known!==null;
 return {risqueTotalPct:known,risqueConnuPct:known,risqueAjustePct:complete?known:null,complete,nonChiffrees:unknown,reductionCorrelation:0,detail,mode:'journal_local_unites_prix',...(complete?{}:{raison:'Risque total non vérifiable : une ou plusieurs positions non chiffrées'})};
}
function peutOuvrirPosition({positionsExistantes,capital,nouvelleRisquePct,limitePct=5}){
 const r=risqueTotal(positionsExistantes,capital);
 if(!r.complete||!Number.isFinite(nouvelleRisquePct)||nouvelleRisquePct<=0||!Number.isFinite(limitePct)||limitePct<=0||limitePct>100)return {ok:false,raison:r.raison||'Risque ou limite invalide',risqueTotalPct:null,limitePct};
 const future=r.risqueConnuPct+nouvelleRisquePct;
 const ok=Number.isFinite(future)&&future<=limitePct;
 return {ok,raison:'Risque cumulé '+future.toFixed(3)+' % '+(ok?'≤':'hors limite de')+' '+limitePct+' %',risqueTotalPct:future,limitePct};
}
function risqueParDevise(positions,capital){
 const r=risqueTotal(positions,capital);
 if(!r.complete)return {};
 const out=Object.create(null);
 for(const d of r.detail){const key=deviseDe(d.pair);out[key]=(out[key]||0)+d.risquePct;}
 return out;
}
module.exports={risqueTotal,peutOuvrirPosition,risqueParDevise,montant};
