'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const F=require('../engine/fractal-trend-research');
const min=60000, h15=15*min, at=h15*300;
function series(n,step,end,sens){
 return Array.from({length:n},(_,i)=>{
  const c=1000+sens*(i*.07+[0,2,4,2,0,-2,-4,-2][i%8]);
  return {t:end-(n-i)*step,o:c,h:c+.5,l:c-.5,c,closed:true};
 });
}
function sample(sens=1){
 const bars=series(233,min,at,sens);
 const niveau=F.confirmed(bars.slice(0,-1),min).filter(p=>p.type===(sens===1?'high':'low')).at(-1).price;
 const c=niveau+sens;
 Object.assign(bars.at(-1),{o:c,c,h:c+.5,l:c-.5});
 return {niveau,input:{bars,higherBars:series(64,h15,at,sens),step:min,higherStep:h15,asOf:at}};
}
test('strict Williams pivots appear only after two closed right bars, and ties are excluded',()=>{
 const bars=[10,11,15,12,11].map((h,i)=>({t:i*min,o:h-.8,h,l:h-1,c:h-.5,closed:true}));
 assert.deepEqual(F.confirmed(bars.slice(0,4),min),[]);
 const now=5*min;
 const mature=F.eligiblePrefix(bars,{step:min,asOf:now});
 assert.deepEqual(F.confirmed(mature,min),[{type:'high',price:15,pivotAt:2*min,confirmedAt:now}]);
 assert.deepEqual(F.confirmed([...bars.slice(0,-1),{...bars.at(-1),h:15}],min),[]);
 assert.throws(()=>F.eligiblePrefix([...bars.slice(0,-1),{...bars.at(-1),closed:false}],{step:min,asOf:now}),/clôturée invalide/);
});
test('causal bullish and bearish breaks measure EMA/ATR but certify no strategy or order',()=>{
 for(const sens of [1,-1]){
  const {input,niveau}=sample(sens), x=F.inspect(input);
  assert.equal(x.candidat.sens,sens===1?'haussiere':'baissiere');
  assert.equal(x.candidat.niveau.price,niveau);
  assert.ok(x.candidat.niveau.confirmedAt<x.metrics.checkedAt);
  assert.ok(x.candidat.pivotOppose.confirmedAt<x.metrics.checkedAt);
  assert.ok(x.metrics.ema50&&x.metrics.ema200&&x.metrics.atr14>0);
  assert.deepEqual([x.mode,x.ficheValidee,x.publication,x.ordres,x.minimumR],['recherche_partielle',false,false,false,2]);
  assert.match(x.manquants.join(' '),/spread.*trailing/);
  assert.equal(x.candidat.conditionPullback,'non_evaluee');
  assert.equal(x.candidat.entree,undefined);
 }
});
test('future execution and higher-timeframe OHLC never influence an existing reading',()=>{
 const {input}=sample(), expected=F.inspect(input);
 const altered={...input,bars:[...input.bars,{t:at,c:-20,closed:false},{t:at+min,c:99999,closed:true}],
  higherBars:[...input.higherBars,{t:at,c:99999,closed:true}]};
 assert.deepEqual(F.inspect(altered),expected);
});
test('no wick-only break, equality touch, or a break already crossed on previous close',()=>{
 const {input,niveau}=sample();
 for(const c of [niveau-0.1,niveau]){
  const bars=input.bars.map((x,i)=>i===input.bars.length-1?{...x,o:c,c,l:c-.5,h:niveau+2}:x);
  assert.equal(F.inspect({...input,bars}).candidat,null);
 }
 const c=niveau+0.1;
 const bars=input.bars.map((x,i)=>i===input.bars.length-2?{...x,o:c,c,l:c-.5,h:c+.5}:x);
 assert.equal(F.inspect({...input,bars}).candidat,null);
});
test('refuses opposite or stale higher frames, stale execution feed and insufficient EMA history',()=>{
 const {input}=sample();
 assert.match(F.inspect({...input,higherBars:series(64,h15,at,-1)}).raison,/opposée/);
 assert.match(F.inspect({...input,higherBars:input.higherBars.slice(0,-1)}).raison,/non vérifiable/);
 assert.match(F.inspect({...input,asOf:at+min}).raison,/périmée/);
 assert.match(F.inspect({...input,bars:input.bars.slice(-199)}).raison,/EMA\/ATR insuffisant/);
 assert.throws(()=>F.inspect({...input,higherStep:min}),/Unités/);
});
test('malformed prices/timestamps, duplicates and actual gaps fail closed',()=>{
 const {input}=sample(), last=input.bars.at(-1);
 assert.throws(()=>F.inspect({...input,bars:[...input.bars,last]}),/non continu/);
 assert.throws(()=>F.inspect({...input,bars:input.bars.filter((_,i)=>i!==4)}),/non continu/);
 assert.throws(()=>F.inspect({...input,bars:[...input.bars.slice(0,-1),{...last,h:1}]}),/invalide/);
 assert.throws(()=>F.inspect({...input,bars:[...input.bars,{t:null}]}),/Horodatage/);
});
