'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {normalize,attestGap,fetchDay}=require('../sources/deriv-historical-sessions');
const sym='frxXAUUSD',weekday='2026-12-16',weekend='2026-12-13';
const hh=(d,t)=>Date.parse(d+'T'+t+'Z');
const raw=(date,open,close,items=[{underlying_symbol:sym,times:{open,close}}])=>({msg_type:'trading_times',req_id:1,echo_req:{trading_times:date},
 trading_times:{markets:[{name:'Commodities',submarkets:[{symbols:items}]}]}});
test('attests only the dated closed window from the exact provider instrument',()=>{
 const day=normalize(raw(weekday,['00:00:00','23:00:00'],['22:00:00','23:59:59']),{date:weekday,symbol:sym});
 const from=hh(weekday,'22:00:00'),to=hh(weekday,'23:00:00');
 assert.equal(day.windows[1].to,hh('2026-12-17','00:00:00'));
 assert.equal(attestGap({symbol:sym,from,to,days:[day]}).ok,true);
 assert.equal(attestGap({symbol:sym,from:from-1,to,days:[day]}).reason,'marche_ouvert_dans_le_trou');
 assert.equal(attestGap({symbol:sym,from,to:to+1,days:[day]}).reason,'marche_ouvert_dans_le_trou');
 assert.equal(attestGap({symbol:'frxEURUSD',from,to,days:[day]}).reason,'preuve_incoherente');
});
test('explicit provider closure can span a full UTC day, never a missing next day',()=>{
 const day=normalize(raw(weekend,['--'],['--']),{date:weekend,symbol:sym});
 const from=hh(weekend,'00:00:00'),to=from+86400000;
 assert.equal(attestGap({symbol:sym,from,to,days:[day]}).ok,true);
 assert.equal(attestGap({symbol:sym,from,to:to+1,days:[day]}).reason,'jour_manquant');
});
test('malformed schedules and mismatched provider date or instrument fail closed',()=>{
 const f=(x,d=weekday,s=sym)=>normalize(x,{date:d,symbol:s});
 assert.throws(()=>f(raw(weekday,['--'],['21:00:00'])));
 assert.throws(()=>f(raw(weekday,['21:00:00'],['07:00:00'])));
 assert.throws(()=>f(raw(weekday,['00:00:00','05:00:00'],['08:00:00','09:00:00'])));
 assert.throws(()=>f(raw(weekday,['00:00:00'],['00:00:00'])));
 assert.throws(()=>f(raw(weekday,['--'],['--']),weekend));
 assert.throws(()=>f(raw(weekday,['--'],['--']),weekday,'frxEURUSD'));
 assert.throws(()=>f(raw('2026-02-30',['--'],['--']),'2026-02-30'));
});
test('socket request uses only the public dated schedule and closes after a correlated response',async()=>{
 let requested,closed=0; const fake={send(x){requested=JSON.parse(x);queueMicrotask(()=>this.onmessage({data:JSON.stringify(raw(weekday,['--'],['--']))}))},close(){closed++}};
 const got=await fetchDay({date:weekday,symbol:sym},{socketFactory:()=>{queueMicrotask(()=>fake.onopen());return fake}});
 assert.deepEqual(requested,{trading_times:weekday,req_id:1});
 assert.equal(got.symbol,sym);assert.equal(closed,1);
});
