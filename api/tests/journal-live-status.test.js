'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {journalLiveStatus}=require('../delivery/journal-live-status');
const now=Date.parse('2026-12-12T20:40:00Z');
const config={actif:true,marches:[{}],strategies:['ema'],intervalleMs:60000};
const ancienne={statut:'VALID',direction:'BUY',frais:false,ageMs:400*3600000};
const recente={evaluationId:'42',statut:'WAITING',frais:true,ageMs:10000};
const preuves={disponible:true,statuts:[ancienne,recente]};
const recent={fin:now-43000,portee:{ciblesEvaluees:1},evaluationIds:['42']};

test('a 400 h valid BUY is history even with a recent evaluation cycle',()=>{
 const r=journalLiveStatus({config,cycle:recent,preuves,now});
 assert.deepEqual(r.statuts,[recente]);
 assert.deepEqual(r.historique,[ancienne]);
 assert.equal(r.surveillance.ciblesEvaluees,1);
});
test('configured surveillance with no real target never presents old verdicts as live',()=>{
 const raison='Aucune version de stratégie validée pour la publication';
 const r=journalLiveStatus({config,cycle:{...recent,raison,portee:{ciblesEvaluees:0}},preuves,now});
 assert.equal(r.surveillance.active,true);
 assert.equal(r.surveillance.raison,raison);
 assert.deepEqual(r.statuts,[]);
 assert.deepEqual(r.historique,[ancienne,recente]);
});
test('stopped or unverified monitoring keeps history but does not invent a live status',()=>{
 const run=(options={})=>journalLiveStatus({config,cycle:recent,preuves,now,...options});
 assert.equal(run({config:{...config,actif:false}}).statuts.length,0);
 assert.equal(run({cycle:{fin:now-4*60000,portee:{ciblesEvaluees:2}}}).statuts.length,0);
 assert.equal(run({cycle:{fin:now+5000,portee:{ciblesEvaluees:2}}}).statuts.length,0);
 assert.match(run({preuves:{disponible:false}}).surveillance.raison,/indisponibles/);
});

test('only persisted evaluations from the completed cycle are live',()=>{
 const autreMarche={evaluationId:'43',statut:'VALID',direction:'BUY',frais:true,ageMs:20000};
 const p={disponible:true,statuts:[recente,autreMarche]};
 const r=journalLiveStatus({config,cycle:recent,preuves:p,now});
 assert.deepEqual(r.statuts,[recente]);
 assert.deepEqual(r.historique,[autreMarche]);
 const sans=journalLiveStatus({config,cycle:{...recent,evaluationIds:[]},preuves:p,now});
 assert.equal(sans.statuts.length,0);
 assert.equal(sans.surveillance.mode,'sans_evaluation');
});
