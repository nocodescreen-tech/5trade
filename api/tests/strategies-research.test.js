'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const R=require('../engine/strategies-research');
const STEP=300000,T=Date.UTC(2026,6,10);
const bar=(i,c=100,{o=c,h=Math.max(o,c)+1,l=Math.min(o,c)-1}={})=>({t:T+i*STEP,closed:true,o,h,l,c});
function fixture(id){
 const b=Array.from({length:100},(_,i)=>bar(i,id==='rsi-pullback-50'?100+i*.2:100));
 const add=(c,opts)=>b.push(bar(b.length,c,opts));
 switch(id){
  case 'ema-9-21':for(let n=0;n<5;n++)add(96);add(125);break;
  case 'donchian-20':add(105);break;
  case 'bollinger-20':add(85);add(100);break;
  case 'rsi-pullback-50':add(115);add(117);break;
  case 'inside-bar':add(100,{h:110,l:90});add(100);add(113);break;
  case 'sweep-10':add(100,{l:97});break;
  default:throw Error(id);
 }
 return b;
}
const opts={step:STEP,coutPrix:.1};

test('six stratégies explicites et indépendantes, un moteur versionné de recherche',()=>{
 assert.equal(R.strategies.length,6);
 assert.equal(new Set(R.strategies.map(s=>s.id)).size,6);
 for(const item of R.strategies)assert.equal(item.version,'1.0.0');
});

for(const {id} of R.strategies)test(id+' : détecte et simule les deux directions sans entrée sur la bougie de décision',()=>{
 const a=fixture(id),dec=a.at(-1),next=bar(a.length,dec.c+20,{o:dec.c+.5,l:dec.c+.4,h:dec.c+40});
 for(const side of [1,-1]){
  const reflect=b=>side>0?b:{...b,c:400-b.c,o:400-b.o,h:400-b.l,l:400-b.h};
  const r=R.replay([...a,next].map(reflect),id,opts);
  const t=r.trades.find(x=>x.decisionAt===next.t);
  assert(t,'aucune entrée confirmée par le cas de test : '+id+':'+side+' '+JSON.stringify(r));
  assert.equal(t.entreeAt,dec.t+STEP);
  assert.equal(t.entree,reflect(next).o);
  assert.equal(t.direction,side>0?'achat':'vente');
  assert(Math.abs(t.netR-2)<1e-8);
  assert.equal(r.ordres,false);
 }
});

test('zéro setup ne produit aucun ratio et les bougies ouvertes/dupliquées sont refusées',()=>{
 const a=Array.from({length:120},(_,i)=>bar(i));
 for(const {id} of R.strategies){
  const r=R.replay(a,id,opts);
  assert.equal(r.clotures,0);
  assert(Object.values(r.metriques).every(x=>x===null));
 }
 assert.throws(()=>R.replay([...a,{...a.at(-1),closed:false}],'ema-9-21',opts));
 assert.throws(()=>R.replay([...a,a.at(-1)],'ema-9-21',opts));
 assert.throws(()=>R.replay(a,'ema-9-21',{step:STEP}));
});

test('une entrée après un trou est refusée et une double touche intrabougie prend le stop',()=>{
 const id='donchian-20',a=fixture(id);
 const gaps=R.replay([...a,bar(a.length+1,105)],id,opts);
 assert.equal(gaps.gapEntrees,1);
 assert.equal(gaps.clotures,0);
 const amb=R.replay([...a,bar(a.length,105,{h:120,l:90})],id,opts);
 assert.equal(amb.stopsAmbigus,1);
 assert.equal(amb.trades[0].motif,'stop_prioritaire');
 assert(Math.abs(amb.trades[0].netR+1)<1e-8);
});

test('la même empreinte exclut volume et métadonnées, et détecte un OHLC révisé',()=>{
 const a=fixture('ema-9-21');
 assert.equal(R.identity(a),R.identity(a.map(x=>({...x,provider:'deriv',v:1}))));
 assert.notEqual(R.identity(a),R.identity(a.map((x,i)=>i===3?{...x,c:x.c+.1}:x)));
});

