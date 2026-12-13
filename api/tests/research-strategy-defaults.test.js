'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');

test('Quant Lab checks every catalog strategy, respects an uncheck and defaults new entries on',async()=>{
  const rows=[{id:'x',titre:'First'},{id:'y',titre:'Second'},{id:'z',titre:'New catalog entry'}];
  const hooks=[], deps=[];
  let cursor=0, effects=[];
  const React={
    createElement:(type,props,...children)=>({type,props:props||{},children}),
    useState(initial){const i=cursor++;if(!(i in hooks))hooks[i]=initial;
      return [hooks[i],v=>{hooks[i]=typeof v==='function'?v(hooks[i]):v;}];},
    useRef(initial){const i=cursor++;return hooks[i]??=( {current:initial} );},
    useEffect(cb,list){const i=cursor++;if(!deps[i]||list.some((v,j)=>v!==deps[i][j])){deps[i]=list;effects.push(cb);}}
  };
  const context={React};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../../frontend/src/pages/strategy-research-panel.js'),'utf8'),context);
  let tf='5m';
  const api=async()=>({ok:true,json:async()=>({strategies:rows,unites:['5m','15m']})});
  const render=()=>{cursor=0;effects=[];const tree=context.StrategyResearchPanel({api,symbol:'fixture',provider:'fixture',tf});effects.forEach(cb=>cb());return tree;};
  const flat=t=>t&&typeof t==='object'&&!Array.isArray(t)?[t,...(t.children||[]).flatMap(flat)]:[];
  const boxes=t=>flat(t).filter(n=>n.type==='input'&&n.props.type==='checkbox');
  render();await new Promise(resolve=>setImmediate(resolve));
  let view=render();
  assert.deepEqual(boxes(view).map(x=>x.props.checked),[true,true,true]);
  boxes(view)[1].props.onChange({target:{checked:false}});
  tf='15m';
  rows.push({id:'fourth',titre:'Another new entry'});
  view=render();
  assert.deepEqual(boxes(view).map(x=>x.props.checked),[true,false,true,true]);
  flat(view).find(x=>x.type==='button'&&x.children[0]==='Tout sélectionner').props.onClick();
  assert.deepEqual(boxes(render()).map(x=>x.props.checked),[true,true,true,true]);
});
