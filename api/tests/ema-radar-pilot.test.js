'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Scan=require('../delivery/scan');
const P=require('../delivery/ema-structure-radar-pilot');
const title='EMA 9/21 Crossover + Structure de Marché';
const mark={symbol:'frxEURUSD',provider:'deriv'};
const p={titre:title,id:'ema-source',executable:false};
const step=900000,now=Date.UTC(2026,11,14,10,30,2);
const feed=n=>({provider:'deriv',source:'rest',candles:Array.from({length:n},(_,i)=>{
 const c=1.1+Math.sin(i/6)*.002+i*.00001;
 return {t:now-2000-(n-i)*step,closed:true,o:c,c,h:c+.001,l:c-.001,v:20};
})});
test('automatic Radar actually runs the EMA structure rule with no alert or ranking',async()=>{
 let calls=0;
 const market={listSymbols:()=>[mark],TF_MS:{'15m':step},getCandles:async(...a)=>{
  assert.deepEqual(a,['frxEURUSD','15m',300,'deriv']);calls++;return feed(120);
 }};
 const cycle=await Scan.scanComplet({market,mode:Scan.MODES_SCAN.SURVEILLANCE,symbolesAutorises:[mark],clock:()=>now,
  strategies:[p],radarRecherche:true,signals:{decider:()=>assert.fail('wrong engine')},observer:()=>assert.fail('not an alert')});
 assert.equal(calls,1);
 const ep=cycle.recherche.piloteImporte;
 const normalized=require('../data-engine/research-candles').prepare(feed(120).candles,{provider:'deriv',step,now});
 const expected=require('../engine/ema-structure-research').observer(normalized.candles,{step,swingsWindow:2,at:now});
 assert.equal(ep.clotureAt,expected.clotureAt);
 assert.deepEqual(ep.regles,{version:'ema-structure-observation-v1',structure:expected.structure,
  croisement:expected.croisement==='BUY'?'hausse':expected.croisement==='SELL'?'baisse':'aucun',
  alignement:expected.entree?'confirme':expected.raison==='croisement_hors_structure'?'oppose':'non_confirme'});
 assert.equal(cycle.signaux,0);
 assert.deepEqual(cycle.resultats,[]);
 assert.deepEqual([cycle.recherche.piloteImporte.statut,cycle.recherche.piloteImporte.retenues,
  cycle.recherche.piloteImporte.publication,cycle.recherche.piloteImporte.ordres],['evalue',120,false,false]);
});
test('short history stays inconclusive; exact source and active fiche required',async()=>{
 let calls=0;
 const market={getCandles:async()=>{calls++;return feed(34);}};
 const go=(profils,symboles)=>P.lire({market,profils,symboles,clock:()=>now});
 assert.equal(await go([], [mark]),null);
 assert.equal(await go([p], [{...mark,provider:'other'}]),null);
 let out=await go([p],[mark]);
 assert.deepEqual([out.statut,out.retenues,out.minimum],['non_evalue',34,60]);
 assert.equal(calls,1);
 const wrong=await P.lire({market:{getCandles:async()=>({...feed(120),source:'cache'})},profils:[p],symboles:[mark],clock:()=>now});
 assert.equal(wrong.statut,'non_evalue');
 assert.equal(wrong.clotureAt,null);
 assert.equal(wrong.regles,undefined);
 assert.equal(out.regles,undefined);
});

const fridayEnd=Date.parse('2026-12-11T22:00:00Z');
const mondayStart=Date.parse('2026-12-14T00:00:00Z');
function reopening({missing=false,unknown=false,stale=false}={}){
 let instant=now, requests=0;
 const all=[
  ...Array.from({length:80},(_,i)=>fridayEnd-(80-i)*step),
  ...Array.from({length:42},(_,i)=>mondayStart+i*step).filter((_,i)=>!missing||i!==5)
 ].map(t=>({t,closed:true,o:1.1,c:1.1,h:1.101,l:1.099,v:10}));
 const market={getCandles:async()=>({...feed(0),candles:all}),providerById:()=>({id:'deriv',_askOnce:async({trading_times:day})=>{
  requests++;
  if(stale)instant+=step;
  const times=['2026-12-12','2026-12-13'].includes(day)?{open:['--'],close:['--']}:
    {open:['00:00:00'],close:[day==='2026-12-11'?'22:00:00':'23:59:59']};
  return {echo_req:{trading_times:unknown?'2026-12-10':day},trading_times:{markets:[{submarkets:[{symbols:[
    {underlying_symbol:'frxEURUSD',trading_days:['Mon','Tue','Wed','Thu','Fri'],times}
  ]}]}]}};
 }})};
 return {run:sessionMode=>P.lire({market,symboles:[mark],profils:[p],clock:()=>instant,sessionMode}),requests:()=>requests};
}
test('real aligned closes separated only by a proven closure can warm up EMA',async()=>{
 const e=reopening(),r=await e.run('1');
 assert.deepEqual([r.statut,r.retenues,r.consecutivesRecentes,r.fermeturesConfirmees],['evalue',60,42,200]);
 assert.equal(r.clotureAt,now-2000);
 assert.equal(r.publication,false);
 assert.equal(r.ordres,false);
 assert.equal(e.requests(),3);
});
test('unknown schedule, real hole, switch off or stale close cannot bridge the gap',async()=>{
 for(const flags of [{missing:true},{unknown:true},{stale:true},{}]){
  const e=reopening(flags), r=await e.run(Object.keys(flags).length?'1':'0');
  assert.equal(r.statut,'non_evalue',JSON.stringify(flags));
  assert.equal(r.fermeturesConfirmees,undefined);
  if(!Object.keys(flags).length) assert.equal(e.requests(),0);
  if(flags.stale) assert.match(r.raison,/périmée pendant/);
 }
});
