'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const O=require('../engine/ob-five-stars'),R=require('../engine/ob-five-research');
const S=R.UT.H1;
const bar=(t,o,h,l,c)=>({t,o,h,l,c,closed:true});
function fixture(){
 const p=[101,102,103,104,103,101,99,100,104,108,110,108,105,102,104,107,110,113,111,108,105,109,114];
 const a=p.map((v,i)=>bar(i*S,v-.3,v+.4,v-.6,v));
 for(const x of [[103,105,96,104.7],[105,106,103,104],[105.5,125,105,124],[123,124,121,122]])a.push(bar(a.length*S,...x));
 return a;
}
test('H1 trace shows strict departure proof without changing qualification or taking a future bar',()=>{
 const input=fixture(),at=26*S;
 const plain=O.analyser(input,{step:S,at});
 const traced=O.analyser(input,{step:S,at,traceFrom:0});
 assert.deepEqual(traced.candidats,plain.candidats);
 const x=traced.trace.exemples[0];
 assert.equal(x.at,at);
 assert.equal(x.zone.high,106);
 assert.equal(x.meilleurExtreme,105);
 assert.equal(x.bordRequis,106);
 assert.equal(x.structure.type,'BOS');
 assert.equal(O.analyser(input,{step:S,at,traceFrom:at+1}).trace.nbSortiesRefusees,0);
 assert.deepEqual(O.analyser(input.slice(0,-1),{step:S,at,traceFrom:0}),traced);
});
test('replay reconciles counts, keeps bounded charts and does not change simulated outcomes',async()=>{
 const H1=fixture();
 const M5=Array.from({length:120},(_,i)=>bar(18*S+i*R.UT.M5,110,111,109,110));
 M5[48].closed=false;
 const series={H1,M5,H4:[],M15:[]}, opts={coutPrix:0,bufferStop:.01};
 const result=await R.comparerAsync(series,opts), d=result.diagnostic;
 assert.equal(d.bougiesEvaluees,119);
 assert.equal(d.bougiesIgnorees,1);
 assert.equal(d.admissiblesAvantSimulation+d.etapes.reduce((n,e)=>n+e.nombre,0),119);
 assert.equal(d.auditH1.nbSortiesRefusees,1);
 assert.equal(d.auditH1.exemples[0].bougies.at(-1).c,124);
 assert.equal(result.publishable,false);
 assert.equal(result.ordersExecuted,false);
 assert.ok(result.resultats.every(x=>x.cas===0&&x.esperanceR===null));
 for(const x of [...d.auditH1.exemples,...d.etapes.flatMap(e=>e.exemples)]){
  assert.ok(x.bougies.length<=20);
  assert.ok(x.bougies.every(b=>b.t+R.UT[x.tf]<=x.at));
 }
});

test('the OB contact diagnostic separates direction, freshness and rating without changing eligibility',()=>{
 const b={l:100,h:103};
 const x={zone:{low:101,high:102},direction:'haussier',etat:'fresh',etoiles:5};
 const q=z=>R.qualificationContact(z,b,1);
 assert.equal(q([{...x,zone:{low:104,high:105}}]).motif,'pas_de_contact');
 assert.equal(q([{...x,direction:'baissier'}]).motif,'sens_oppose');
 assert.equal(q([{...x,etat:'tested'}]).motif,'pas_de_zone_fraiche');
 assert.equal(q([{...x,etoiles:4}]).motif,'note_inferieure_a_cinq');
 assert.equal(q([{...x,etoiles:4},x]).zone,x);
 assert.equal(q([x]).motif,null);
});
