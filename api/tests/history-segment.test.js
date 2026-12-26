'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

const dossier=fs.mkdtempSync(path.join(os.tmpdir(),'history-segment-'));
process.env.HISTORIQUE_DOSSIER=dossier;
const H=require('../sources/historique');
const {TF_MS}=require('../sources/market');
const STEP=60000,T0=Date.UTC(2026,0,1),clock=()=>T0+60_000*10_000;
const k=(t,pas=STEP)=>[t,'100','103','99','102','4',t+pas-1];
const d=t=>({open_time:t/1000,epoch:t/1000+60,open:100,high:103,low:99,close:102});
const ok=rows=>({ok:true,json:async()=>rows});
const noWait=async()=>{};

test('Binance segment uses exact UTC start/end, pages large ranges and never mutates history file',async t=>{
  const calls=[];
  const from=T0,to=from+2501*STEP;
  const candles=await H.telechargerSegment({provider:'binance',symbol:'BTCUSDT',tf:'1m',from,to},
    {clock,pause:noWait,fetch:async url=>{
      const q=new URL(url).searchParams;calls.push(Object.fromEntries(q));
      assert.equal(q.get('symbol'),'BTCUSDT');
      return ok(Array.from({length:+q.get('limit')},(_,i)=>k(+q.get('startTime')+i*STEP)));
    }});
  assert.equal(candles.length,2501);
  assert.equal(candles[0].t,from);
  assert.equal(candles.at(-1).t,to-STEP);
  assert.ok(candles.every(b=>b.closed&&b.provider==='binance'));
  assert.deepEqual(calls.map(q=>+q.limit),[1000,1000,501]);
  assert.deepEqual(calls.map(q=>+q.startTime),[from,from+1000*STEP,from+2000*STEP]);
  assert.ok(calls.every(q=>+q.endTime===to-1));
  assert.deepEqual(fs.readdirSync(dossier),[]);
});
test('Deriv exact segment pages disjoint bounds and keeps an entirely empty middle page as an explicit gap',async()=>{
  const calls=[];
  const from=T0,to=from+2501*STEP;
  const rows=await H.telechargerSegment({provider:'deriv',symbol:'frxEURUSD',tf:'1m',from,to},
    {clock,deriv:async q=>{
      calls.push(q);
      assert.equal(q.ticks_history,'frxEURUSD');
      assert.equal(q.granularity,60);
      assert.equal(q.adjust_start_time,undefined);
      const candles=calls.length===2?[]:Array.from({length:q.count},(_,i)=>d(q.start*1000+i*STEP));
      return {echo_req:{ticks_history:'frxEURUSD'},candles};
    }});
  assert.deepEqual(calls.map(q=>q.count),[1000,1000,501]);
  assert.deepEqual(calls.map(q=>q.start*1000),[from,from+1000*STEP,from+2000*STEP]);
  assert.deepEqual(calls.map(q=>(+q.end+1)*1000),[from+1000*STEP,from+2000*STEP,to]);
  assert.equal(rows.length,1501);
  assert.equal(rows[999].t,from+999*STEP);
  assert.equal(rows[1000].t,from+2000*STEP);
  assert.equal(rows.at(-1).t,to-STEP);
  assert.ok(rows.every(b=>b.provider==='deriv'&&b.closed));
});
test('exact duplicate is deduplicated; contradictions fail closed', async()=>{
  let calls=0;
  const scope={provider:'binance',symbol:'BTCUSDT',tf:'1m',from:T0,to:T0+3*STEP};
  const candles=await H.telechargerSegment(scope,{clock,pause:noWait,fetch:async()=>{
    calls++;return ok(calls===1?[k(T0),k(T0),k(T0+STEP)]:[k(T0+2*STEP)]);
  }});
  assert.equal(candles.length,3);
  const conflict=k(T0);conflict[4]='101';
  await assert.rejects(H.telechargerSegment(scope,{clock,pause:noWait,fetch:async()=>ok([k(T0),conflict])}),/contradictoire/);
});
test('Binance repeated non-progressing pages and off-grid timestamps fail closed', async()=>{
  let calls=0;
  const scope={provider:'binance',symbol:'BTCUSDT',tf:'1m',from:T0,to:T0+3*STEP};
  await assert.rejects(H.telechargerSegment(scope,{clock,pause:noWait,fetch:async()=>{
    calls++;return ok([k(T0)]);
  }}),/hors segment|sans progression/);
  assert.equal(calls,2);
  await assert.rejects(H.telechargerSegment(scope,{clock,pause:noWait,fetch:async()=>ok([k(T0+1)])}),/Horodatage UTC/);
});
test('Deriv wrong symbol, off-grid and out-of-segment pages fail closed', async()=>{
  const scope={provider:'deriv',symbol:'R_75',tf:'1m',from:T0,to:T0+3*STEP};
  await assert.rejects(H.telechargerSegment(scope,{clock,deriv:async()=>({echo_req:{ticks_history:'R_50'},candles:[d(T0)]})}),/Identité/);
  await assert.rejects(H.telechargerSegment(scope,{clock,deriv:async()=>({candles:[d(T0+1000)]})}),/Horodatage UTC/);
  await assert.rejects(H.telechargerSegment(scope,{clock,deriv:async()=>({candles:[d(scope.to)]})}),/hors segment/);
});
test('closed OHLCV and native Binance close timestamp are strict',async()=>{
  const scope={provider:'binance',symbol:'BTCUSDT',tf:'1m',from:T0,to:T0+3*STEP};
  for(const [index,value] of [[2,'98'],[3,'101'],[4,null],[5,-1],[6,T0+1]]){
    const row=k(T0);row[index]=value;
    await assert.rejects(H.telechargerSegment(scope,{clock,pause:noWait,fetch:async()=>ok([row])}),/invalide|numérique|Clôture/);
  }
  await assert.rejects(H.telechargerSegment({...scope,to:clock()+STEP},{clock}),/non clôturées/);
  await assert.rejects(H.telechargerSegment({...scope,from:T0+1},{clock}),/non alignées/);
});
test('recent history paginates backward at exclusive boundary and counts only closed bars', async()=>{
  const calls=[];const now=T0+2503*STEP+1000;
  const rows=await H.telechargerBinance('BTCUSDT','1m',2500,{clock:()=>now,pause:noWait,fetch:async url=>{
    const q=new URL(url).searchParams;calls.push(q);
    const latest=Math.floor(+q.get('endTime')/STEP)*STEP;
    return ok(Array.from({length:+q.get('limit')},(_,i)=>k(latest-i*STEP)));
  }});
  assert.equal(rows.length,2500);
  assert.equal(rows.at(-1).t,T0+2502*STEP);
  assert.equal(+calls[0].get('endTime'),T0+2503*STEP-1);
  assert.equal(+calls[1].get('endTime'),T0+1503*STEP-1);
  assert.equal(+calls[2].get('endTime'),T0+503*STEP-1);
});
test('Deriv recent history requests explicit count, exact seconds, rejects malformed OHLC', async()=>{
  let count=0;
  const now=T0+3*STEP+1000;
  const rows=await H.telechargerDeriv('R_75','1m',2,{clock:()=>now,deriv:async q=>{
    count++;
    assert.equal(q.count,3);assert.equal(q.end,String((T0+3*STEP)/1000-1));
    return {candles:[d(T0+STEP),d(T0+2*STEP)]};
  }});
  assert.equal(count,1);assert.equal(rows.length,2);
  await assert.rejects(H.telechargerDeriv('R_75','1m',1,{clock:()=>now,deriv:async()=>({candles:[{...d(T0),close:'NaN'}]})}),/numérique/);
});
test('unsupported exact Yahoo, other provider and unsupported units never substitute',async()=>{
  const scope={symbol:'BTC-USD',tf:'1m',from:T0,to:T0+STEP};
  let calls=0;const deps={clock,fetch:async()=>{calls++;},deriv:async()=>{calls++;}};
  await assert.rejects(H.telechargerSegment({...scope,provider:'yahoo'},deps),/non attestée/);
  await assert.rejects(H.telechargerSegment({...scope,provider:'twelvedata'},deps),/Identité/);
  await assert.rejects(H.telechargerSegment({...scope,provider:'deriv',tf:'1w'},deps),/non supportée|non native/);
  assert.equal(calls,0);
});
test('H2 native when platform registry is available (not approximated from H1)',async()=>{
  assert.equal(TF_MS['2h'],7200000);
  {
    const from=T0,to=from+7200000;
    const binance=await H.telechargerSegment({symbol:'BTCUSDT',tf:'2h',provider:'binance',from,to},
      {clock,pause:noWait,fetch:async url=>{assert.equal(new URL(url).searchParams.get('interval'),'2h');return ok([k(from,7200000)]);}});
    const deriv=await H.telechargerSegment({symbol:'R_75',tf:'2h',provider:'deriv',from,to},
      {clock,deriv:async q=>{assert.equal(q.granularity,7200);return {candles:[d(from)]};}});
    assert.equal(binance.length,1);assert.equal(deriv.length,1);
    await assert.rejects(H.telecharger({symbol:'GC=F',tf:'2h',provider:'yahoo',nombre:4}),/Yahoo non native/);
  }
});

test('recent Deriv discards only the incomplete oldest provider boundary, never rounds it',async()=>{
 const now=T0+4*STEP,seen=[];
 const rows=await H.telechargerDeriv('frxXAUUSD','1m',2,{clock:()=>now,deriv:async q=>{seen.push(q);return {candles:[d(T0+STEP+15000),d(T0+2*STEP),d(T0+3*STEP)]};}});
 assert.deepEqual(rows.map(r=>r.t),[T0+2*STEP,T0+3*STEP]);assert.equal(seen.length,1);
 await assert.rejects(H.telechargerDeriv('frxXAUUSD','1m',2,{clock:()=>now,deriv:async()=>({candles:[d(T0+STEP),d(T0+2*STEP+15000),d(T0+3*STEP)]})}),/Horodatage UTC/);
});
