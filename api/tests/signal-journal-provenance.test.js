'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'5trade-signal-journal-'));
const file = path.join(dir,'journal.json');
process.env.JOURNAL_SIGNAUX_FICHIER = file;
process.env.FRAIS_FICHIER = path.join(dir,'frais.json');
const J = require('../engine/journal-signaux');
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
test.beforeEach(()=>J.sauver({version:1,signaux:[]}));

const step = 60_000, t = Date.UTC(2026,10,27,12);
const flux = (provider,time=t) => ({symbol:'TEST',timeframe:'1m',provider,at:time});
const str = (id='one',objectifs=[110,120]) => ({id:'strat:'+id,nom:id,source:'strategie',sens:'long',entree:100,stop:95,objectifs,conditions:[]});
const add = (items,meta) => J.enregistrer(items,meta,{ignorerRisque:true});
const bar = (i,{h=104,l=100,c=102,o=101,closed=true}={})=>({t:t+i*step,o,h,l,c,closed});

test('identical plan on another provider is distinct; correlated setups preserve identities',()=>{
  assert.equal(add([str()],flux('deriv')).ajoutes,1);
  assert.equal(add([str()],flux('twelvedata')).ajoutes,1);
  assert.equal(add([str('two')],flux('deriv')).fusionnes,1);
  assert.equal(add([str('two')],flux('deriv')).fusionnes,0);
  assert.equal(add([str('twodp',[111,122])],flux('deriv')).ajoutes,1);
  assert.equal(add([str()],flux('deriv',t+step)).ajoutes,0);
  const [first,other,different] = J.charger().signaux;
  assert.notEqual(first.cle,other.cle);
  assert.equal(first.modeObservation,'simulation_ohlc');
  assert.equal(first.ordresExecutes,false);
  assert.equal(first.detections.length,2);
  assert.equal(other.detections.length,1);
  assert.deepEqual(different.objectifs,[111,122]);
  assert.equal(J.lister({provider:'deriv'}).length,2);
});
test('legacy keys remain present and deduplicate only on matching provider',()=>{
  const legacy={cle:'old-key',identite:'TEST|1m|strat:one|long',symbol:'TEST',provider:'deriv',timeframe:'1m',at:t,
    ...str(),resultat:'ouvert',r:null};
  J.sauver({version:1,signaux:[legacy]});
  assert.equal(add([str()],flux('deriv',t+step)).ajoutes,0);
  assert.equal(add([str()],flux('twelvedata')).ajoutes,1);
  assert.equal(J.charger().signaux[0].cle,'old-key');
});
test('missing levels, invalid geometry, timestamps and mismatched providers cannot enter journal',()=>{
  const invalids=[{...str(),objectifs:[110,null]},{...str(),stop:101},
    {...str(),objectifs:[105,101]},{...str(),sens:'inconnu'},{...str(),provider:'twelvedata'}];
  assert.equal(add(invalids,flux('deriv')).ajoutes,0);
  assert.equal(add([str()],flux('deriv',null)).ajoutes,0);
});
test('polling persists interim TP1, consumes a candle once and preserves TP1 protection',async()=>{
  add([str()],flux('deriv'));
  const publications = [];
  const options={maintenant:t+5*step,notifier:s=>publications.push(s.resultat)};
  const bonne = bars => async()=>({provider:'deriv',source:'rest',candles:bars});
  const first = [bar(1,{h:111,l:99})];
  const a = await J.mettreAJour(bonne(first),options);
  assert.equal(a.maj,0);
  assert.equal(a.observations,1);
  assert.equal(J.charger().signaux[0].tp1At,t+step);
  const b = await J.mettreAJour(bonne(first),options);
  assert.equal(b.observations,0);
  assert.equal(J.charger().signaux[0].bougiesSuivies,1);
  // Retour au seuil d'entrée après le TP1, sans toucher TP2.
  await J.mettreAJour(bonne([...first,bar(2,{h:116,l:98})]),options);
  const final = J.charger().signaux[0];
  assert.equal(final.resultat,'be');
  assert.equal(final.bougiesSuivies,2);
  assert.deepEqual(publications,['be']);
});
test('unique TP closes on touch; current candle and unobserved gaps cannot close a signal',async()=>{
  add([str('single',[110])],flux('deriv'));
  const close = bar(1,{h:111});
  const fournisseur = async()=>({provider:'deriv',source:'rest',candles:[close]});
  await J.mettreAJour(fournisseur,{maintenant:t+step+1});
  assert.equal(J.charger().signaux[0].resultat,'ouvert');
  await J.mettreAJour(async()=>({provider:'deriv',candles:[bar(2,{h:111})]}),{maintenant:t+4*step});
  assert.equal(J.charger().signaux[0].resultat,'ouvert');
  await J.mettreAJour(fournisseur,{maintenant:t+4*step,notifier:()=>{}});
  assert.equal(J.charger().signaux[0].resultat,'tp1');
});
test('stale or alternate feeds cannot close a signal; missing expiry earns no R',async()=>{
  add([str()],flux('deriv'));
  for(const r of [{provider:'twelvedata',source:'rest'},{provider:'deriv',source:'cache',offline:true}]){
    const a = await J.mettreAJour(async()=>({...r,candles:[bar(1,{h:124,l:97})]}),{maintenant:t+3*step});
    assert.equal(a.indisponibles,1);
    assert.equal(J.charger().signaux[0].resultat,'ouvert');
  }
  assert.equal(J.perimer(t+62*step),1);
  const obs = J.charger().signaux[0];
  assert.equal(obs.resultat,'expire_sans_donnees');
  assert.equal(obs.r,null);
  assert.equal(J.estMesurable(obs),false);
});
test('deduplicated concurrent refresh preserves a newly written signal',async()=>{
  add([str()],flux('deriv'));
  let resoudre;
  const attendre = new Promise(r=>{resoudre=r;});
  const options={maintenant:t+5*step,notifier:()=>{}};
  const a = J.mettreAJour(()=>attendre,options);
  assert.equal(J.mettreAJour(()=>{throw Error('second polling ran');},options),a);
  add([str('other')],flux('twelvedata'));
  resoudre({provider:'deriv',candles:[bar(1,{l:93})]});
  await a;
  assert.deepEqual(J.charger().signaux.map(s=>s.resultat),['sl','ouvert']);
});
test('null, unresolved and excluded rows never become zero-R samples; provider breakdown stays separate',()=>{
  const row={...str(),symbol:'TEST',timeframe:'1m',source:'strategie'};
  J.sauver({signaux:[
    {...row,provider:'deriv',resultat:'tp1',r:null},
    {...row,provider:'deriv',resultat:'ouvert',r:9},
    {...row,provider:'deriv',resultat:'tp2',r:7,excluHeritage:true},
    {...row,provider:'deriv',resultat:'tp1',r:2},
    {...row,provider:'twelvedata',resultat:'be',r:0},
  ]});
  const st = J.stats();
  assert.equal(st.observationsMesurables,2);
  assert.equal(st.resolusSansR,1);
  assert.equal(st.rMoyen,1);
  assert.equal(st.ordresExecutes,false);
  assert.deepEqual(st.combinaisons.map(c=>c.provider),['deriv','twelvedata']);
});
test('a corrupted journal is not silently replaced by a new empty file',()=>{
  fs.writeFileSync(file,'malformé');
  assert.throws(()=>add([str()],flux('deriv')));
  assert.equal(fs.readFileSync(file,'utf8'),'malformé');
});
test('PostgreSQL mirror bootstrap combines legacy and durable rows without silently accepting disputed results',async()=>{
  const {creerMiroir} = require('../engine/journal-signal-storage');
  const ecrits = [];
  const remote = {majLe:40,signaux:[{cle:'persisted',at:t,resultat:'sl',r:-1},{cle:'other',at:t+step,resultat:'ouvert'}]};
  const local = {majLe:20,signaux:[{cle:'persisted',at:t,resultat:'tp1',r:2},{cle:'legacy',at:t+2*step,resultat:'ouvert'}]};
  const miroir = creerMiroir({repo:{lire:async()=>remote,ecrire:async data=>ecrits.push(data)}});
  const merged = await miroir.hydrater(local,800);
  assert.deepEqual(merged.signaux.map(x=>x.cle),['persisted','other','legacy']);
  assert.equal(merged.majLe,40);
  assert.equal(merged.signaux[0].conflitHistorique,true);
  assert.equal(merged.signaux[0].issueAlternative.resultat,'tp1');
  assert.equal(J.estMesurable(merged.signaux[0]),false);
  assert.equal(ecrits.length,1);
  assert.equal(miroir.etat().synchronise,true);
});
test('PostgreSQL write failure is observable and all pending observations are retried',async()=>{
  const {creerMiroir} = require('../engine/journal-signal-storage');
  const ecrits = [];
  let invalid = true;
  const miroir = creerMiroir({repo:{ecrire:async data=>{
    if(invalid) throw Error('Fake PG offline');
    ecrits.push(data);
  }}});
  assert.equal(await miroir.planifier({signaux:[{cle:'a'}]}),false);
  assert.equal(miroir.etat().attente,true);
  assert.equal(miroir.etat().synchronise,false);
  invalid = false;
  assert.equal(await miroir.planifier({signaux:[{cle:'b'}]}),true);
  assert.deepEqual(ecrits[0].signaux.map(x=>x.cle),['a','b']);
  assert.equal(miroir.etat().attente,false);
  assert.equal(miroir.etat().synchronise,true);
});
test('conversation prints observation and never an instruction to manage an actual position',()=>{
  const {composerIssue} = require('../chat-crud/flux');
  for (const issue of ['tp1','tp2','be','sl','expire','expire_sans_donnees']){
    const ev = composerIssue({...str(),symbol:'TEST',timeframe:'1m',resultat:issue,r:issue==='expire_sans_donnees'?null:1});
    assert.equal(ev.meta.ordresExecutes,false);
    assert.match(ev.texte,/Suivi simulé/);
    assert.doesNotMatch(ev.texte,/ferme|place le stop|laisse courir|position close/i);
  }
});

