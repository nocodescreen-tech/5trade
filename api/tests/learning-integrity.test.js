'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../apprentissage/rejeu-cerveau');
const D=require('../skills/declarative');
test('replay rejects envelopes instead of throwing or fabricating trades',()=>{
 const r=C.rejouer({instrument:'X',h1:{candles:[]},m5:[]});
 assert.equal(r.trades.length,0);assert.match(r.motifs[0],/Tableaux/);
});
test('duplicate timestamps cannot become replay evidence',()=>{
 const c={t:0,o:100,h:101,l:99,c:100,closed:true};
 assert.match(C.rejouer({h1:[c,c],m5:[]}).motifs[0],/dupliqués/);
});
test('changing a declarative formula changes its approval fingerprint',()=>{
 const spec={id:'test_calc',nom:'Calcul',version:'1.0.0',description:'Un calcul numérique',actions:['calc'],outputs:{calc:{value:{op:'add',args:[{input:'a'},1]}}}};
 const a=D.compile(spec),b=D.compile({...spec,outputs:{calc:{value:{op:'add',args:[{input:'a'},2]}}}});
 assert.equal(a.actif,false);assert.notEqual(a.fingerprint,b.fingerprint);
 assert.equal(a.executer({a:5}).value,6);
});
