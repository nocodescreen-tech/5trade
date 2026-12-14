'use strict';
const History=require('../data-engine/research-candles');
const Fractal=require('../engine/fractal-trend-research');
const Ob=require('../engine/ob-five-research');
const scope={symbole:'R_75',provider:'deriv',tf:'5m'};
const steps={'5m':300000,'15m':900000,'1h':3600000,'4h':14400000};
const key=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
const models=[
 {id:'fractal',titre:'fractal trend strategy - scalping intraday',units:['5m','15m'],minimum:200},
 {id:'ob5',titre:'retournement et continuation sur ob 5 etoiles',units:['5m','15m','1h','4h'],minimum:50}
];
function tail(rows,tf,at){
 const dt=steps[tf],eligible=rows.filter(b=>b.t+dt<=at);
 let i=eligible.length-1;
 while(i>0&&eligible[i].t-eligible[i-1].t===dt)i--;
 return eligible.slice(Math.max(0,i));
}
async function lire({market,symboles,profils,clock=Date.now}){
 if(!symboles.some(x=>x?.symbol===scope.symbole&&x.provider===scope.provider))return [];
 const chosen=models.map(model=>({model,profile:profils.find(p=>key(p.titre)===model.titre)})).filter(x=>x.profile);
 if(!chosen.length)return [];
 // Each unique horizon is fetched at most once; a failed H4 should not
 // prevent evaluation of Fractal M5/M15.
 const units=[...new Set(chosen.flatMap(x=>x.model.units))];
 const data=Object.fromEntries(await Promise.all(units.map(async tf=>{
  try{
   const r=await market.getCandles(scope.symbole,tf,300,scope.provider);
   if(r?.offline||r?.proxy||r?.provider!==scope.provider||!['rest','live'].includes(r?.source)||
      !Array.isArray(r.candles)||r.candles.length>300||r.candles.some(b=>b?.provider&&b.provider!==scope.provider))
    return [tf,null];
   return [tf,History.prepare(r.candles,{step:steps[tf],provider:scope.provider,now:clock()}).candles];
  }catch{return [tf,null];}
 })));
 const now=clock();
 return chosen.map(({model,profile})=>{
  const base={...scope,id:profile.id,titre:profile.titre,diagnostic:model.id,unites:model.units,minimum:model.minimum,
   statut:'non_evalue',mode:'hypothese_recherche',observeAt:now,clotureAt:null,retenues:0,publication:false,ordres:false};
  const unavailable=model.units.filter(tf=>!data[tf]?.length);
  if(unavailable.length)return {...base,raison:'Clôtures Deriv non vérifiables : '+unavailable.join(', ')+'.'};
  const at=data['5m'].at(-1).t+steps['5m'];
  const rows=Object.fromEntries(model.units.map(tf=>[tf,tail(data[tf],tf,at)]));
  const meta={...base,clotureAt:at,retenues:rows['5m'].length};
  if(at>now||now-at>=steps['5m'])return {...meta,raison:'Dernière clôture M5 périmée ou indisponible.'};
  if(rows['5m'].length<model.minimum)return {...meta,raison:'Pas assez de clôtures M5 consécutives.'};
  try {
   if(model.id==='fractal'){
    const r=Fractal.inspect({bars:rows['5m'],higherBars:rows['15m'],step:steps['5m'],higherStep:steps['15m'],asOf:now});
    return {...meta,raison:r.raison||'Cassure structurelle observée, règles complètes non évaluées.',
     statut:r.metrics?.ema200!==null&&['haussiere','baissiere','mixte'].includes(r.metrics?.confirmation)&&
     !String(r.raison).includes('non vérifiable')?'evalue':'non_evalue'};
   }
   const r=Ob.observerFiche({H4:rows['4h'],H1:rows['1h'],M15:rows['15m'],M5:rows['5m']},{at});
   const nonEvalue=r.etape==='donnees'||/absente|incomplet|continu requis/.test(r.raison||'');
   return {...meta,raison:r.raison,statut:nonEvalue?'non_evalue':'evalue'};
  }catch{return {...meta,raison:'Historique incompatible avec le moteur.'};}
 });
}
module.exports={lire};
