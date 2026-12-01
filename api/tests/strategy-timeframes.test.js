'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const O = require('../strategy-engine/orchestrateur-tf');
const fiche = {timeframes:{context:['H4'],confirmation:['H1'],execution:['M15']}};
const chargeur = dirs => async tf => dirs[tf] ? {direction:dirs[tf],status:'confirme',tf} : null;
test('required timeframe missing or neutral prevents alignment',async()=>{
  for(const dirs of [{H4:'BUY',H1:'BUY'},{H4:'BUY',M15:'BUY'},{H4:'NEUTRE',H1:'BUY',M15:'BUY'}]){
    const r=await O.confluenceStrategie(fiche,{chargerUnite:chargeur(dirs)});
    assert.equal(r.aligne,false);
    assert.ok(r.manquantes.length);
    assert.equal(r.detail.length,3);
  }
});
test('contradictory intermediate confirmation cannot be outvoted',async()=>{
  const r=await O.confluenceStrategie(fiche,{chargerUnite:chargeur({H4:'BUY',H1:'SELL',M15:'BUY'})});
  assert.equal(r.aligne,false);
  assert.match(r.motif,/conflit/);
});
test('no declared execution cannot be replaced by higher timeframe',async()=>{
  const r=await O.confluenceStrategie({timeframes:{context:['H4']}},{chargerUnite:chargeur({H4:'BUY'})});
  assert.equal(r.aligne,false);
});

test('chronology excludes unfinished and future candles even if marked closed',()=>{
  const bars=[{t:0,closed:true},{t:300000,closed:true},{t:600000,closed:true},{t:0,closed:false},{t:0}];
  assert.deepEqual(O.cloturesA(bars,'5m',600000),bars.slice(0,2));
});
test('separate profiles use separate timeframes and shared source fetch only',async()=>{
  const at=360000000, calls=[];
  const profils=[{id:'a',timeframes:['5m','1h'],seuilAlignes:2},{id:'b',timeframes:['5m','4h'],seuilAlignes:2}];
  const result=await O.confluencesDecision(profils,[],{tf:'5m',provider:'test',at,
    chargerBougies:async tf=>{calls.push(tf);const ms=O.minutes(tf)*60000;return {provider:'test',candles:Array.from({length:20},(_,i)=>({t:at-(20-i)*ms,closed:true}))};},
    qualite:()=>true,detecter:(_b,tf,p)=>({direction:p.id==='b'&&tf==='4h'?'SELL':'BUY',status:'confirme',trend:p.id==='b'&&tf==='4h'?'bearish':'bullish',confirmations:2})});
  assert.equal(result['strat:a'].aligne,true);
  assert.equal(result['strat:b'].aligne,false);
  assert.equal(calls.filter(x=>x==='5m').length,1);
});
test('manual decision must be on an execution unit and confirmation must be confirmed',async()=>{
  const p={id:'s',timeframes:{context:['H4'],confirmation:['H1'],execution:['M15']}};
  const deps={tf:'15m',provider:'test',at:360000000,qualite:()=>true,
    chargerBougies:async tf=>({provider:'test',candles:Array.from({length:20},(_,i)=>({t:360000000-(20-i)*O.minutes(tf)*60000,closed:true}))}),
    detecter:(_b,tf)=>({direction:'BUY',status:tf==='1h'?'surveiller':'confirme',trend:'bullish',confirmations:2})};
  assert.equal((await O.confluencesDecision([p],[],deps))['strat:s'].aligne,false);
  assert.equal((await O.confluencesDecision([p],[],{...deps,tf:'1h'}))['strat:s'].aligne,false);
});
test('decision cannot borrow alignment from a different strategy or opposite direction',()=>{
  const D=require('../engine/DecisionEngine');
  const signal=id=>({id,source:'strategie',status:'confirme',sens:'long',confirmations:2,force:.8,seuils:{regles:2,force:.35}});
  const r=D.niveauConfirmation([signal('strat:a'),signal('strat:b'),signal('strat:c')],{exigerAlignement:true,
    confluenceStrategie:{aligne:true,direction:'BUY'},confluencesStrategie:{'strat:a':{aligne:true,direction:'BUY'},'strat:b':{aligne:true,direction:'SELL'}}});
  assert.deepEqual(r.details.map(x=>x.ok),[true,false,false]);
});

test('explicit MTF map cannot be disabled by a legacy flag',()=>{
  const D=require('../engine/DecisionEngine');
  const s={id:'strat:a',source:'strategie',status:'confirme',sens:'long',confirmations:2,force:.8,seuils:{regles:2,force:.35}};
  assert.equal(D.niveauConfirmation([s],{exigerAlignement:false,confluencesStrategie:{}}).details[0].ok,false);
});
test('duplicate timeframe roles cannot count twice',async()=>{
  const p={id:'a',timeframesDeclares:{context:['5m'],execution:['5m']}};
  const r=await O.confluencesDecision([p],[],{tf:'5m',provider:'test',at:600000,chargerBougies:()=>{throw Error('not called')}});
  assert.equal(r['strat:a'].aligne,false);
  assert.match(r['strat:a'].motif,/répétées/);
});

