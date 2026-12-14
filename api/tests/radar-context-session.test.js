'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {build}=require('../moteurs/live-context');
test('only the exact proof on the exact EUR/USD rows survives the second Radar check',()=>{
 const step=300000, now=Date.UTC(2026,11,14,9,55,5);
 const rows=Array.from({length:95},(_,i)=>({t:now-5-(95-i+(i<30?612:0))*step,closed:true,o:1.1,c:1.1,h:1.11,l:1.09,v:20}));
 const meta={symbol:'frxEURUSD',provider:'deriv',timeframe:'5m'};
 const proof={rows,status:'applique',retained:0,closedConfirmed:612};
 const inspect=(opts={},bars=rows,m=meta)=>build(bars,m,{now,...opts}).quality;
 assert.equal(inspect().ok,false);
 assert.equal(inspect({fermetureRadar:proof}).ok,true);
 assert.equal(inspect({fermetureRadar:proof}).mesures.fermeturesConfirmees,612);
 assert.equal(inspect({fermetureRadar:proof},rows.slice()).ok,false);
 assert.equal(inspect({fermetureRadar:{...proof,retained:1}}).ok,false);
 assert.equal(inspect({fermetureRadar:proof,now:now+3600000}).ok,false);
 assert.equal(inspect({fermetureRadar:proof},rows,{...meta,symbol:'frxGBPUSD'}).ok,false);
});
