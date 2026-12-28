'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const V=require('../engine/supply-demand-mtf-v1');
const S=require('../engine/supply-demand-research');
const W=require('../engine/supply-demand-walk-forward');
const B=require('../strategy-engine/specialist-research-bridge');
const Worker=require('../engine/walk-forward-worker');
const source=fs.readFileSync(require('node:path').join(__dirname,'fixtures/supply-demand-mtf-v1.md'),'utf8');
const doc={id:'sd-test',title:'Supply & Demand MTF V1.0',content:'Résumé IA\n--- description d\'origine ---\n'+source.replace(/^\s*#{1,6}\s+/gm,'').replace(/\s+/g,' ').trim(),actif:true};
const bar=(t,o,h,l,c)=>({t,o,h,l,c,closed:true});
const fees={parSymbole:{R_10:{spread:.01,commissionPct:0,glissement:.01}}};
test('original exact, source modifiée jamais substituée, recherche limitée aux 5 symboles',()=>{
 assert(V.matches(doc));assert(V.matches({...doc,content:source}));
 assert(!V.matches({...doc,content:doc.content.replace('12 bougies','24 bougies')}));
 assert(!V.matches({...doc,content:'Supply & Demand MTF V1.0'}));
 assert(!V.matches({...doc,actif:false}));
 for(const symbol of ['R_10','R_25','R_50','R_75','R_100'])assert(W.candidats([doc],{symbol,provider:'deriv',tf:'5m'},[],fees)[0].eligible);
 for(const [symbol,provider,tf] of [['frxXAUUSD','deriv','5m'],['R_150','deriv','5m'],['R_10','binance','5m'],['R_10','deriv','15m']])
  assert(!W.candidats([doc],{symbol,provider,tf},[],fees)[0].eligible);
 assert.equal(B.decrire(doc).qualificationExacte,false);
 assert.equal(B.decrire(doc).publicationAutorisee,false);
 assert.deepEqual(W.preparer(undefined,doc).reglages.sorties,[30,70,0]);
 assert.throws(()=>W.preparer({sorties:[0,100,0]},doc));
 assert.throws(()=>W.preparer(undefined,{...doc,content:'autre'}));
});
test('BOS clôturé, pivots confirmés causalement, ATR Wilder',()=>{
 const b=[bar(0,10,11,9,10),bar(1,10,12,9,11),bar(2,11,15,10,13),bar(3,13,14,11,12),bar(4,12,13,10,12),bar(5,12,16,11,14),bar(6,14,17,13,16)];
 const out=V.bosSeries(b);
 assert.equal(out[3].bias,null);assert.equal(out[5].bias,null);assert.equal(out[6].event,'BUY');
 for(let i=1;i<=b.length;i++)assert.deepEqual(V.bosSeries(b.slice(0,i)),out.slice(0,i));
 const steady=Array.from({length:20},(_,i)=>bar(i,100,101,99,100));
 assert.equal(V.atrSeries(steady)[13],null);assert.equal(V.atrSeries(steady)[14],2);assert.equal(V.atrSeries(steady)[19],2);
});
test('base H4, départ en trois clôtures et absence de connaissance future',()=>{
 const step=S.UT.H4;
 const b=Array.from({length:20},(_,i)=>bar(i*step,100,101,99,100));
 b[18]=bar(18*step,101,101,99,99.5);
 b[19]=bar(19*step,99.5,100,99,99.8);
 b.push(bar(20*step,99.8,101,99.5,100.5),bar(21*step,100.5,102.5,100,102),bar(22*step,102,105,101.5,105));
 const z=V.zonesH4(b).find(x=>x.departure===20*step&&x.direction==='BUY');
 assert(z);assert.equal(z.detectee,23*step);assert.equal(z.type,'DBR');
 assert(!V.zonesH4(b.slice(0,22)).some(x=>x.id===z.id));
 const bearish=b.map(x=>bar(x.t,200-x.o,200-x.l,200-x.h,200-x.c));
 assert(V.zonesH4(bearish).some(x=>x.departure===20*step&&x.direction==='SELL'&&x.type==='RBD'));
});
test('rejet M15 symétrique ; mèche seule et mauvaises clôtures refusées',()=>{
 assert(V.rejection(bar(0,101,104,98,103),{lo:98,hi:100,direction:'BUY'}));
 assert(!V.rejection(bar(0,101,108,98,102),{lo:98,hi:100,direction:'BUY'}));
 assert(!V.rejection(bar(0,101,104,100.5,103),{lo:98,hi:100,direction:'BUY'}));
 assert(V.rejection(bar(0,99,102,96,97),{lo:100,hi:102,direction:'SELL'}));
});
test('TP recalculés sur ouverture réelle, stop fixe, obstacle et coûts refusés',()=>{
 const c={direction:'BUY',stop:98,opposing:[]};
 assert.deepEqual(V.entryPlan(c,100,'R_10',fees).plan,{entree:100,stop:98,tp1:102,tp2:104,tp3:null,risquePrix:2,rrPrincipal:2});
 assert.equal(V.entryPlan(c,101,'R_10',fees).plan.tp2,107);
 assert.equal(V.entryPlan({...c,opposing:[{lo:103,hi:105}]},100,'R_10',fees).reason,'below2R');
 assert.equal(V.entryPlan({...c,opposing:[{lo:99,hi:101}]},100,'R_10',fees).reason,'below2R');
 assert.equal(V.entryPlan(c,98,'R_10',fees).reason,'invalidRisk');
 assert.equal(V.entryPlan(c,98.1,'R_10',fees).reason,'costAbove15Percent');
 assert.equal(V.entryPlan(c,100,'R_25',fees).reason,'costAbove15Percent');
 assert.equal(V.entryPlan({direction:'SELL',stop:102,opposing:[]},100,'R_10',fees).plan.tp2,96);
});
test('rejeu M5 : TP1 30%, TP2 70%, coût, une entrée par zone',()=>{
 const t=300000,win=Array.from({length:6},(_,i)=>bar(i*t,100,105,99,104));
 const candidate={direction:'BUY',zone:{id:'unique',detectee:0},stop:98,opposing:[]};
 const r=W.rejouer(win,{},W.preparer(undefined,doc).reglages,{symbol:'R_10',fees,entryPlan:V.entryPlan,inspect:({asOf})=>({statut:'evalue',candidat:{...candidate,entreeAt:asOf}})});
 assert.equal(r.diagnostic.entries,1);assert.equal(r.trades.length,1);assert.equal(r.trades[0].resultat,'tp2');
 assert(Math.abs(r.trades[0].rNet-1.685)<1e-8);
 assert(r.diagnostic.duplicates>0);
});
test('worker refuse une fiche modifiée même si le titre correspond',async()=>{
 await assert.rejects(Worker.calculate({kind:'supply-demand',doc:{...doc,content:'corrompu'},symbol:'R_10',reglages:W.preparer(undefined,doc).reglages}),/Contrat source V1.0 invalide/);
});
test('chaîne H4 zone → H1 BOS → M15 rejet → M5 BOS, causalité et expiration',()=>{
 const {H4,H1,M15,M5}=S.UT,t=23*H4,r=t+M15,trigger=r+M5;
 const a4=Array.from({length:24},(_,i)=>bar(i*H4,100,101,99,100));
 a4[18]=bar(18*H4,101,101,99,99.5);
 a4[19]=bar(19*H4,99.5,100,99,99.8);
 a4[20]=bar(20*H4,99.8,101,99.5,100.5);
 a4[21]=bar(21*H4,100.5,102.5,100,102);
 a4[22]=bar(22*H4,102,105,101.5,105);
 a4[23]=bar(23*H4,105,107,98,105);
 const a1=Array.from({length:96},(_,i)=>bar(i*H1,104,105,103,104));
 a1[87]=bar(87*H1,104,106,103,105);
 a1[90]=bar(90*H1,104,108,103,107);
 const a15=Array.from({length:384},(_,i)=>bar(i*M15,104,105,103,104));
 a15[t/M15]=bar(t,101,104,98,103);
 const a5=Array.from({length:1152},(_,i)=>bar(i*M5,103,104,102,103));
 a5[r/M5-3]=bar(r-3*M5,103,105,98,103);
 a5[r/M5]=bar(r,103,107,102,106);
 const input={H4:a4,H1:a1,M15:a15,M5:a5};
 const replay=V.prepareReplayInspector(input,{asOf:24*H4});
 const c=replay.inspect({asOf:trigger}).candidat;
 assert(c,JSON.stringify(replay.inspect({asOf:trigger})));assert.equal(c.direction,'BUY');assert.equal(c.rejetAt,r);assert.equal(c.entreeAt,trigger);
 assert(!replay.inspect({asOf:r}).candidat);
 assert(!replay.inspect({asOf:trigger+M5}).candidat);
 assert(!replay.inspect({asOf:r+13*M5}).candidat);
 const prefix=V.prepareReplayInspector(input,{asOf:trigger}).inspect({asOf:trigger});
 assert.deepEqual(prefix,replay.inspect({asOf:trigger}));
 const flip=Object.fromEntries(Object.entries(input).map(([k,bars])=>[k,bars.map(b=>bar(b.t,200-b.o,200-b.l,200-b.h,200-b.c))]));
 assert.equal(V.prepareReplayInspector(flip,{asOf:trigger}).inspect({asOf:trigger}).candidat?.direction,'SELL');
 const noTouch=structuredClone(input);noTouch.M15[t/M15]=bar(t,104,105,103,104);
 assert(!V.prepareReplayInspector(noTouch,{asOf:trigger}).inspect({asOf:trigger}).candidat);
 const noBOS=structuredClone(input);noBOS.M5[r/M5]=bar(r,103,107,102,104);
 assert(!V.prepareReplayInspector(noBOS,{asOf:trigger}).inspect({asOf:trigger}).candidat);
 const gap=structuredClone(input);gap.H1.splice(10,1);
 assert.throws(()=>V.prepareReplayInspector(gap,{asOf:trigger}),/non continu/);
});
test('endpoint authentifié : R10 admissible à la recherche, quatre séries, preuve V1 et or refusé',async()=>{
 const routes=new Map(),reads=[],asOf=S.UT.H4*1000,auth=()=>{};
 require('../routes/supply-demand-research')({get:(p,m,f)=>{assert.equal(m,auth);routes.set(p,f);},post:(p,m,f)=>{assert.equal(m,auth);routes.set(p,f);}},
  {requireAuth:auth,listStrategies:async()=>[doc],clock:()=>asOf,fees,feeConfig:()=>fees,actifs:()=>[],
   Market:{getCandles:async(symbol,tf,n,provider)=>{
      reads.push([symbol,tf,provider]);const step=S.UT[Object.keys(W.units).find(k=>W.units[k]===tf)];
      return {provider,candles:Array.from({length:n},(_,i)=>({...bar(asOf-(n-i)*step,100,101,99,100),provider}))};
   }},loadProofs:()=>null});
 const res={status(s){this.s=s;return this;},json(d){this.body=d;return this;}};
 const root='/api/backtest/walk-forward/supply-demand',scope={symbol:'R_10',provider:'deriv',tf:'5m'};
 await routes.get(root+'/candidates')({query:scope},res);
 assert(res.body.candidats[0].eligible);assert.equal(res.body.candidats[0].preparation.id,V.ID);
 const body={...scope,source:'live',strategyId:doc.id,ficheSha256:res.body.candidats[0].liaison.ficheSha256};
 await routes.get(root)({body:{...body,symbol:'frxXAUUSD'}},res);assert.equal(res.s,422);assert.equal(reads.length,0);
 await routes.get(root)({body},res);assert.equal(res.s,200,res.body.error);
 assert.deepEqual(reads.map(x=>x[1]).sort(),['15m','1h','4h','5m']);
 assert.equal(res.body.preparation.origine,V.ID);assert.equal(res.body.data.count,800);
 assert.equal(res.body.evidence.ficheHash,body.ficheSha256);
 assert.equal(res.body.publicationAutorisee,false);assert.equal(res.body.qualificationRecherche.statut,'non_etablie');
 assert.equal(res.body.outOfSample.n,0);
});
