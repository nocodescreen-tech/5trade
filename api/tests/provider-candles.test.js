'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const A=require('../data-engine/provider-candles');
const bar={t:0,o:100,h:101,l:99,c:100,closed:true};
test('archive accepts only complete closed candles with exact source',()=>{
 assert.equal(A.prepare([bar,bar],'1m','deriv',60000).length,1);
 for(const b of [{...bar,closed:false},{...bar,provider:'binance'},{...bar,c:null},{...bar,t:60000}])assert.throws(()=>A.prepare([b],'1m','deriv',60000));
 assert.throws(()=>A.prepare([bar,{...bar,c:101}],'1m','deriv',60000),/contradictoire/);
});
