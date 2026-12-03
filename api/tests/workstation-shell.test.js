'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.join(__dirname,'../../frontend');
test('served terminal bundle parses and contains all workstation routes',()=>{
 const source=fs.readFileSync(path.join(root,'src/app.jsx'),'utf8');
 const bundle=fs.readFileSync(path.join(root,'build/app.js'),'utf8');
 new vm.Script(bundle);
 for(const text of [source,bundle]){
   assert.match(text,/function WorkstationNav\(/);
   assert.match(text,/function WorkstationMetrics\(/);
   for(const id of ['live','radar','signals','macro','analyze','news','strategies','patterns','quant','add','history','termes','pilote','risk','journal','alerts','outils','systeme']){
     assert.ok(new RegExp("tab\\s*===\\s*['\"]"+id+"['\"]").test(text),id);
   }
 }
 const routeBlock=source.match(/const ROUTE_TO_TAB\s*=\s*\{([\s\S]*?)\};/);
 assert.ok(routeBlock,'ROUTE_TO_TAB must exist');
 const targets=[...routeBlock[1].matchAll(/:\s*['"]([a-z0-9_-]+)['"]/g)].map(m=>m[1]);
 assert.ok(targets.length>=10,'ROUTE_TO_TAB must map all palette routes');
 for(const targetId of targets){
   assert.ok(new RegExp("tab\\s*===\\s*['\"]"+targetId+"['\"]").test(source),`ROUTE_TO_TAB target "${targetId}" must render a real tab`);
 }
 const css=fs.readFileSync(path.join(root,'terminal.css'),'utf8');
 assert.match(css,/\.workspace-sidebar\s*\{[^}]*position:fixed/);
 assert.match(css,/\.workspace-sidebar\s*\{\s*display:none/);
});

test('source compiles; built shell keeps compact mode and protected briefing',()=>{
 const source=fs.readFileSync(path.join(root,'src/app.jsx'),'utf8');
 const bundle=fs.readFileSync(path.join(root,'build/app.js'),'utf8');
 const babel=require(path.join(root,'vendor/babel.min.js'));
 new vm.Script(babel.transform(source,{presets:[['react',{runtime:'classic'}]],babelrc:false,configFile:false}).code);
 assert.equal(source.match(/const UI_VERSION = '([^']+)'/)[1],bundle.match(/const UI_VERSION = '([^']+)'/)[1]);
 for(const s of [source,bundle]){
  assert.match(s,/function DerivPortfolio\(/);assert.match(s,/\/deriv\/portfolio/);
  assert.match(s,/function OperationsCenter\(/);assert.match(s,/\/system\/operations/);assert.match(s,/\/memoire\/souvenirs/);
  assert.match(s,/5trade_sidebar_compact/);assert.match(s,/workspace-compact/);assert.match(s,/const UI_VERSION = 'r\d{4}-\d{2}-\d{2}-[a-z0-9-]+'/);
  assert.doesNotMatch(s,/dangerouslySetInnerHTML/);
 }
});