test('SSE and direct decision use same pipeline without writing a journal',()=>{
  const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'../server.js'),'utf8');
  const stream=source.slice(source.indexOf("app.get('/api/signals/stream'"),source.indexOf("app.get('/api/signaux'"));
  const direct=source.slice(source.indexOf("app.get('/api/decision'"),source.indexOf("app.get('/api/zones'"));
  assert.match(stream,/await calculerDecisionDirecte\(req\.query\)/);
  assert.match(direct,/await calculerDecisionDirecte\(req\.query\)/);
  assert.doesNotMatch(stream,/JournalSignaux\.enregistrer|alignementMtf\(/);
  assert.match(stream,/if \(!closed \|\| busy\) return/);
});

test('historical MTF never uses an unfinished higher candle and shares the live evaluator',async()=>{
  const at=360000000,tf='5m',provider='test';
  const candles=unit=>Array.from({length:21},(_,i)=>({t:at-(20-i)*O.minutes(unit)*60000,closed:true,c:i===20?999:100}));
  const p={id:'a',timeframes:['5m','1h'],seuilAlignes:2};
  const base=candles(tf),series={'1h':{provider,candles:candles('1h')}};
  const detecter=(bars)=>{assert.ok(bars.every(b=>b.c===100));return {direction:'BUY',status:'confirme',trend:'bullish',confirmations:2};};
  const qualite=()=>true;
  const past=O.confluencesHistoriques([p],{tf,at,provider,base,series,detecter,qualite});
  assert.deepEqual(past.manquantes,[]);
  const live=await O.confluencesDecision([p],[],{tf,at,provider,chargerBougies:async unit=>({provider,candles:unit===tf?base:series[unit].candles}),detecter,qualite});
  assert.deepEqual(past.confluencesStrategie['strat:a'],live['strat:a']);
  const missing=O.confluencesHistoriques([p],{tf,at,provider,base,series:{'1h':{provider:'wrong',candles:series['1h'].candles}},detecter,qualite});
  assert.equal(missing.confluencesStrategie['strat:a'].aligne,false);
  assert.deepEqual(missing.manquantes,['strat:a:1h']);
});

test('SMC sweep must target correct liquidity side and reject ambiguous two-sided sweeps',()=>{
  const S=require('../engine/signals');
  const candles=[{c:100,o:100,h:101,l:99},{o:100,h:106,l:94,c:100,closed:true}];
  const report=liquidity=>({liquidity,structure:{}});
  assert.equal(S.ruleSweep(candles,report([{type:'EQL',price:95}])).direction,'BUY');
  assert.equal(S.ruleSweep(candles,report([{type:'EQH',price:105}])).direction,'SELL');
  assert.equal(S.ruleSweep(candles,report([{type:'EQH',price:95}])),null);
  assert.equal(S.ruleSweep(candles,report([{type:'EQL',price:105}])),null);
  assert.equal(S.ruleSweep(candles,report([{type:'EQL',price:95},{type:'EQH',price:105}])),null);
});
test('structure and signal engine never refill an insufficient series with open bars',()=>{
  const S=require('../engine/signals'),St=require('../engine/structure');
  const bars=Array.from({length:25},(_,i)=>({t:i*300000,o:100,h:101,l:99,c:100,closed:i<19}));
  assert.throws(()=>S.detect(bars),/bougies/);
  assert.throws(()=>St.analyze(bars),/bougies/);
});
test('BOS is a fresh crossing of a previously confirmed swing, not a repeated event',()=>{
  const S=require('../engine/structure');
  const bars=[100,102,105,102,101,103,106].map((c,i)=>({t:i*300000,o:c,h:c+.5,l:c-.5,c,closed:true}));
  assert.equal(S.marketStructure(bars,1).event?.direction,'bullish');
  assert.equal(S.marketStructure([...bars,{t:2100000,o:106,h:108,l:105,c:107,closed:true}],1).event,null);
});
test('MTF compatibility uses execution role rather than the whole timeframe list',()=>{
  const M=require('../strategy-engine/monitoring-profile');
  const p={id:'s',regles:['R1'],timeframes:['5m','30m','1h']};
  assert.equal(M.compatible(p,{timeframe:'5m'}).ok,true);
  assert.equal(M.compatible(p,{timeframe:'1h'}).ok,false);
});

test('strict market evidence rejects even one duplicate, malformed or future closed candle',()=>{
  const Q=require('../data-engine/quality');
  const at=6000000,tf='5m';
  const bars=Array.from({length:20},(_,i)=>({t:i*300000,o:100,h:102,l:99,c:101,closed:true}));
  const run=b=>Q.analyserClotures(b,{timeframe:tf,maintenant:at});
  assert.equal(run(bars).ok,true);
  assert.equal(run([...bars,{...bars.at(-1)}]).ok,false);
  assert.equal(run(bars.map((x,i)=>i===3?{...x,h:99}:x)).ok,false);
  assert.equal(run(bars.map((x,i)=>i===3?{...x,closed:false}:x)).ok,false);
  assert.equal(run([...bars,{...bars.at(-1),t:at}]).ok,false);
});
