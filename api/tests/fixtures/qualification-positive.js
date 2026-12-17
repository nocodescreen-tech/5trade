'use strict';
function bars(length=2403,now=Date.UTC(2026,0,20,12)){
 let open=10000;
 return Array.from({length},(_,i)=>{
  const phase=i%16,index=Math.floor(i/16),loses=index%5===0;
  // Deliberately invented history: one displacement every block; subsequent
  // bars can reach take-profit or stop. Never market data or evidence of edge.
  const delta=phase===2?32:phase>=3&&phase<=6&&!loses?10:1.5+Math.sin((i+1)*14.7)*.35;
  const row={t:now-(length-i)*300_000,o:open,c:open+delta,
   h:Math.max(open,open+delta)+3.5,l:Math.min(open,open+delta)-3.5,provider:'binance',closed:true};
  if(phase===3){if(loses)row.l-=48;else row.h+=15;}
  open=row.c;return row;
 });
}
const scope={id:'qa-preuves',symbol:'BTCUSDT',provider:'binance',tf:'5m'};
const doc={id:scope.id,title:'Fixture déplacement uniquement',type:'strategy',actif:true,marches:['crypto'],
 moteur:{regles:['R7'],obligatoires:['R7'],seuilRegles:1,seuilForce:.55,timeframes:{execution:['5m']}}};
const fees={parSymbole:{BTCUSDT:{spread:.8,commissionPct:0,glissement:.25}}};
module.exports={bars,scope,doc,fees};
