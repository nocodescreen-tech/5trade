// Tests de rendu superficiel (sans navigateur, effets ni API).
// Exécuter: node frontend/tests/workspace-navigation.test.js
const vm=require('node:vm');const fs=require('node:fs');const assert=require('node:assert/strict');const path=require('node:path');const root=path.join(__dirname,'..')+path.sep;
let cursor=0,states=[],active;
const react={createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity).filter(x=>x!==null&&x!==undefined&&x!==false)}),useState:init=>{const i=cursor++;if(!(i in states))states[i]=typeof init==='function'?init():init;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v;}];},useEffect:()=>{},useCallback:f=>f,useMemo:f=>f(),useRef:v=>({current:v}),Fragment:'fragment',Component:class{}};
const mock={React:react,console,URLSearchParams,Intl,Date,setTimeout,clearTimeout,fetch:()=>{throw Error('Network access not allowed in render test')},window:null,localStorage:{getItem:()=>null,setItem:()=>{}},document:{documentElement:{getAttribute:()=>null},getElementById:()=>null},location:{pathname:'/terminal',search:'',hash:'',port:''},navigator:{},ReactDOM:{createRoot:()=>({render:()=>{}})}};
mock.window=mock;mock.globalThis=mock;
const ctx=vm.createContext(mock);const load=p=>vm.runInContext(fs.readFileSync(root+p,'utf8'),ctx,{filename:p});
for(const p of ['src/pages/quant-lab-page.js','src/pages/market-radar-page.js','src/pages/signals-center-page.js','src/pages/macro-center-page.js','src/pages/patterns-page.js','src/pages/risk-center-page.js'])load(p);
const list=(node,pred,acc=[])=>{if(node&&typeof node==='object'){if(pred(node))acc.push(node);for(const child of node.children||[])list(child,pred,acc);}return acc;};
const string=node=>typeof node==='string'?node:node?.children?.map(string).join(' ')||'';
const render=()=>{cursor=0;return active({api:()=>{throw Error('Unexpected API request')}});};
const tests=[['QuantLabPage','Sections Quant Lab',['Qualification','Multi-instruments','Modèles intégrés','Performances','Simulations et outils']],['MarketRadarPage','Sections du Radar',['Opportunités','Stratégies surveillées','Méthodes de recherche']],['SignalsCenterPage','Sections des signaux',['Surveillance','Diagnostic','Signaux & livraison','Observations']]];
for(const [name,label,tabs] of tests){
 active=mock[name];states=[];let body=render();
 for(const title of tabs){
   const nav=list(body,x=>x.type==='nav'&&x.props['aria-label']===label)[0];assert.ok(nav,name+' nav');
   const button=list(nav,x=>x.type==='button'&&string(x).trim()===title)[0];assert.ok(button,title);
   button.props.onClick();body=render();
   const after=list(body,x=>x.type==='nav'&&x.props['aria-label']===label)[0];
   const selected=list(after,x=>x.type==='button'&&x.props['aria-pressed']===true);
   assert.equal(selected.length,1);assert.equal(string(selected[0]).trim(),title);
 }
 console.log(name+': '+tabs.length+' navigation states verified');
}
for(const name of ['MacroCenterPage','PatternsPage','RiskCenterPage']){active=mock[name];states=[];assert.ok(render());console.log(name+': initial render verified');}
active=mock.PatternsPage;states=[];render();states[0]=[{id:'fixture',name:'Motif de recette',category:'graphique',direction:'BUY',native:true,enabled:true,supportsDetection:true,description:'Exemple local'}];
const cards=list(render(),x=>x.props?.className==='workspace-pattern-card');assert.equal(cards.length,1);assert.ok(string(cards[0]).includes('Motif de recette'));console.log('Pattern catalog card fixture verified');
mock.window.addEventListener=()=>{};mock.window.removeEventListener=()=>{};mock.document.addEventListener=()=>{};mock.document.removeEventListener=()=>{};
try {load('build/app.js'); console.log('compiled app module initialized');}catch(e){console.error(e.stack.slice(0,1500));process.exit(1);}
active=ctx.LiveMarket||vm.runInContext('LiveMarket',ctx);states=[];try{let body=render();console.log('terminal shallow render ok');const nav=list(body,x=>typeof x.type==='function'&&x.type.name==='WorkspaceTabs')[0];assert.ok(nav);for(const [id,title] of nav.props.items){list(body,x=>x.type==='div'&&x.props.className==='workspace-pane').forEach(x=>assert.equal(typeof x.props.hidden,'boolean'));nav.props.onChange(id);body=render();assert.equal(list(body,x=>typeof x.type==='function'&&x.type.name==='WorkspaceTabs')[0].props.value,id);console.log('Terminal '+title+' state verified');}}catch(e){console.log(e.stack.slice(0,1800));process.exit(1);}
active=props=>vm.runInContext('Dashboard',ctx)({...props,user:{username:'Fixture'},themeMode:'dark'});states=[];mock.history={replaceState:(_,__,path)=>{const [p,h]=path.split('#');mock.location.pathname=p;mock.location.hash=h?'#'+h:'';}};
try{let body=render();const nav=list(body,x=>typeof x.type==='function'&&x.type.name==='WorkstationNav')[0];assert.ok(nav);
for(const [id,parent] of [['news','macro'],['cot','macro'],['history','analyze'],['termes','patterns'],['add','strategies'],['outils','systeme']]){
  nav.props.onNavigate(id);body=render();
  assert.equal(list(body,x=>typeof x.type==='function'&&x.type.name==='WorkstationNav')[0].props.current,parent);
  assert.equal(list(body,x=>typeof x.type==='function'&&x.type.name==='WorkspaceTabs')[0].props.value,id);
  states=[];body=render();assert.equal(list(body,x=>typeof x.type==='function'&&x.type.name==='WorkstationNav')[0].props.current,parent);
  console.log('Dashboard grouped route '+id+' verified');
}}catch(e){console.log(e.stack.slice(0,1800));process.exit(1);}
active=vm.runInContext('Alertes',ctx);states=[];render();states[1]={marches:[],strategies:[],derniers:[],actif:false};let alertBody=render();
const alertNav=()=>list(alertBody,x=>typeof x.type==='function'&&x.type.name==='WorkspaceTabs')[0];
assert.ok(alertNav());for(const [id,title] of alertNav().props.items){alertNav().props.onChange(id);alertBody=render();assert.equal(alertNav().props.value,id);console.log('Alertes '+title+' state verified');}
active=props=>vm.runInContext('Journal',ctx)({...props,strategies:[]});states=[];render();states[4]=false;const journalBody=render();
assert.ok(list(journalBody,x=>x.type==='details'&&x.props.className==='panel workspace-journal-create').length===1);console.log('Journal collapsible entry fixture verified');
for(const name of ['AddKnowledge','Pilote','Systeme']){active=vm.runInContext(name,ctx);states=[];assert.ok(render());console.log(name+': initial render verified');}
const fixtureHistory=[
 {id:'h1',pair:'XAUUSD',action:'BUY',timeframes:['H4','M15'],timestamp:'2026-12-17T10:00:00Z',reason:'Confirmation sur clôture'},
 {id:'h2',pair:'R_75',action:'SELL',timeframes:'M5',timestamp:'2026-12-17T11:00:00Z',reason:'Rejet'},
 {id:'h3',pair:'EURUSD',action:'WAIT',timestamp:'missing',reason:'En attente'}
];
active=()=>vm.runInContext('History',ctx)({history:fixtureHistory});states=[];
let hist=render();
const rows=()=>list(hist,x=>x.type==='article'&&x.props.className==='workspace-history-item');
assert.equal(rows().length,3);
list(hist,x=>x.type==='select')[0].props.onChange({target:{value:'SELL'}});hist=render();assert.equal(rows().length,1);assert.ok(string(rows()[0]).includes('R_75'));
list(hist,x=>x.type==='input')[0].props.onChange({target:{value:'XAU'}});hist=render();assert.equal(rows().length,0);
list(hist,x=>x.type==='select')[0].props.onChange({target:{value:'all'}});hist=render();assert.equal(rows().length,1);assert.ok(string(rows()[0]).includes('XAUUSD'));
console.log('History filters, recorded decisions and empty state verified');
for(const name of ['Analyzer','NewsPage','Termes','Outils']){active=vm.runInContext(name,ctx);states=[];assert.ok(render());console.log(name+': initial render verified');}

active=()=>mock.MacroCenterPage({api:()=>{throw Error('Unexpected API request')},view:'cot'});states=[];assert.ok(string(render()).includes('Positionnement COT'));console.log('Dedicated COT view rendered without inventing unavailable data');
