'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const Scan=require('../delivery/scan');
const {createCalendarCache}=require('../data-engine/radar-session-quality');
const DAY=86400000;
const now=Date.parse('2026-12-07T08:35:00Z');
const currDay=Date.parse('2026-12-07T00:00:00Z');
const close=Date.parse('2026-12-04T20:55:00Z');
const week=['Mon','Tue','Wed','Thu','Fri'];
const schedule=(day,{id='frxEURUSD',echo=day}={})=>{
  const times=['2026-12-05','2026-12-06'].includes(day)?{open:['--'],close:['--']}:
    {open:['00:00:00'],close:[day==='2026-12-04'?'20:55:00':'23:59:59']};
  return {echo_req:{trading_times:echo},trading_times:{markets:[{submarkets:[{symbols:[{underlying_symbol:id,times,trading_days:week}]}]}]}};
};
const bars=(tf,gap=false)=> {
  const step=tf==='5m'?300000:900000;
  const make=t=>({t,closed:true,o:100,h:101,l:99,c:100,v:14});
  const parts=[];
  for(let t=Math.floor(close/step)*step-60*step;t<close;t+=step)parts.push(make(t));
  for(let t=currDay;t+step<=now;t+=step)if(!gap||t!==currDay+step)parts.push(make(t));
  return parts;
};
function fixture({symbol='frxEURUSD',provider='deriv',source='rest',missing=false,calendarMode='normal',stale=false,weekend=false,scanMode=Scan.MODES_SCAN.SURVEILLANCE}={}){
  let calendarCalls=0,engineCalls=0,currentClock=weekend?Date.parse('2026-12-05T22:00:00Z'):now;
  const market={TF_MS:{'5m':300000,'15m':900000},listSymbols:()=>[{symbol,provider}],
    getCandles:async(_,tf)=>({provider,source,candles:weekend?bars(tf).filter(b=>b.t<currDay):stale?bars(tf).slice(0,-5):bars(tf,missing)}),
    providerById:()=>({id:'deriv',_askOnce:async ({trading_times:day})=>{
      calendarCalls++;
      if(calendarMode==='error')throw Error('fixture absent');
      if(day==='2026-12-05'){
        if(calendarMode==='markets-shape')return {echo_req:{trading_times:day},trading_times:{markets:{}}};
        if(calendarMode==='submarkets-shape')return {echo_req:{trading_times:day},trading_times:{markets:[null]}};
        if(calendarMode==='symbols-shape')return {echo_req:{trading_times:day},trading_times:{markets:[{submarkets:[{symbols:{}}]}]}};
      }
      if(calendarMode==='timeout')currentClock=now+45*60000;
      return schedule(day,calendarMode==='wrong'?{id:'frxGBPUSD'}:calendarMode==='echo'?{echo:'2026-12-10'}:{});
    }})
  };
  const options={market,signals:{decider:()=>{engineCalls++;return {decision:'NO_TRADE',raison:'cas-test'};}},
    clock:()=>currentClock,mode:scanMode,symbolesAutorises:[{symbol,provider}],
    tfsPour:()=>['5m','15m'],strategies:[{id:'invalid',executable:false}]};
  return {run:mode=>Scan.scanComplet({...options,radarSessionMode:mode}),calls:()=>({calendarCalls,engineCalls})};
}
test('Radar admits only the confirmed weekend on exact EUR/USD M5 and M15; zero strategy stays zero',async()=>{
  const e=fixture(), r=await e.run('1');
  for(const tf of ['5m','15m']){
    assert.equal(r.couverture[tf].cotationsValides,1);
    assert.equal(r.couverture[tf].sessionsEURUSD.status,'applique');
    assert.equal(r.couverture[tf].sessionsEURUSD.retained,0);
    assert.equal(r.couverture[tf].evaluations,0);
  }
  assert.equal(r.signaux,0);
  assert.equal(e.calls().engineCalls,0);
  assert.ok(e.calls().calendarCalls<=3,'Two timeframes should share the same exact UTC calendar requests');
});
test('disabled uses existing behavior without fetching; shadow does not admit the feed',async()=>{
  const e=fixture(), off=await e.run('0');
  assert.equal(e.calls().calendarCalls,0);
  assert.equal(off.couverture['5m'].cotationsValides,0);
  const shadow=await e.run('shadow');
  assert.equal(shadow.couverture['5m'].sessionsEURUSD.status,'observation');
  assert.equal(shadow.couverture['5m'].cotationsValides,0);
  assert.equal(shadow.signaux,0);
});
test('true missing, wrong or missing schedule, stale and newly stale feeds all remain refused',async()=>{
  for(const opts of [{missing:true},{calendarMode:'wrong'},{calendarMode:'echo'},{calendarMode:'error'},{calendarMode:'timeout'},{stale:true}]){
    const e=fixture(opts),r=await e.run('1');
    assert.equal(r.couverture['5m'].cotationsValides,0,JSON.stringify(opts));
    assert.equal(r.couverture['15m'].cotationsValides,0,JSON.stringify(opts));
    assert.equal(r.signaux,0);
    if(opts.missing)assert.equal(r.couverture['5m'].sessionsEURUSD.missingDuringOpen,1);
    if(opts.stale)assert.ok(r.erreurs.some(x=>x.includes('données non fiables')));
  }
});
test('no exemption or calendar request for unrelated instruments/providers or offline loads',async()=>{
  for(const opts of [{symbol:'frxGBPUSD'},{symbol:'R_75'},{provider:'yahoo'},{source:'cache'}]){
    const e=fixture(opts),r=await e.run('1');
    assert.equal(e.calls().calendarCalls,0);
    assert.equal(r.couverture['5m'].cotationsValides,0);
  }
});
test('calendar cache deduplicates and expires both proof and failure',async()=>{
  let instant=now,queries=0;
  const c=createCalendarCache(async day=>{queries++;return schedule(day);},()=>instant);
  const day='2026-12-04';
  await Promise.all([c(day),c(day)]);
  assert.equal(queries,1);
  instant+=DAY;
  await c(day);
  assert.equal(queries,2);
  const failed=createCalendarCache(async()=>{queries++;throw Error('fixture');},()=>instant);
  await failed(day);await failed(day);
  assert.equal(queries,3);
  instant+=120001;
  await failed(day);
  assert.equal(queries,4);
});