test('simultaneous touches remain ambiguous and carry no measurable R',async()=>{
  add([str()],flux('deriv'));
  await J.mettreAJour(async()=>({provider:'deriv',source:'rest',candles:[bar(1,{h:111,l:94})]}),{maintenant:t+3*step,notifier:()=>{}});
  const row=J.charger().signaux[0];
  assert.equal(row.resultat,'ambigu');assert.equal(row.r,null);
  assert.equal(J.estMesurable(row),false);
});

test('the accepted publication reaches Journal with the same levels even when the raw detector has three or no targets',()=>{
  const Policy=require('../engine/signal-policy');
  for(const objectifs of [[],[110,120,130]]){
    J.sauver({version:1,signaux:[]});
    const winner={...str(),objectifs,levels:{entry:100,stop:95,target1:110,target2:120,target3:130},executable:true};
    const profile={id:'one',version:'2.0.0',versionEtat:'validee'};
    const publication=Policy.publication({decision:{decision:'ACHAT',risque:{ok:true},signal:winner,signauxRetenus:[winner]},
      profile,symbol:'EURUSD',provider:'deriv',tf:'1m',at:t+step,context:{ok:true},confluence:{aligne:true,direction:'BUY'}});
    assert.equal(publication.ok,true);
    const normalized=Policy.planJournal(publication);
    assert.equal(add([normalized],{...flux('deriv'),symbol:'EURUSD'}).ajoutes,1);
    const [row]=J.charger().signaux;
    assert.deepEqual([row.entree,row.stop,row.objectifs],[100,95,[110,120]]);
    assert.equal(publication.levels.target3,130);
    assert.equal(row.ordresExecutes,false);
  }
  assert.equal(Policy.planJournal({ok:false}),null);
});