test('routes isolées : authentification, source exacte, coût obligatoire et aucune écriture',async()=>{
 const handlers=new Map(),calls=[];
 const app={get:(p,auth,h)=>handlers.set('GET '+p,{auth,h}),post:(p,auth,h)=>handlers.set('POST '+p,{auth,h})};
 const requireAuth=()=>{},path='/api/backtest/research-strategies';
 const valid=Array.from({length:110},(_,i)=>bar(i));
 let substitution=false;
 require('../routes/strategies-research')(app,{requireAuth,Market:{TF_MS:{'5m':STEP},getCandles:async(...a)=>{
  calls.push(a);return {provider:substitution?'autre':a[3],source:'rest',candles:valid};
 }},actifs:()=>[{symbol:'frxXAUUSD',provider:'deriv'}],
 archive:()=>({read:async()=>{throw Error('pas d’archive');}}),clock:()=>T+200*STEP});
 async function run(method,body){
  const {auth,h}=handlers.get(method+' '+path);assert.equal(auth,requireAuth);
  const res={code:200,status(x){this.code=x;return this;},json(x){this.data=x;return this;}};
  await h({body},res);return res;
 }
 const base={symbol:'frxXAUUSD',provider:'deriv',tf:'5m',source:'direct',strategyIds:R.strategies.map(x=>x.id),coutPrix:0};
 assert.equal((await run('GET')).data.strategies.length,6);
 assert.equal((await run('POST',{...base,coutPrix:undefined})).code,400);
 assert.equal((await run('POST',{...base,strategyIds:['__proto__']})).code,400);
 assert.equal((await run('POST',{...base,symbol:'XAUUSD'})).code,422);
 assert.equal((await run('POST',{...base,source:'archive'})).code,503);
 assert.equal(calls.length,0);
 const r=await run('POST',base);
 assert.equal(r.code,200);assert.equal(r.data.ordres,false);assert.equal(r.data.resultats.length,6);
 assert.match(r.data.historique.sha256,/^[a-f0-9]{64}$/);
 assert.deepEqual(calls,[['frxXAUUSD','5m',800,'deriv']]);
 assert.equal((await run('POST',{...base,modeSortie:'invalide'})).code,400);
 const double=await run('POST',{...base,modeSortie:'tp1_tp2'});
 assert.equal(double.data.modeSortie,'tp1_tp2');assert.equal(double.data.ordres,false);
 assert.ok(double.data.resultats.every(x=>x.modeSortie==='tp1_tp2'&&x.ordres===false));
 substitution=true;
 assert.equal((await run('POST',base)).code,503);
});

test('pré-calculer les indicateurs ne fait jamais dépendre une sortie passée des bougies futures',()=>{
 const tail=(a,n)=>Array.from({length:n},(_,i)=>bar(a.length+i,100+4*Math.sin(i*.43)));
 for(const {id} of R.strategies){
  const setup=fixture(id),a=[...setup,...tail(setup,40)],b=[...a,...tail(a,75)];
  const first=R.replay(a,id,opts),long=R.replay(b,id,opts);
  assert.deepEqual(long.trades.filter(x=>x.sortieAt<=a.at(-1).t+STEP),first.trades);
 }
});

test('observation de clôture : six lectures identiques au déclencheur historique, aucune livraison',()=>{
 const id='donchian-20',bars=fixture(id),next=bar(bars.length,105),now=next.t+100;
 const r=R.observer(bars,{step:STEP,now});
 assert.equal(r.lectures.length,6);
 assert.equal(r.clotureAt,next.t);
 assert.equal(r.lectures.find(x=>x.id===id).lecture,'detection_haussiere');
 assert.deepEqual(r.publication,{eligible:false,envoiEffectue:false,motif:'Les stratégies de recherche ne publient aucune alerte externe.'});
 assert.equal(r.ordres,false);
 assert.equal(R.replay([...bars,next],id,opts).signaux>=1,true);
 assert.equal(r.empreinte,R.identity(bars));
});

test('une clôture périmée, future ou discontinue ne produit pas une observation utilisable',()=>{
 const a=fixture('ema-9-21'),close=a.at(-1).t+STEP;
 assert.throws(()=>R.observer(a,{step:STEP,now:close+STEP}),/périmée/);
 assert.throws(()=>R.observer(a,{step:STEP,now:close-1}),/futur/);
 assert.throws(()=>R.observer([...a.slice(0,-2),a.at(-1)],{step:STEP,now:close}),/discontinues/);
});

