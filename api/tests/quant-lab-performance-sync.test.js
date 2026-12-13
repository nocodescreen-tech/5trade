'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path'),vm=require('node:vm');
const perf=require('../engine/performance'), quant=require('../engine/quantitative');

test('Quant Lab gives its three market-sensitive sibling panels distinct keys',()=>{
  const React={
    createElement:(type,props,...children)=>({type,props:props||{},children}),
    useState:initial=>[initial,()=>{}],
    useCallback:cb=>cb,
    useEffect:()=>{}
  };
  const panels=['StrategyResearchPanel','PaperTicketPanel','ObFiveReplayPanel'];
  const context={React,URLSearchParams,...Object.fromEntries(panels.map(name=>[name,()=>{}]))};
  vm.runInNewContext(readFileSync(path.join(__dirname,'../../frontend/src/pages/quant-lab-page.js'),'utf8'),context);
  const walk=node=>node&&typeof node==='object'?[node,...(node.children||[]).flatMap(walk)]:[];
  const rendered=walk(context.QuantLabPage({api:()=>{}})).filter(node=>panels.some(name=>node.type===context[name]));
  assert.equal(rendered.length,3);
  assert.equal(new Set(rendered.map(node=>node.props.key)).size,3);
});

test('Quant Lab reads and labels distinct simulated metrics and hides an inconsistent Monte-Carlo result', async()=>{
  const hooks=[],deps=[]; let cursor=0,effects=[];
  const React={
    createElement:(type,props,...children)=>({type,props:props||{},children}),
    useState(initial){const i=cursor++;if(!(i in hooks))hooks[i]=initial;return [hooks[i],v=>{hooks[i]=v;}];},
    useCallback(cb){return cb;},
    useEffect(fn,ds){const i=cursor++;if(!(i in deps)||ds.some((x,j)=>x!==deps[i][j])){deps[i]=ds;effects.push(fn);}}
  };
  const context={React,URLSearchParams,setTimeout:()=>0,clearTimeout:()=>{}};
  vm.runInNewContext(readFileSync(path.join(__dirname,'../../frontend/src/pages/quant-lab-page.js'),'utf8'),context);
  const trades=Array.from({length:10},(_,i)=>({at:i,closAt:20-i,r:i%2?2:-1}));
  const performance={success:true,mode:'signaux_simules',ordersExecuted:false,global:perf.metriques(trades),
    monteCarlo:quant.monteCarlo(trades,{iterations:100})};
  const paths=[];
  const api=async p=>{paths.push(p);return {ok:true,json:async()=>p==='/performance'?performance:p==='/trades/quant-metrics'?{success:true,metrics:{}}:{success:true}};};
  const render=(runEffects=false)=>{cursor=0;effects=[];const tree=context.QuantLabPage({api});if(runEffects)effects.forEach(fn=>fn());return JSON.stringify(tree);};
  render(true);await new Promise(r=>setImmediate(r));
  const text=render();
  assert.ok(paths.includes('/performance'));
  assert.match(text,/Journal de trades/);
  assert.match(text,/Signaux simulés/);
  assert.match(text,/selon l’ordre des clôtures/);
  assert.match(text,/95e centile/);
  const basis = performance.global.drawdownBasis;
  delete performance.global.drawdownBasis;delete performance.monteCarlo.drawdownBasis;
  assert.match(render(),/simulation non affichée/);
  performance.global.drawdownBasis=basis;performance.monteCarlo.drawdownBasis=basis;
  performance.monteCarlo.drawdownReel++;
  assert.match(render(),/simulation non affichée/);
});
