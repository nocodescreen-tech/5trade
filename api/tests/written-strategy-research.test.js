'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const R=require('../core/written-strategy-research');
test('EMA text lacking timeframe gets a test plan without transmitting original note',async()=>{
  let q;
  const r=await R.pistes('Trader les croisements EMA 9 et 21. Note privée Alpha Zulu.',async query=>{
    q=query;
    return [{url:'https://www.tradingview.com/pine-script-docs/concepts/bar-states/?t=private',title:'Bar states',snippet:'Bar closure'},{url:'https://www.tradingview.com/chart/GOLD/community',title:'Mastering the EMA 9 & 15 Crossover'},{url:'https://www.tradingview.com.evil.invalid/exploit',title:'Not official'}];
  });
  assert.match(q,/EMA crossover/);assert.doesNotMatch(q,/Alpha|Zulu/);
  assert.deepEqual(r.unitesExplicites,[]);assert.deepEqual(r.unitesProposees,['15m','5m','1h']);
  assert.equal(r.configTest.unite,'15m');assert.equal(r.configTest.publication,false);
  assert.equal(r.sources[0].url,'https://www.tradingview.com/pine-script-docs/concepts/bar-states/');
  assert.equal(r.sources.length,1);
  assert.match(R.textePistes(r),/Hypothèse de test/);
});
test('Keeps explicit timeframe and reports web failure rather than inventing citations',async()=>{
  const r=await R.pistes('Observer RSI sur H4 et M15',async()=>{throw Error('offline');});
  assert.deepEqual(r.unitesExplicites,['4h','15m']);assert.deepEqual(r.unitesProposees,[]);
  assert.equal(r.etatRecherche,'aucune_source_trouvee');
  assert.deepEqual(r.sources,[]);assert.equal(r.configTest,null);
  const d=await R.pistes('Trader EMA 9/21 en 5 minutes',async()=>[]);
  assert.equal(d.configTest.unite,'5m');assert.deepEqual(d.configTest.comparaison,[]);
});
test('cached EMA preview is filtered on read without rerunning jobs or changing saved drafts',()=>{
  const old='Idée 9/15 — https://www.tradingview.com/chart/GOLD/community';
  const official='https://www.tradingview.com/pine-script-docs/concepts/bar-states/';
  const researchPlan={famille:'ema-9-21',etatRecherche:'resultats_reperes',sources:[
    {titre:'Idée 9/15',url:'https://www.tradingview.com/chart/GOLD/community'},
    {titre:'Bar states',url:official},
    {titre:'Autre éditeur',url:'https://www.cmegroup.com/pine-script-docs/bar-states/'}
  ],referencesMethodologiques:[],unitesProposees:['15m','5m','1h']};
  const main={strategy:{content:'Intro\n'+old+'\nSource initiale',researchPlan},
    fiche:{notesRecherche:old,recherche:researchPlan}};
  const original={...main,enregistree:false,fiches:[main]};
  const result=R.filtrerApercu(original);
  for(const shown of [result,...result.fiches]){
    assert.deepEqual(shown.strategy.researchPlan.sources.map(s=>s.url),[official]);
    assert.doesNotMatch(shown.fiche.notesRecherche,/community|9\/15/);
    assert.match(shown.strategy.content,/Source initiale/);
  }
  assert.equal(original.strategy.researchPlan.sources.length,3);
  const saved={...original,enregistree:true};
  assert.equal(R.filtrerApercu(saved),saved);
});
