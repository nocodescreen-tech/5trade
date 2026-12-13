'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {observer}=require('../engine/ema-structure-research');
const step=300000, t0=1700000100000;
const fixture=({dh,dl=dh,cross=0})=>Array.from({length:108},(_,i)=>{
  const wave=Math.sin(i*Math.PI/4);
  const c=i===107?100+cross*4:i>=101?100-cross*.2:100;
  return {t:t0+step*i,o:100,h:108+dh*i*.005+wave,l:92+dl*i*.005+wave,c,closed:true};
});
const read=(bars,opts={})=>observer(bars,{step,swingsWindow:2,at:bars.at(-1).t+step,...opts});

test('EMA+Structure requires a real R9 cross in the same confirmed structure in either direction',()=>{
  for(const side of [1,-1]){
    const direction=side===1?'BUY':'SELL';
    const bars=fixture({dh:side,cross:side});
    const r=read(bars);
    assert.deepEqual(r.entree,{direction});
    assert.equal(r.croisement,direction);
    assert.deepEqual([r.publication,r.ordres,r.invalidation],[false,false,null]);
    assert.equal(read(bars.slice(0,-1)).entree,null,'no lookahead into the cross');
    assert.equal(read([...bars,{...bars.at(-1),t:bars.at(-1).t+step}]).entree,null,'same EMA ordering is not a second cross');
    const wrong=read(fixture({dh:-side,cross:side}));
    assert.equal(wrong.croisement,direction);
    assert.equal(wrong.entree,null);
    assert.equal(wrong.raison,'croisement_hors_structure');
  }
  const range=read(fixture({dh:1,dl:-1,cross:1}));
  assert.equal(range.croisement,'BUY');
  assert.equal(range.raison,'range');
  assert.equal(range.entree,null);
});
test('reverse cross OR loss of directional structure invalidates; no risk prices are inferred',()=>{
  for(const [side,positionDirection] of [[1,'BUY'],[-1,'SELL']]){
    const opts={positionDirection};
    const reversed=read(fixture({dh:side,cross:-side}),opts);
    assert.deepEqual(reversed.invalidation,{motifs:['croisement_inverse']});
    const range=read(fixture({dh:side,dl:-side,cross:0}),opts);
    assert.deepEqual(range.invalidation,{motifs:['perte_structure_directionnelle']});
    const both=read(fixture({dh:-side,cross:-side}),opts);
    assert.deepEqual(both.invalidation,{motifs:['croisement_inverse','perte_structure_directionnelle']});
    assert.equal(both.entree,null);
    assert.equal(read(fixture({dh:side,cross:0}),opts).invalidation,null);
    for(const key of ['prix','entreePrix','stop','objectif','tp1','tp2']){
      assert.equal(Object.hasOwn(both,key),false);
    }
  }
});
test('forming, future, bad OHLC, duplicate and gappy candles fail closed',()=>{
  const good=fixture({dh:1,cross:1});
  for(const patch of [{closed:false},{h:1},{t:good.at(-2).t},{t:good.at(-1).t+step}]){
    const tested=[...good.slice(0,-1),{...good.at(-1),...patch}];
    const r=read(tested,{positionDirection:'BUY'});
    assert.equal(r.statut,'non_evalue');
    assert.equal(r.invalidation,null);
    assert.equal(r.entree,null);
  }
  assert.equal(read(good,{at:good.at(-1).t}).statut,'non_evalue');
  assert.throws(()=>read(good,{swingsWindow:undefined}),/largeur explicite/);
});
