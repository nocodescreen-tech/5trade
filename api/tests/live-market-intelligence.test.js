'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const L=require('../../frontend/src/features/live-market-intelligence');
const scope={symbol:'R_75',provider:'deriv',timeframe:'5m'};
const step=300000,at=1800000000000,now=at+step+1000;
const candles=[{t:at,o:100,h:104,l:96,c:100,closed:true},{t:at+step,o:100,h:101,l:99,c:100,closed:false}];
const drawings={tf:'5m',closedAt:at+step,levels:[{kind:'low',price:99,label:'Support M5',from:at/1000}],zones:[]};
const snapshot={...scope,receivedAt:now,decision:{at,decision:'ATTENTE',raison:'Confirmation M15 manquante',risque:{ok:false},trace:{confirmation:{ok:false,resume:'Attente'}}},confluencesStrategie:{'strat:a':{aligne:false,detail:[{tf:'4h',role:'contexte',support:true},{tf:'15m',role:'execution',support:false,raison:'Clôture attendue'}]}}};
const input={scope,candles,drawings,snapshot,now};
test('live quote only changes observation; declared MTF roles and engine reasons are preserved',()=>{
 const v=L.inspect({...input,quote:{...scope,price:99,at:now,receivedAt:now}});
 assert.equal(v.stage,'waiting');assert.equal(v.observations[0].relation,'Prix dans la zone / au niveau');
 assert.equal(v.nextClose,at+2*step);assert.equal(v.message,'Confirmation M15 manquante');
 assert.deepEqual(v.roles[0].detail.map(x=>x.tf),['4h','15m']);
 assert.equal(v.publication,'Non établie');assert.equal(v.checks[0].ok,false);
});
test('wrong feed, stale candles, offline and unclosed candle cannot validate an entry',()=>{
 assert.equal(L.inspect({...input,offline:true}).stage,'unavailable');
 assert.equal(L.inspect({...input,now:now+2*step}).stage,'unavailable');
 assert.equal(L.inspect({...input,candles:[]}).stage,'unavailable');
 assert.equal(L.inspect({...input,snapshot:{...snapshot,provider:'binance'}}).decisionFresh,false);
 assert.equal(L.inspect({...input,snapshot:{...snapshot,decision:{...snapshot.decision,at:at+step}}}).decisionFresh,false);
 assert.equal(L.inspect({...input,quote:{...scope,provider:'binance',price:99,at:now,receivedAt:now}}).priceSource,'Dernière clôture');
 assert.equal(L.inspect({...input,drawings:{...drawings,tf:'4h'}}).observations.length,0);
 assert.equal(L.inspect({...input,quote:{...scope,price:99,at:now-60000,receivedAt:now}}).priceSource,'Dernière clôture');
});
test('only explicit retained executable decision and verified risk permit confirmation wording, never publication',()=>{
 const s={...snapshot,decision:{...snapshot.decision,decision:'ACHAT',risque:{ok:true},signauxRetenus:[{executable:true}]}};
 const v=L.inspect({...input,snapshot:s});assert.equal(v.stage,'engine_confirmed');assert.equal(v.publication,'Non établie');
 for(const d of [{...s.decision,risque:{ok:false}},{...s.decision,signauxRetenus:[]}]){
  assert.notEqual(L.inspect({...input,snapshot:{...s,decision:d}}).stage,'engine_confirmed');
 }
});
test('session timeline does not duplicate unchanged state and stays bounded',()=>{
 const v=L.inspect(input),a=L.transition([],v,now);assert.equal(L.transition(a,v,now+1),a);
 let b=a;for(let i=0;i<25;i++)b=L.transition(b,{...v,headline:String(i)},now+i+2);
 assert.equal(b.length,20);
});

test('engine zones and structural events require matching symbol, timeframe and source candle',()=>{
 const carte={symbol:'R_75',timeframe:'5m',tendance:'bullish',evenement:{type:'BOS',niveau:105,sens:'long'},zones:[{type:'OB bullish',low:98,high:101,dansLaZone:true}],balayages:[{}]};
 const s={...snapshot,decision:{...snapshot.decision,carte}};
 assert.equal(L.inspect({...input,snapshot:s}).structural.zones[0].insideAtClose,true);
 assert.equal(L.inspect({...input,snapshot:{...s,decision:{...s.decision,carte:{...carte,timeframe:'4h'}}}}).structural,null);
 assert.equal(L.inspect({...input,now:now+31000,snapshot:s}).structural,null);
});
