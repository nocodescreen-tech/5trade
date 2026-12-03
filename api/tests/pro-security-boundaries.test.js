'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {creer}=require('../security/limiteur');
const {create}=require('../security/auth-challenge');
const {inspect}=require('../core/config-policy');
const {fetchAvecReprise}=require('../core/reseau');
test('rate limiter bounds distinct keys without evicting active quotas',()=>{
 let t=0;const r=creer({max:2,maxKeys:2,fenetreMs:1000,maintenant:()=>t});
 assert.equal(r.consommer('a',2).autorise,true);
 assert.equal(r.consommer('b').autorise,true);
 assert.equal(r.consommer('c').autorise,false);
 assert.equal(r.consommer('a').autorise,false);
 assert.equal(r.consommer('b',-1).autorise,false);
 t=1001;assert.equal(r.consommer('c').autorise,true);
});
test('weighted quota retry waits until enough slots expire',()=>{
 let t=0;const r=creer({max:3,fenetreMs:1000,maintenant:()=>t});
 r.consommer('a');t=100;r.consommer('a');t=200;r.consommer('a');
 assert.equal(r.consommer('a',2).reessayerDansMs,900);
});
test('challenge rejects invalid capacity and expires after one use',()=>{
 assert.throws(()=>create({max:0}));
 let t=0;const c=create({ttlMs:1000,now:()=>t});const res={append(){}};
 const token=c.issue(res,'demo','login');
 const req={headers:{cookie:'s5_challenge='+token}};
 assert.equal(c.check(req,'demo','login'),token);
 assert.equal(c.consume(token),true);assert.equal(c.consume(token),false);
 const next=c.issue(res,'demo','login');t=1001;assert.equal(c.consume(next),false);
});
test('production configuration rejects unsafe proxy and overflowing timers',()=>{
 const result=inspect({TRUST_PROXY:'true',BACKUP_INTERVALLE_H:'8760'});
 assert.ok(result.errors.some(x=>x.includes('TRUST_PROXY')));
 assert.ok(result.errors.some(x=>x.includes('BACKUP_INTERVALLE_H')));
 assert.equal(inspect({TRUST_PROXY:'0',BACKUP_INTERVALLE_H:'24'}).errors.length,0);
});
test('network never retries an ambiguous POST by default',async()=>{
 const original=global.fetch;let calls=0;
 try{global.fetch=async()=>{calls++;throw Error('simulated failure');};
 await assert.rejects(fetchAvecReprise('https://example.invalid',{method:'POST'},3),/1 tentative/);
 assert.equal(calls,1);
 }finally{global.fetch=original;}
});
test('network respects pre-aborted caller without reaching provider',async()=>{
 const original=global.fetch;let calls=0;
 try{global.fetch=async()=>{calls++;throw Error('unexpected');};
 const controller=new AbortController();controller.abort();
 await assert.rejects(fetchAvecReprise('https://example.invalid',{signal:controller.signal}));
 assert.equal(calls,0);
 }finally{global.fetch=original;}
});
