'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {defaults,scope,load,observeMacro}=require('../../frontend/src/pages/market-sessions-panel');
const now=Date.UTC(2026,11,17,17,30),form=defaults(now);
const summary={clotures:220,ouvertAttendu:225,absentesPendantOuverture:5,fermeturesConfirmees:63,absentesNonVerifiees:0,presentsHorsSeance:0};
const response={success:true,joursNonSynchronises:[],result:{...scope(form,now),mode:'diagnostic_structurel_sessions',macroPointInTime:false,qualification:false,publication:false,ordres:false,perDay:[],summary}};
test('UTC dates exclude the current unfinished day and never submit free-form provider/instrument',()=>{
 assert.deepEqual(form,{symbol:'frxEURUSD',tf:'5m',from:'2026-12-12',to:'2026-12-17'});
 for(const patch of [{symbol:'BTCUSDT'},{tf:'1w'},{from:'2026-09-01'},{to:'2026-12-18'},{from:'2026-11-31'},{from:form.to}])
  assert.throws(()=>scope({...form,...patch},now));
 assert.equal(scope({...form,provider:'other'},now).provider,'deriv');
});
test('reading is GET-only while syncing explicitly posts the same bounded research scope',async()=>{
 const calls=[],api=async(...args)=>{calls.push(args);return {ok:true,json:async()=>response};};
 const r=await load(api,form,false,now);
 await load(api,form,true,now);
 assert.equal(calls[0].length,1);
 assert.match(calls[0][0],/^\/backtest\/imported-research\/market-sessions\?/);
 assert.equal(new URLSearchParams(calls[0][0].split('?')[1]).get('symbol'),'frxEURUSD');
 assert.equal(calls[1][1].method,'POST');assert.deepEqual(JSON.parse(calls[1][1].body),scope(form,now));
 assert.equal(r.result.qualification,false);assert.equal(r.result.summary.absentesPendantOuverture,5);
});
test('unverified server statistics or accidental qualification can never appear as session proof',async()=>{
 for(const patch of [{publication:true},{macroPointInTime:true},{symbol:'frxXAUUSD'},{to:'2026-12-16'},{summary:{...summary,clotures:-1}}]){
  const api=async()=>({ok:true,json:async()=>({...response,result:{...response.result,...patch}})});
  await assert.rejects(load(api,form,false,now),/inattendue/);
 }
});

test('macro pilot is explicitly partial and reconciled to the archive count',async()=>{
 const macro={mode:'source_officielle_partielle',calendarComplete:false,researchOnly:true,
  evaluated:218,excluded:2,unknown:217,restrictedAt:['2026-12-15T13:30:00.000Z']};
 const result=async pilot=>load(async()=>({ok:true,json:async()=>({...response,result:{...response.result,macroPilot:pilot}})}),form,false,now);
 assert.deepEqual((await result(macro)).result.macroPilot,macro);
 for(const patch of [{calendarComplete:true},{unknown:218},{excluded:3},{restrictedAt:['later']},{researchOnly:false}])
  await assert.rejects(result({...macro,...patch}),/inattendue/);
});

test('supports fixed native research units, blocks unfinished dates and excessive slot count',()=>{
 for(const tf of ['1m','5m','15m','30m','1h','2h','4h','8h','1d'])assert.equal(scope({...form,tf},now).tf,tf);
 assert.equal(scope({...form,tf:'1h',from:'2026-11-01'},now).from,'2026-11-01');
 assert.throws(()=>scope({...form,tf:'1m',from:'2026-11-01'},now),/50 000/);
});


test('BLS observer posts only fixed source and rejects unexpected qualification or complete calendar',async()=>{
 const calls=[];
 const body={success:true,calendarComplete:false,qualification:false,publication:false,ordres:false,coverage:{source:'bls-ics',calendarComplete:false},
   snapshot:{calendarComplete:false,bodySha256:'a'.repeat(64),observedAt:now,eventCount:0,events:[]}};
 const got=await observeMacro(async(...args)=>{calls.push(args);return {ok:true,json:async()=>body}});
 assert.equal(JSON.parse(calls[0][1].body).source,'bls');assert.deepEqual(Object.keys(JSON.parse(calls[0][1].body)),['source']);
 assert.equal(got.calendarComplete,false);
 for(const patch of [{qualification:true},{calendarComplete:true},{ordres:true}])
   await assert.rejects(observeMacro(async()=>({ok:true,json:async()=>({...body,...patch})})),/incompatible/);
});
test('prospective macro audit never renders missing coverage as a complete calendar',async()=>{
 const audit={mode:'observations_prospectives_bls',calendarComplete:false,researchOnly:true,qualification:false,publication:false,ordres:false,coverage:{source:'bls-ics',calendarComplete:false},
 status:'aucune_observation',restricted:[],snapshots:[],sessionVerified:220,sessionExcluded:0,observedDecisions:0,withoutRecentObservation:220,ambiguousDecisions:0,unknown:220};
 const run=async patch=>load(async()=>({ok:true,json:async()=>({...response,result:{...response.result,macroObservationAudit:{...audit,...patch}}})}),form,false,now);
 assert.equal((await run({})).result.macroObservationAudit.unknown,220);
 for(const patch of [{calendarComplete:true},{qualification:true},{unknown:0},{observedDecisions:220}])await assert.rejects(run(patch),/inattendue/);
});

test('monthly BLS UI sends explicit month and rejects any operational verdict',async()=>{
 const {months,observeMonthly}=require('../../frontend/src/pages/market-sessions-panel');
 assert.deepEqual(months(Date.UTC(2026,11,26)),['2026-12','2027-01']);
 const month='2027-01',payload={success:true,calendarComplete:false,qualification:false,publication:false,ordres:false,
  snapshot:{source:'bls-monthly:'+month,month,calendarComplete:false,observedAt:Date.UTC(2026,11,26),bodySha256:'a'.repeat(64),events:[],eventCount:0},comparison:{calendarComplete:false},revisionEvents:[]};
 const reply=async(path,opt)=>{assert.match(path,/macro-monthly-observation$/);assert.deepEqual(JSON.parse(opt.body),{month});return new Response(JSON.stringify(payload));};
 assert.equal((await observeMonthly(reply,month)).snapshot.month,month);
 payload.qualification=true;
 await assert.rejects(observeMonthly(reply,month),/incompatible/);
});