test('a malformed calendar date stays unknown without erasing the scan quality evidence',async()=>{
  for(const calendarMode of ['markets-shape','submarkets-shape','symbols-shape']){
    const e=fixture({calendarMode}),r=await e.run('1');
    for(const tf of ['5m','15m']){
      const result=r.couverture[tf];
      assert.equal(result.cotationsValides,0);
      assert.equal(result.sessionsEURUSD.status,'non_confirme');
      assert.equal(result.sessionsEURUSD.unverified,tf==='5m'?288:96);
      assert.ok(result.sessionsEURUSD.closedConfirmed>0);
    }
    assert.equal(r.signaux,0);
    assert.equal(e.calls().engineCalls,0);
  }
});

test('closed EUR/USD gets a distinct reason only with exact Deriv evidence; no evaluation',async()=>{
  const e=fixture({weekend:true}), r=await e.run('1');
  for(const tf of ['5m','15m']){
    assert.equal(r.couverture[tf].cotationsValides,0);
    assert.equal(r.couverture[tf].evaluations,0);
    assert.ok(r.erreurs.some(x=>x.startsWith('frxEURUSD '+tf+' : marché fermé selon les horaires Deriv')));
  }
  assert.equal(e.calls().calendarCalls,1);
  assert.equal(e.calls().engineCalls,0);
  for(const mode of ['wrong','error','markets-shape']){
    const u=await fixture({weekend:true,calendarMode:mode}).run('1');
    assert.equal(u.erreurs.some(x=>x.includes('marché fermé')),false);
    assert.ok(u.erreurs.some(x=>x.includes('données non fiables')));
  }
  const shadow=fixture({weekend:true});
  assert.equal((await shadow.run('shadow')).erreurs.some(x=>x.includes('marché fermé')),false);
  assert.equal(shadow.calls().calendarCalls,0);
});
test('research and trade-authorized scans do not consult or apply the Radar calendar',async()=>{
  for(const scanMode of [Scan.MODES_SCAN.EXPLORATION,Scan.MODES_SCAN.TRADING_AUTORISE]){
    const e=fixture({scanMode}), r=await e.run('1');
    assert.equal(e.calls().calendarCalls,0);
    assert.equal(r.couverture['15m'].cotationsValides,0);
    assert.equal(r.signaux,0);
  }
});

test('deployment default applies to the exact Radar scope and can be disabled (no strategy or signal)',async()=>{
  const e=fixture({weekend:true});
  const defaults=await e.run(undefined);
  assert.ok(defaults.erreurs.some(x=>x.includes('marché fermé selon les horaires Deriv')));
  assert.equal(defaults.couverture['5m'].evaluations,0);
  assert.equal(defaults.signaux,0);
  const off=await e.run('0');
  assert.ok(off.erreurs.some(x=>x.includes('données non fiables')));
  assert.equal(off.erreurs.some(x=>x.includes('marché fermé')),false);
});
