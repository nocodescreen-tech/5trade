'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {build}=require('../moteurs/live-context');
const {radarSessionQuality}=require('../data-engine/radar-session-quality');
const {analyser}=require('../data-engine/quality');

test('only the exact server proof survives the second Radar check for Deriv EUR/USD, GBP/USD and gold',async()=>{
 const step=300000, now=Date.UTC(2026,11,7,8,35);
 const fridayEnd=Date.UTC(2026,11,4,21), mondayOpen=Date.UTC(2026,11,7);
 const bar=t=>({t,closed:true,o:1.1,c:1.1,h:1.11,l:1.09,v:20});
 const rows=[];
 for(let t=fridayEnd-30*step;t<fridayEnd;t+=step)rows.push(bar(t));
 for(let t=mondayOpen;t+step<=now;t+=step)rows.push(bar(t));
 const qualityOptions={timeframe:'5m',maintenant:now};
 for(const symbol of ['frxEURUSD','frxGBPUSD','frxXAUUSD']){
  const meta={symbol,provider:'deriv',timeframe:'5m'};
  const exact={times:{open:['00:00:00'],close:['21:00:00']},underlying_symbol:symbol,trading_days:['Mon','Tue','Wed','Thu','Fri']};
  const market={providerById:()=>({id:'deriv',_askOnce:async ({trading_times:day})=>({
   echo_req:{trading_times:day},
   trading_times:{markets:[{submarkets:[{symbols:[day==='2026-12-04'?exact:
    {...exact,times:{open:['--'],close:['--']}}]}]}]}
  })})};
  const {quality,proof}=await radarSessionQuality({market,symbol,requestedProvider:'deriv',
   feed:{provider:'deriv',source:'rest',candles:rows},tf:'5m',closes:rows,now,clock:()=>now,mode:'1',
   baseline:analyser(rows,qualityOptions),qualityOptions});
  const inspect=(opts={},bars=rows,m=meta)=>build(bars,m,{now,...opts}).quality;
  assert.equal(quality.ok,true,symbol);
  assert.ok(proof,symbol);
  assert.equal(inspect().ok,false);
  assert.equal(inspect({fermetureRadar:proof}).ok,true,symbol);
  assert.equal(inspect({fermetureRadar:proof}).mesures.fermeturesConfirmees,612);
  assert.equal(inspect({fermetureRadar:proof},rows.slice()).ok,false);
  assert.equal(inspect({fermetureRadar:{status:'applique',symbol,rows,retained:0,closedConfirmed:612}}).ok,false);
  assert.equal(inspect({fermetureRadar:proof,now:now+3600000}).ok,false);
  assert.equal(inspect({fermetureRadar:proof,historical:true}).ok,false);
  for(const m of [{symbol:'frxUSDCAD'},{provider:'yahoo'},{timeframe:'15m'}]){
   assert.equal(inspect({fermetureRadar:proof},rows,{...meta,...m}).ok,false);
  }
 }
});
