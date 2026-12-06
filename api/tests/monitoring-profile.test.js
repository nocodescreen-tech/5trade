'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../strategy-engine/monitoring-profile');
test('explicit missing and disabled selections remain rejected',()=>{
 const p=M.selectedProfiles(['missing','disabled','valid'],[{id:'disabled',actif:false},{id:'valid',moteur:{marches:['forex'],regimes:['ranging'],regles:['R1'],timeframes:['5m']}}],d=>({id:d.id,regles:['R1'],executable:true}));
 assert.equal(p.length,3);assert.equal(M.executable(p[0]),false);assert.equal(M.executable(p[1]),false);
 assert.deepEqual(p[2].marches,['forex']);assert.deepEqual(p[2].regimes,['ranging']);
 assert.equal(M.compatible(p[2],{classe:'metaux',regime:'ranging'}).ok,false);
 assert.equal(M.compatible(p[2],{classe:'forex',regime:'UNKNOWN'}).ok,false);
 assert.equal(M.compatible(p[2],{classe:'forex',regime:'ranging'}).ok,true);
});
test('provider and symbol must both match; role-specific execution timeframe is respected',()=>{
 assert.equal(M.activeMarket({symbol:'XAUUSD',provider:'other'},[{symbol:'XAUUSD',provider:'deriv'}]),false);
 assert.equal(M.activeMarket({symbol:'XAUUSD',provider:'deriv'},[{symbol:'XAUUSD',provider:'deriv'}]),true);
 const p={regles:['R1'],timeframes:{context:['4h'],execution:['15m']}};
 assert.equal(M.compatible(p,{timeframe:'4h'}).ok,false);
 assert.equal(M.compatible(p,{timeframe:'15m'}).ok,true);
});