test('route observation : autorisation, couple exact, clôture fraîche, refus du cache et des sources de substitution',async()=>{
 const handlers=new Map(),calls=[];
 const app={get:(p,auth,h)=>handlers.set(p,{auth,h}),post:()=>{}},requireAuth=()=>{};
 const bars=fixture('donchian-20'),close=bars.at(-1).t+STEP;
 let mode='rest',source='deriv',at=close,foreign=false;
 require('../routes/strategies-research')(app,{requireAuth,Market:{TF_MS:{'5m':STEP},getCandles:async(...args)=>{
  calls.push(args);
  return {source:mode,provider:source,candles:[...bars,{...bar(bars.length,50),closed:false,provider:foreign?'autre':source}]};
 }},actifs:()=>[{symbol:'frxXAUUSD',provider:'deriv'}],clock:()=>at});
 const route=handlers.get('/api/backtest/research-strategies/observation');
 assert.equal(route.auth,requireAuth);
 async function run(query){
  const res={code:200,status(x){this.code=x;return this;},json(x){this.body=x;return this;}};
  await route.h({query},res);return res;
 }
 const q={symbol:'frxXAUUSD',provider:'deriv',tf:'5m'};
 assert.equal((await run({...q,provider:'autre'})).code,422);
 assert.equal(calls.length,0);
 const v=await run(q);
 assert.equal(v.code,200);assert.equal(v.body.ordres,false);assert.equal(v.body.clotureAt,close);
 assert.equal(v.body.publication.eligible,false);assert.equal(v.body.lectures.length,6);
 mode='cache';assert.equal((await run(q)).code,503);mode='rest';
 source='autre';assert.equal((await run(q)).code,503);source='deriv';
 foreign=true;assert.equal((await run(q)).code,503);foreign=false;
 at+=STEP;assert.equal((await run(q)).code,422);
});

test('EMA research replays real order of simulated TP1/TP2 for long and short',()=>{
 const a=fixture('ema-9-21'),dec=a.at(-1);
 for (const side of [1,-1]){
  const reflect=b=>side>0?b:{...b,c:400-b.c,o:400-b.o,h:400-b.l,l:400-b.h};
  const fill=bar(a.length,dec.c+20,{o:dec.c+.5,l:dec.c+.4,h:dec.c+40});
  const r=R.replay([...a,fill].map(reflect),'ema-9-21',{...opts,modeSortie:R.MODE_SORTIE.DOUBLE});
  const t=r.trades.find(x=>x.decisionAt===fill.t);
  assert(t);assert.equal(t.entreeAt,fill.t);
  assert.deepEqual(t.executions.map(x=>[x.niveau,x.part]),[['TP1',.5],['TP2',.5]]);
  assert(side*(t.tp2-t.tp1)>0&&side*(t.tp1-t.entree)>0&&side*(t.entree-t.stop)>0);
  assert(Math.abs(t.netR-1.5)<1e-8);
  assert.equal(r.ordres,false);
 }
});

test('ambiguous TP1/stop takes the stop; a known TP1 fill at opening is preserved',()=>{
 const a=fixture('ema-9-21'),idx=a.length,entry=a.at(-1).c+.5;
 const candle=(i,o,l,h)=>bar(i,o,{o,l,h});
 const run=ext=>R.replay([...a,...ext],'ema-9-21',{...opts,modeSortie:R.MODE_SORTIE.DOUBLE}).trades.find(x=>x.entreeAt===a.at(-1).t+STEP);
 const baseline=run([candle(idx,entry,entry-.01,entry+100)]);
 const ambiguous=run([candle(idx,entry,baseline.stop-1,baseline.tp2+1)]);
 assert.deepEqual(ambiguous.executions.map(x=>[x.niveau,x.part]),[['SL',1]]);
 assert(Math.abs(ambiguous.netR+1)<1e-8);
 const gapUp=(baseline.tp1+baseline.tp2)/2;
 const partial=run([candle(idx,entry,entry-.01,entry+.01),candle(idx+1,gapUp,baseline.stop-1,baseline.tp2+1)]);
 assert.deepEqual(partial.executions.map(x=>[x.niveau,x.part]),[['TP1',.5],['SL',.5]]);
 assert(partial.executions[0].at<partial.executions[1].at);
 assert(Math.abs(partial.netR)<1e-8);
 assert.throws(()=>R.replay(a,'ema-9-21',{...opts,modeSortie:'invalid'}),/Stratégie/);
});
