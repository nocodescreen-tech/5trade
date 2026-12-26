'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Calendar=require('../core/timeframes'),Market=require('../sources/market');
const H=require('../sources/historique'),Archive=require('../data-engine/provider-candles');
const Contract=require('../strategy-engine/strategy-contract'),WF=require('../engine/universal-walk-forward');
const week=7*86400000,monday=Date.UTC(2025,10,3),current=monday+3*week;
const row=(t)=>[t,'100','102','99','101','5',t+week-1];
const closed=t=>({t,o:100,h:102,l:99,c:101,v:5,closed:true,provider:'binance'});
test('W1 is native only on the integrated Binance source; the shared operational engine remains deliberately disabled',()=>{
 assert.equal(Calendar.BINANCE_WEEKLY.step,week);
 assert.equal(Calendar.floorNativeOpen(current+5*86400000,'binance','1w'),current);
 assert.equal(Calendar.floorNativeOpen(current,'binance','1w'),current);
 assert.ok(Calendar.isNativeGrid(monday,'binance','1w'));
 assert.equal(Calendar.isNativeGrid(Date.UTC(2025,10,6),'binance','1w'),false); // Thursday
 assert.equal(monday%week===0,false);
 assert.equal(Calendar.intervalSpec('deriv','1w'),null);
 assert.equal(Calendar.intervalSpec('yahoo','1w'),null);
 assert.equal(Calendar.intervalSpec('twelvedata','1w'),null);
 assert.equal(Calendar.intervalSpec('binance','1M'),null);
 const cap=Contract.checkProviderTfSupport('W1','binance');
 assert.equal(cap.supported,false);
 assert.equal(Contract.checkProviderTfSupport('W1').supported,false);
 assert.equal(cap.nativeData,true);
 assert.equal(cap.engineSupported,false);
 assert.equal(Contract.checkProviderTfSupport('W1','deriv').supported,false);
 assert.equal(Contract.checkProviderTfSupport('W1','yahoo').supported,false);
 assert.equal(Contract.checkProviderTfSupport('W1','twelvedata').supported,false);
 assert.equal(Market.providerStatus().available.find(p=>p.id==='binance').weeklyCapability.nativeData,true);
 assert.equal(Market.providerStatus().available.find(p=>p.id==='deriv').weeklyCapability.nativeData,false);
 assert.ok(!Market.TIMEFRAMES.includes('1w'));
 assert.equal(WF.normalizeTf('1w'),null); // not a declaration of validated replay
});
test('native Binance recent W1 starts on Mondays, end cursor excludes current open week and validates exact close timestamp',async()=>{
 const calls=[],now=current+5*86400000;
 const fetch=async url=>{
  const q=new URL(url).searchParams;
  calls.push(Object.fromEntries(q));
  return {ok:true,json:async()=>[row(monday),row(monday+week),row(monday+2*week)]};
 };
 const got=await H.telechargerBinance('BTCUSDT','1w',3,{fetch,clock:()=>now,pause:async()=>{}});
 assert.deepEqual(got,[closed(monday),closed(monday+week),closed(monday+2*week)]);
 assert.equal(calls[0].interval,'1w');
 assert.equal(calls[0].timeZone,'0');
 assert.equal(Number(calls[0].endTime),current-1);
 for(const bad of [row(monday+3*86400000),[...row(monday).slice(0,6),monday+week],row(current)]){
  await assert.rejects(H.telechargerBinance('BTCUSDT','1w',1,{clock:()=>now,fetch:async()=>({ok:true,json:async()=>[bad]})}),
   /Horodatage|Clôture|hors bornes/);
 }
});
test('W1 segment pagination keeps exact Monday UTC bounds and never invents missing weeks',async()=>{
 const from=Date.UTC(1990,0,1),to=from+1002*week,calls=[];
 const deps={clock:()=>to+week,pause:async()=>{},fetch:async url=>{
   const q=new URL(url).searchParams;
   const cursor=Number(q.get('startTime')),limit=Number(q.get('limit'));calls.push([cursor,limit,q.get('endTime')]);
   const rows=Array.from({length:limit},(_,i)=>row(cursor+i*week)).filter(r=>r[0]!==from+500*week);
   return {ok:true,json:async()=>rows};
 }};
 const got=await H.telechargerSegment({symbol:'BTCUSDT',provider:'binance',tf:'1w',from,to},deps);
 assert.deepEqual(calls,[[from,1000,String(to-1)],[from+1000*week,2,String(to-1)]]);
 assert.equal(got.length,1001);
 assert.ok(!got.some(x=>x.t===from+500*week));
 await assert.rejects(H.telechargerSegment({symbol:'BTCUSDT',provider:'binance',tf:'1w',from:from+86400000,to},deps),/non alignées/);
 assert.equal(calls.length,2);
});
test('native W1 REST marks the still-open week as open, research fetch returns only closed weeks; providers never fall back',async()=>{
 const saved=global.fetch,now=Date.now(),open=Calendar.floorNativeOpen(now,'binance','1w'),requestLog=[];
 try{
  global.fetch=async url=>{
    const q=new URL(url).searchParams;requestLog.push(Object.fromEntries(q));
    assert.equal(q.get('symbol'),'BTCUSDT');assert.equal(q.get('interval'),'1w');assert.equal(q.get('timeZone'),'0');
    return{ok:true,json:async()=>q.has('endTime')?[row(open-2*week),row(open-week)]:[row(open-week),row(open)]};
  };
  const display=await Market.getNativeWeeklyCandles('BTCUSDT',2,'binance');
  assert.equal(display.candles[0].closed,true);
  assert.equal(display.candles[1].closed,false);
  assert.equal(display.provider,'binance');
  const research=await Market.getNativeWeeklyCandles('BTCUSDT',2,'binance',{closedOnly:true});
  assert.deepEqual(research.candles.map(x=>x.t),[open-2*week,open-week]);
  await assert.rejects(Market.getCandles('R_75','1w',2,'deriv'),/ne propose pas W1/);
  await assert.rejects(Market.getResearchCandles('R_75','1w',2,'deriv'),/ne propose pas W1/);
  await assert.rejects(H.telechargerDeriv('R_75','1w',2),/non supportée/);
  await assert.rejects(Market.providerById('deriv').candles('R_75','1w',2),/non native/);
  assert.throws(()=>Market.watch('BTCUSDT','1w',()=>{},'binance'),/inconnu/); // stream path not advertised
  await assert.rejects(Market.getCandles('BTCUSDT','1w',2,'binance'),/non intégré au graphique/);
  await assert.rejects(Market.getResearchCandles('BTCUSDT','1w',2,'binance'),/non intégré au rejeu/);
  assert.equal(requestLog.length,2);
  global.fetch=async()=>({ok:true,json:async()=>[row(open-4*86400000)]});
  await assert.rejects(Market.getNativeWeeklyCandles('BTCUSDT',1,'binance'),/W1 Binance invalide/);
 }finally{global.fetch=saved;}
});
test('W1 archive requires explicitly sourced Binance rows, Monday bounds, no partial week and correct OHLC',()=>{
 assert.equal(Archive.validKey('BTCUSDT','1w','binance'),true);
 for(const p of ['deriv','yahoo','twelvedata'])assert.equal(Archive.validKey('BTCUSDT','1w',p),false);
 assert.equal(Archive.validKey('BTCUSDT','1M','binance'),false);
 assert.equal(Archive.prepare([closed(monday)],'1w','binance',monday+week).length,1);
 for(const row of [closed(monday+3*86400000),{...closed(monday),provider:'deriv'},{...closed(monday),provider:undefined},
  {...closed(monday),h:90},{...closed(monday),closed:false}])
  assert.throws(()=>Archive.prepare([row],'1w','binance',monday+3*week),/incohérente/);
 assert.throws(()=>Archive.prepare([closed(monday)],'1w','binance',monday+week-1),/non clôturée/);
});
test('native W1 persists and rereads exact Monday rows in disposable PostgreSQL without crossing source or period',
 {skip:!process.env.TEST_DATABASE_URL},async()=>{
 const target=new URL(process.env.TEST_DATABASE_URL);
 assert.ok(['localhost','127.0.0.1','[::1]'].includes(target.hostname)&&target.username==='5trade_ci'&&target.pathname==='/5trade_test','disposable PostgreSQL required');
 const sql=require('postgres')(process.env.TEST_DATABASE_URL,{max:1,onnotice:()=>{}});
 const symbol='W1_CI_'+require('node:crypto').randomUUID();
 const archive=Archive.repository(sql);
 try{
  await archive.init();
  const written=await archive.write(symbol,'1w','binance',[closed(monday),closed(monday+week)]);
  assert.equal(written.ecrites,2);
  assert.deepEqual(await archive.read(symbol,'1w','binance',{limite:2}),[closed(monday),closed(monday+week)]);
  assert.deepEqual(await archive.read(symbol,'1w','binance',{limite:2,jusqua:monday}),[closed(monday)]);
  assert.deepEqual(await archive.read(symbol,'1d','binance',{limite:2}),[]);
  await assert.rejects(archive.read(symbol,'1w','deriv'),/invalide/);
  await assert.rejects(archive.write(symbol,'1w','binance',[{...closed(monday),c:100}]),/contradictoire/);
  await sql`insert into provider_candles(provider,symbol,timeframe,t,o,h,l,c,v)
     values('binance',${symbol},'1w',${monday+week+3*86400000},100,102,99,101,5)`;
  await assert.rejects(archive.read(symbol,'1w','binance',{limite:3}),/incohérente/);
 }finally{
  try{await sql`delete from provider_candles where symbol=${symbol}`;}
  finally{await sql.end({timeout:5});}
 }
});
