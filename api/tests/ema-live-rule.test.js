'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Signals=require('../engine/signals'), Research=require('../engine/strategies-research');
const step=300_000;
const fixture=(direction)=>Array.from({length:120},(_,i)=>{
  const close=i===119?100+direction*12:100;
  return {closed:true,t:1700000100000+i*step,o:100,c:close,h:Math.max(100,close)+1,l:Math.min(100,close)-1};
});
test('R9 is an explicit rule and does not change generic analysis',()=>{
  assert.equal(Signals.TOUTES_REGLES.R9(fixture(1)).direction,'BUY');
  assert.equal(Signals.TOUTES_REGLES.R9(fixture(-1)).direction,'SELL');
  assert.equal(Signals.MOTEUR_DEFAUT.regles.includes('R9'),false);
});
test('R9 cannot repeat on a trend or use an unclosed bar; agrees with research',()=>{
  const bars=fixture(1);
  const read=Research.observer(bars,{step,now:bars.at(-1).t+step});
  assert.equal(read.lectures.find(x=>x.id==='ema-9-21').lecture,'detection_haussiere');
  assert.equal(Signals.ruleEmaCross([...bars,{...bars.at(-1),t:bars.at(-1).t+step}]),null);
  assert.equal(Signals.ruleEmaCross([...bars.slice(0,-1),{...bars.at(-1),closed:false}]),null);
});
