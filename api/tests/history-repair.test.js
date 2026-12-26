'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Repair=require('../strategy-engine/history-repair'),Sessions=require('../strategy-engine/research-session-gaps'),Q=require('../data-engine/quality');
const step=3600000,start=Date.parse('2024-01-01T00:00:00Z'),tf='1h',asOf=start+160*step;
const row=(i,provider='deriv')=>({t:start+i*step,o:100,h:102,l:99,c:101,provider,closed:true});
const source=(kind,symbol,provider='deriv',open=false)=>({id:provider,symbols:[{symbol,kind}],_askOnce:async req=>({msg_type:'trading_times',echo_req:{trading_times:req.trading_times},trading_times:{markets:[{name:kind,submarkets:[{symbols:[{underlying_symbol:symbol,times:{open:[open?'00:00:00':'--'],close:[open?'23:59:59':'--']}}]}]}]}})});
const market=(p)=>({TF_MS:Q.TF_MS,providerById:()=>p});
function fixture({symbol='R_75',kind='synthétique',provider='deriv',open=false,missing=[40],download=true,bad=false}={}){
 const rows=new Map(Array.from({length:160},(_,i)=>[i,row(i,provider)]).filter(([i])=>!missing.includes(i)).map(([,b])=>[b.t,b]));
 const calls=[];
 const repo={read:async(s,u,p,{limite,jusqua})=>{assert.deepEqual([s,u,p],[symbol,tf,provider]);return [...rows.values()].filter(x=>x.t<=jusqua).sort((a,b)=>a.t-b.t).slice(-limite)},write:async(s,u,p,bars)=>{assert.deepEqual([s,u,p],[symbol,tf,provider]);for(const b of bars)rows.set(b.t,b);return {ok:true}}};
 const history={telechargerSegment:async x=>{calls.push(x);if(!download)return [];return missing.map(i=>row(i,bad?'other':provider)).filter(b=>b.t>=x.from&&b.t<x.to);}};
 return {args:{repo,history,market:market(source(kind,symbol,provider,open)),quality:Q,symbol,provider,tf,limit:160,asOf},calls};
}
test('even a single missing H1 on continuous Deriv or crypto Binance is repaired and reread, never tolerated',async()=>{
 for(const cfg of [{},{symbol:'BTCUSDT',kind:'crypto',provider:'binance'}]){
  const f=fixture(cfg);const r=await Repair.repair(f.args);
  assert.equal(r.ok,true);assert.equal(r.rows.length,160);assert.deepEqual(r.segmentsRepares,[{from:start+40*step,to:start+41*step,count:1}]);
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].provider,cfg.provider||'deriv');
 }
});
test('Forex, metal and real index closures require distinct exact provider evidence; no retrieval for verified closure',async()=>{
 for(const [symbol,kind] of [['frxEURUSD','forex'],['frxXAUUSD','métal'],['OTC_NDX','indice']]){
  const f=fixture({symbol,kind,missing:[40]});const r=await Repair.repair(f.args);
  assert.equal(r.ok,true);assert.equal(r.rows.length,159);assert.equal(f.calls.length,0);assert.equal(r.proof.receipts[0].symbol,symbol);
  const opened=fixture({symbol,kind,open:true});const rr=await Repair.repair(opened.args);assert.equal(rr.ok,true);assert.equal(opened.calls.length,1);assert.equal(rr.rows.length,160);
 }
});
test('unknown calendar refuses gap; incomplete or wrong-provider repair never verifies',async()=>{
 const missing=fixture({symbol:'GC=F',kind:'metal',provider:'yahoo'});const r=await Repair.repair(missing.args);
 assert.equal(r.ok,false);assert.equal(r.proof.trousNonVerifies.length,1);assert.equal(missing.calls.length,0);
 const f=fixture({download:false});const bad=await Repair.repair(f.args);assert.equal(bad.ok,false);assert.equal(bad.proof.trousReels.length,1);
 await assert.rejects(Repair.repair(fixture({bad:true}).args),/hors périmètre/);
});
test('calendar receipt cannot hide OHLC faults or off-grid missing intervals',async()=>{
 const rows=[row(1),row(3),{...row(4),h:98}];const q=Q.analyserClotures(rows,{timeframe:tf,historique:true,maintenant:asOf});
 const result=await Sessions.inspect({market:market(source('forex','frxEURUSD')),symbol:'frxEURUSD',provider:'deriv',rows,step,quality:q});
 assert.equal(result.receipts.length,0);assert.equal(Sessions.permit(rows,step,q,result.receipts,{strict:true}),false);
 assert.equal(Sessions.gaps([row(1),{...row(2),t:row(2).t+1}],step),null);
});
