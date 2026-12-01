'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create}=require('../delivery/paper-monitor');
const tfMs=60000,now=180000;
const obs={id:'a',provider:'deriv',symbol:'X',timeframe:'1m',tfMs,startAt:0,expiresAt:now,side:'long',entry:100,stop:90,targets:[110]};
const bars=[{t:0,o:101,h:105,l:99,c:102,closed:true},{t:60000,o:102,h:111,l:101,c:110,closed:true}];
function fixture(result,observations=[obs]){
 const resolved=[];let calls=0;
 const m=create({market:{getCandles:async()=>{calls++;return result;}},repo:{init:async()=>{},pending:async()=>observations,resolve:async(id,outcome)=>{resolved.push({id,outcome});return true;}},clock:()=>now,log:()=>{}});
 return {m,resolved,calls:()=>calls};
}
test('observations resolve only on fresh matching provider and group historical requests',async()=>{
 const f=fixture({provider:'deriv',source:'rest',candles:bars},[obs,{...obs,id:'b'}]);
 assert.equal(await f.m.init(),true);await f.m.sweep();
 assert.equal(f.calls(),1);assert.equal(f.resolved.length,2);assert.equal(f.resolved[0].outcome.status,'tp1_touched');
});
test('offline, wrong provider and unavailable database never resolve observations',async()=>{
 for(const result of [{provider:'deriv',source:'cache',candles:bars},{provider:'other',source:'rest',candles:bars}]){
  const f=fixture(result);await f.m.init();await f.m.sweep();assert.equal(f.resolved.length,0);assert.equal(f.m.status().unavailable,1);
 }
 const m=create({market:{},log:()=>{}});assert.equal(await m.init(),false);assert.equal(await m.sweep(),false);
});
test('missing bars before expiry are not finalized',async()=>{
 const f=fixture({provider:'deriv',source:'rest',candles:[bars[1]]},[{...obs,expiresAt:240000}]);
 await f.m.init();await f.m.sweep();assert.equal(f.resolved.length,0);
});

test('an outage after the recovery grace is evidence unavailable, not a win or loss',async()=>{
 const f=fixture({provider:'deriv',source:'cache',candles:bars},[{...obs,startAt:-3600000,expiresAt:-1800000}]);
 await f.m.init();await f.m.sweep();assert.equal(f.resolved[0].outcome.status,'data_unavailable');
});
test('conflicting duplicate bars and pre-entry invalidation are not profitable observations',()=>{
 const P=require('../engine/paper-observations');
 assert.equal(P.evaluate(obs,[bars[0],{...bars[0],c:103}],now).status,'invalid_data');
 assert.equal(P.evaluate(obs,[{t:0,o:95,h:96,l:89,c:91,closed:true}],now).status,'invalidated_untriggered');
});
