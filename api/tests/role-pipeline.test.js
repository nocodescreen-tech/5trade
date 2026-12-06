'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const O=require('../strategy-engine/orchestrateur-tf');
const H=require('../strategy-engine/mtf-history');
const Q=require('../data-engine/quality');
const Signals=require('../engine/signals');
const asOf=Date.UTC(2026,10,12,16),provider='fixture';
const side='BUY';
const candles=(tf,{n=40,bias=1}={})=>{
 const d=O.minutes(tf)*60000;
 return Array.from({length:n},(_,i)=>{
  const last=100+(bias===0?1:bias)*(Math.abs(bias)*i*.30+[0,1,2,3,4,3,2,1][i%8]);
  return {t:asOf-d*(n-i),o:last,c:last,h:last+.2,l:last-.2,closed:true};
 });
};
const profile={
 id:'demo',regles:['R1','R2','R7'],obligatoires:[],seuilRegles:1,seuilForce:.35,
 timeframesDeclares:{context:['H4'],setup:['H1'],confirmation:['M30'],execution:['M15'],refinement:['M5']},
 roleStages:{setup:{regles:['R1']},confirmation:{regles:['R2']},execution:{regles:['R7']},refinement:{regles:['R7']}}
};
const detect=(bars,meta,p,direction=side)=>{
 const rule=p.regles[0];return {direction,status:'confirme',trend:'bullish',confirmations:1,
  rules:[{rule,direction,preuve:'fixture:'+meta.timeframe+':'+bars.at(-1).t,level:101,detail:'fixture contrôlée'}],
  levels:{entry:110,stop:105,target1:120}};
};
function makeDeps(options={}){
 return {
  tf:'15m',at:asOf,provider,symbol:'XAUUSD',qualite:()=>true,
  chargerBougies:async unit=>({provider,candles:candles(unit)}),signals:{detect},...options
 };
}
test('H4 bias uses confirmed pivots, H1 setup and M30 confirmation precede M15; M5 is advisory',async()=>{
 const loads=[],ruleCalls=[],deps=makeDeps({
  chargerBougies:async u=>{loads.push(u);return {provider,candles:candles(u)};},
  signals:{detect(b,m,p){ruleCalls.push([m.timeframe,[...p.regles]]);return detect(b,m,p);}}
 });
 const r=(await O.confluencesDecision([profile],[],deps))['strat:demo'];
 assert.deepEqual(loads,['4h','1h','30m','15m','5m']);
 assert.deepEqual(ruleCalls,[['1h',['R1']],['30m',['R2']],['15m',['R7']],['5m',['R7']]]);
 assert.equal(r.pipeline,'role-v1');
 assert.equal(r.aligne,true);
 assert.equal(r.direction,'BUY');
 assert.equal(r.tfTravail,'M15');
 assert.equal(r.detail[0].status,'contexte');
 assert.equal(r.detail[0].preuves.filter(p=>p.type==='pivot-confirme').length>=4,true);
 assert.equal(r.detail[3].candleCloseAt,asOf);
 assert.deepEqual(r.executionProfile.regles,['R7']);
 assert.equal(r.affinements[0].indicatif,true);
 assert.deepEqual(r.affinements[0].niveauxIndicatifs,{entry:110,stop:105,target1:120});
});
test('M5 being out of reach, counter-directional or unconfigured does not manufacture or veto M15',async()=>{
 let m5Loads=0;
 let r=(await O.confluencesDecision([profile],[],makeDeps({chargerBougies:async u=>{
  if(u==='5m'){m5Loads++;return {provider:'mismatch',candles:candles(u)};}
  return {provider,candles:candles(u)};
 }})))['strat:demo'];
 assert.equal(r.aligne,true);
 assert.match(r.affinements[0].erreur,/différent/);
 r=(await O.confluencesDecision([profile],[],makeDeps({signals:{detect:(b,m,p)=>detect(b,m,p,m.timeframe==='5m'?'SELL':'BUY')}})))['strat:demo'];
 assert.equal(r.aligne,true);
 assert.equal(r.affinements[0].niveauxIndicatifs,null);
 const p={...profile,timeframesDeclares:{...profile.timeframesDeclares,refinement:undefined}};
 r=(await O.confluencesDecision([p],[],makeDeps({chargerBougies:async u=>{if(u==='5m')m5Loads++;return {provider,candles:candles(u)};}})))['strat:demo'];
 assert.equal(r.aligne,true);
 assert.deepEqual(r.affinements,[]);
 assert.equal(m5Loads,1);
});
test('closed and same-source setup is required; H4 opposition and a mere setup cannot authorize entry',async()=>{
 const wrong=(await O.confluencesDecision([profile],[],makeDeps({chargerBougies:async u=>({
  provider:u==='1h'?'other':provider,candles:candles(u)
 })})))['strat:demo'];
 assert.equal(wrong.aligne,false);
 assert.match(wrong.detail.find(x=>x.role==='setup').erreur,/différent/);
 assert.match(wrong.detail.find(x=>x.role==='execution').raison,/amont non établie/);
 const against=(await O.confluencesDecision([profile],[],makeDeps({chargerBougies:async u=>({
  provider,candles:candles(u,{bias:u==='4h'?-1:1})
 })})))['strat:demo'];
 assert.equal(against.aligne,false);
 assert.match(against.motif,/conflit/);
 const noProof=(await O.confluencesDecision([profile],[],makeDeps({signals:{detect:(b,m,p)=>
  m.timeframe==='15m'?{direction:'BUY',status:'confirme',rules:[],confirmations:4}:detect(b,m,p)},
  chargerBougies:u=>{assert.notEqual(u,'5m');return {provider,candles:candles(u)};}
 })))['strat:demo'];
 assert.equal(noProof.aligne,false);
 assert.match(noProof.detail.find(x=>x.role==='execution').raison,/Aucun événement/);
 assert.equal(noProof.affinements[0].status,'non_evalue');
});
test('replay uses the same dated stages and ignores future or still open bars',async()=>{
 const all=Object.fromEntries(['4h','1h','30m','15m','5m'].map(u=>[u,{
  provider,candles:[...candles(u),{t:asOf-1,closed:false,c:99},{t:asOf,closed:true,c:999}]
 }]));
 const deps=makeDeps({chargerBougies:u=>all[u],signals:{detect:(b,m,p)=>{
  assert.ok(b.every(c=>c.closed===true&&c.t+O.minutes(m.timeframe)*60000<=asOf));
  assert.ok(b.every(c=>c.c!==999));
  return detect(b,m,p);
 }}});
 const above=await O.confluencesDecision([profile],[],deps);
 const past=O.confluencesHistoriques([profile],{...deps,base:all['15m'].candles,series:all});
 assert.deepEqual(past.manquantes,[]);
 assert.deepEqual(past.confluencesStrategie,above);
});
test('engine with real displacement evidence works with a single declared TF, without imposing upper frames',async()=>{
 const rows=candles('15m');
 rows[rows.length-1]={...rows.at(-1),o:112,c:124,h:124.2,l:111.8};
 const p={...profile,roleStages:undefined,regles:['R7'],timeframesDeclares:['15m']};
 const calls=[];
 const res=(await O.confluencesDecision([p],[],makeDeps({chargerBougies:u=>{calls.push(u);return {provider,candles:rows};},signals:Signals})))['strat:demo'];
 assert.deepEqual(calls,['15m']);
 assert.equal(res.aligne,true);
 assert.equal(res.detail[0].preuves[0].rule,'R7');
});
test('optional lower frame archive can be absent; history reports optional failure without flagging missing required data',async()=>{
 const p={...profile,timeframesDeclares:{context:['H1'],execution:['M15'],refinement:['M5']},roleStages:{execution:{regles:['R7']},refinement:{regles:['R7']}}};
 const bars=(u,n)=>candles(u,{n}),series={'1h':bars('1h',120)};
 const base=bars('15m',100),signals={detect}, market={TF_MS:Q.TF_MS,getCandles:u=>{throw Error('unexpected feed '+u);}};
 const history=await H.prepare({candles:base,profiles:[p],symbol:'XAUUSD',tf:'15m',provider,market,quality:Q,signals,rolePipeline:true,
  archive:{read:async (_s,u)=>{if(!series[u])throw Error('no local archive');return series[u];}}
 });
 assert.deepEqual(H.requiredUnits([p],'15m'),['1h']);
 assert.deepEqual(history.dataMtf.find(x=>x.timeframe==='5m'),{timeframe:'5m',optional:true,unavailable:true,reason:'no local archive'});
 const r=history.confluenceHistorique(base,asOf,[p]);
 assert.deepEqual(r.manquantes,[]);
 assert.equal(r.confluencesStrategie['strat:demo'].aligne,true);
});
test('same-timeframe or misordered roles and unknown timeframe labels fail closed',()=>{
 assert.match(O.contratParcours({timeframes:['M5','M3']},'5m').erreur,/invalides/);
 assert.match(O.contratParcours({timeframes:{context:['5m'],execution:['M5']}},'5m').erreur,/répétées/);
 assert.match(O.contratParcours({timeframes:{context:['5m'],execution:['15m']}},'15m').erreur,/décroître/);
 assert.match(O.contratParcours({timeframes:{execution:['15m'],refinement:['1h']}},'15m').erreur,/décroître/);
});
test('verified range is context, not a vote; mandatory rules cannot disappear into refinement',async()=>{
 const p={...profile,roleStages:{...profile.roleStages,context:{mode:'range'}}};
 const r=(await O.confluencesDecision([p],[],makeDeps({
  chargerBougies:u=>({provider,candles:candles(u,{bias:u==='4h'?0:1})})
 })))['strat:demo'];
 assert.equal(r.aligne,true);
 assert.equal(r.detail[0].direction,'NEUTRE');
 assert.equal(r.detail[0].preuves.find(x=>x.type==='bornes-range')?.low,99.8);
 assert.equal(r.nbAlignes,3);
 const invalid={...profile,obligatoires:['R1'],roleStages:{...profile.roleStages,setup:{regles:['R2']},refinement:{regles:['R1']}}};
 const blocked=(await O.confluencesDecision([invalid],[],makeDeps({chargerBougies:()=>assert.fail('contrat insuffisant ne doit rien demander')})))['strat:demo'];
 assert.equal(blocked.aligne,false);
 assert.match(blocked.motif,/obligatoires non couvertes.*R1/);
});
test('historical arbitration receives the validated execution subset and its dated path',()=>{
 const Replay=require('../engine/rejeu-direct'), D=require('../engine/DecisionEngine'), original=D.decider;
 const rows=candles('15m',{n:66}),calls=[];
 D.decider=(_bars,m,opt)=>{
  calls.push({meta:m,regles:opt.profils[0].regles,alignement:opt.exigerAlignement});
  return {decision:'NO_TRADE',signaux:[]};
 };
 try{
  const result=Replay.rejouer(rows,{symbol:'XAUUSD',timeframe:'15m',provider},{profils:[profile]},{
    fenetre:60,pas:1,maxEtapes:1,initialCapital:1000,riskPct:1,traceMtf:true,
    confluenceHistorique:(_b,at)=>({confluencesStrategie:{'strat:demo':{
      pipeline:'role-v1',at,aligne:true,executionProfile:{regles:['R7'],obligatoires:[],seuilRegles:1},
      detail:[{tf:'M15',role:'execution',status:'confirme',candleCloseAt:at,preuves:[{type:'regle',rule:'R7',id:'fixture'}]}]
    }},manquantes:[]})
  });
  assert.deepEqual(calls[0].regles,['R7']);
  assert.equal(calls[0].alignement,true);
  assert.equal(result.etapes[0].parcoursMtf['strat:demo'].etapes[0].closeAt,calls[0].meta.at);
 }finally{D.decider=original;}
});