test('demonstration: approved decision, durable claim, channel acknowledgement and journal share the same publication',async()=>{
 const Policy=require('../engine/signal-policy'),Publications=require('../delivery/signal-publications');
 const winner={...str(),executable:true,levels:{entry:100,stop:95,target1:110,target2:120}};
 const p=Policy.publication({decision:{decision:'ACHAT',risque:{ok:true},signal:winner,signauxRetenus:[winner]},profile:{id:'one',version:'2.0.0',versionEtat:'validee'},symbol:'EURUSD',provider:'deriv',tf:'1m',at:t+step,context:{ok:true},confluence:{aligne:true,direction:'BUY'}});
 assert.equal(p.ok,true);assert.equal(p.ordersEnabled,false);
 const rows=new Map();
 const sql=async(parts,...args)=>{
  const q=parts.join('?');
  if(q.includes('insert into signal_publications')){
   const [key,evaluation_id,signal]=args;
   if(rows.has(key))return [];
   rows.set(key,{publication_key:key,evaluation_id,signal,state:'sending'});return [{}];
  }
  if(q.includes('update signal_publications')){
   const [state,channels,key]=args,row=rows.get(key);
   if(!row||row.state!=='sending')return [];
   Object.assign(row,{state,channels});return [{publication_key:key,state}];
  }
  if(q.includes('from signal_publications'))return [...rows.values()];
  return [];
 };sql.json=x=>x;
 const repo=Publications.repository(sql);
 assert.equal(await repo.claim(p.dedupKey,'42',{symbol:'EURUSD',provider:'deriv',levels:p.levels}),true);
 assert.equal(await repo.claim(p.dedupKey,'42',{symbol:'EURUSD',provider:'deriv'}),false);
 assert.equal(await repo.finish(p.dedupKey,{email:true,telegram:true}),'sent');
 const plan={...Policy.planJournal(p),strategieVersion:'2.0.0',publicationKey:p.dedupKey,evaluationId:'42'};
 const meta={...flux('deriv'),symbol:'EURUSD'};
 assert.equal(add([plan],meta).ajoutes,1);
 assert.equal(add([plan],meta).ajoutes,0);
 const record=J.charger().signaux[0],receipt=(await repo.recent())[0];
 assert.deepEqual(record.publications,[{key:receipt.publication_key,evaluationId:receipt.evaluation_id}]);
 assert.deepEqual([record.entree,record.stop,...record.objectifs],[receipt.signal.levels.entry,receipt.signal.levels.stop,receipt.signal.levels.target1,receipt.signal.levels.target2]);
 assert.equal(record.ordresExecutes,false);
 assert.deepEqual(receipt.channels,{email:true,push:false,telegram:true});
 // Same setup from a correlated strategy keeps both trace references.
 add([{...plan,id:'strat:two',publicationKey:'other-key',evaluationId:'43'}],meta);
 assert.equal(J.charger().signaux[0].publications.length,2);
});
