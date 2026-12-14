'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {sourceKey,createReferenceImporter}=require('../strategy-engine/reference-import');
const url='https://example.com/strategy?a=1#rules';

test('existing primary-source references are reused without refetch, rewrite or deletion',async()=>{
 const old={id:'old',type:'web-strategy',sourceUrl:url,createdAt:'2026-12-12T00:00:00Z'};
 const other={...old,id:'other',createdAt:'2026-12-12T01:00:00Z'};
 const custom={...old,id:'manual',type:'strategy'};
 const docs=[other,custom,old];
 const reuse=createReferenceImporter({load:async()=>docs,save:async()=>assert.fail('no write')});
 const got=await reuse(url,async()=>assert.fail('no fetch'));
 assert.deepEqual(got,{strategy:old,reused:true});
 assert.deepEqual(docs.map(d=>d.id),['other','manual','old']);
});

test('simultaneous imports of a reference share one extraction and one save in the worker',async()=>{
 let release; const gate=new Promise(res=>{release=res;});
 const docs=[];let builds=0;
 const run=createReferenceImporter({load:async()=>docs,save:async s=>docs.push(s)});
 const build=async()=>{builds++;await gate;return {type:'web-strategy',sourceUrl:url,id:'fresh'};};
 const before=run(url,build),during=run(url,build);release();
 assert.deepEqual((await Promise.all([before,during])).map(r=>r.reused),[false,true]);
 assert.equal(builds,1);
 assert.equal(docs.length,1);
});

test('source identity keeps query and fragment; failed extraction can be retried',async()=>{
 assert.equal(sourceKey('https://example.com:443/strategy?a=1#rules'),url);
 assert.notEqual(sourceKey(url),sourceKey(url.replace('#rules','#other')));
 assert.notEqual(sourceKey(url),sourceKey(url.replace('a=1','a=2')));
 assert.equal(sourceKey('https://a:b@example.com/'),null);
 const run=createReferenceImporter({load:async()=>[],save:async()=>{}});
 await assert.rejects(run(url,async()=>{throw Error('fetch failed');}),/fetch failed/);
 assert.equal((await run(url,async()=>({id:'new'}))).reused,false);
});
