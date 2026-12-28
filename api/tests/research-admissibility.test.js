'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const Universal=require('../engine/universal-walk-forward');
const V1=require('../engine/supply-demand-mtf-v1');
const SD=require('../engine/supply-demand-walk-forward');
const Bridge=require('../strategy-engine/specialist-research-bridge');
const ctx={symbol:'R_75',provider:'deriv',tf:'15m'};
test('supported generic research permits automatic review only for the indexed-source proof marker, never genuine blockers',()=>{
 const d={id:'generic',title:'EMA RSI',type:'strategy',source:'decrite',actif:false,marches:['synthetique:deriv'],
  content:'Sur 15m, utiliser EMA 9/21, RSI et retest de zone avec stop structurel et objectif 2R.',
  sourceAnalysis:{preuvesProvenance:'sections-indexees-source-v1'},structured:{conditionsNonImplementees:['Contrat exact des conditions sources non démontré (analyse indexée).']}};
 const c=Universal.decrire(d,ctx);
 assert.equal(c.eligible,true);assert.equal(c.liaison.publicationAutorisee,false);
 assert.equal(Universal.decrire({...d,activationManuelle:true},ctx),null);
 assert.equal(Universal.decrire(d,{...ctx,symbol:'frxXAUUSD'}).eligible,false);
 const rejected=Universal.decrire({...d,structured:{conditionsNonImplementees:['Condition propriétaire inconnue']}},ctx);
 assert.equal(rejected.eligible,false);assert(rejected.blocages.includes('Condition propriétaire inconnue'));
 assert.equal(Universal.decrire({...d,sourceAnalysis:{extractionMode:'sections_source_non_compilees'}},ctx),null);
});
test('pinned V1 family is determined by original content even if renamed or automatically blocked, while manual exclusions win',()=>{
 const source=fs.readFileSync(require('node:path').join(__dirname,'fixtures/supply-demand-mtf-v1.md'),'utf8');
 const d={id:'source',type:'strategy',source:'decrite',title:'Titre libre',content:source,actif:false};
 assert(V1.matches(d));
 assert(!V1.matches({...d,activationManuelle:true}));
 assert(!V1.matches({...d,marchesSource:'manual'}));
 assert(!V1.matches({...d,content:source.replace('12 bougies','24 bougies')}));
 const c=SD.candidats([d],{...ctx,tf:'5m'},[],{})[0];
 assert.equal(c.eligible,true);assert.equal(Bridge.choix(d,c,{ok:false}).liaison.qualificationExacte,false);
 assert.equal(Bridge.decrire(d).publicationAutorisee,false);
});
test('renamed, auto-review V1 reaches the actual specialist worker through authenticated replay',async()=>{
 const source=fs.readFileSync(require('node:path').join(__dirname,'fixtures/supply-demand-mtf-v1.md'),'utf8');
 const d={id:'source',type:'strategy',source:'decrite',title:'Titre libre',content:source,actif:false};
 const UT=require('../engine/supply-demand-research').UT,asOf=UT.H4*1000,routes=new Map(),reads=[];
 const fees={parSymbole:{R_75:{spread:.8,glissement:.15}}};
 require('../routes/supply-demand-research')({get:(p,m,f)=>routes.set(p,f),post:(p,m,f)=>routes.set(p,f)},{
  requireAuth(){},listStrategies:async()=>[d],clock:()=>asOf,feeConfig:()=>fees,actifs:()=>[],loadProofs:()=>null,
  Market:{getCandles:async(symbol,tf,n,provider)=>{
   reads.push(tf);const step=UT[Object.keys(SD.units).find(k=>SD.units[k]===tf)];
   return {provider,candles:Array.from({length:n},(_,i)=>({t:asOf-(n-i)*step,o:100,c:100,h:101,l:99,closed:true,provider}))};
  }}
 });
 const root='/api/backtest/walk-forward/supply-demand',res={status(s){this.s=s;return this;},json(d){this.body=d;return this;}};
 const scope={...ctx,tf:'5m'};
 await routes.get(root+'/candidates')({query:scope},res);
 assert(res.body.candidats[0].eligible);
 await routes.get(root)({body:{...scope,source:'live',strategyId:d.id,ficheSha256:res.body.candidats[0].liaison.ficheSha256}},res);
 assert.equal(res.s,200,res.body.error);assert.equal(res.body.preparation.origine,V1.ID);
 assert.equal(res.body.publicationAutorisee,false);assert.equal(d.actif,false);
 assert.deepEqual(reads.sort(),['15m','1h','4h','5m']);
});
