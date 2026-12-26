'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');

for(const file of ['src/app.jsx','build/app.js']){
 test(file+': changing chart timeframe only updates chart state',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../../frontend',file),'utf8');
  const start=source.indexOf('  const changerTf =');
  const end=source.indexOf('  // Calques visuels SMC',start);
  assert.ok(start!==-1&&end>start);
  const changes=[],weekly=[];
  const handler=vm.runInNewContext(source.slice(start,end)+'\nchangerTf',{
   setTf:tf=>changes.push(tf),setWeeklyView:v=>weekly.push(v),provider:'binance',symbol:'BTCUSDT',window:{weeklyDataAvailable:(p,s)=>p==='binance'||p==='deriv'&&s==='R_75'},
   api:()=>assert.fail('chart selector must not write surveillance')
  });
  for(const unit of ['1m','5m','15m','1h','4h'])handler(unit);
  assert.deepEqual(changes,['1m','5m','15m','1h','4h']);
  handler('1w');
  assert.deepEqual(changes,['1m','5m','15m','1h','4h']);
  assert.equal(weekly.at(-1),true);
  const derive=vm.runInNewContext(source.slice(start,end)+'\nchangerTf',{setTf:()=>assert.fail('W1 must not set Deriv execution'),setWeeklyView:()=>assert.fail('Deriv W1 unavailable'),provider:'deriv',symbol:'frxEURUSD',window:{weeklyDataAvailable:()=>false}});
  derive('1w');
  const derivedAllowed=vm.runInNewContext(source.slice(start,end)+'\nchangerTf',{setTf:()=>assert.fail('W1 must not set Deriv execution'),setWeeklyView:v=>weekly.push(v),provider:'deriv',symbol:'R_75',window:{weeklyDataAvailable:(p,s)=>p==='deriv'&&s==='R_75'}});
  derivedAllowed('1w');assert.equal(weekly.at(-1),true);
 });
}
