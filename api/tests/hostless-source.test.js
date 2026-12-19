'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { sourceTree, resolveHostlessSource } = require('../tools/hostless-source');
const { stampHostless } = require('../tools/stamp-build');
const { getBuildInfo } = require('../core/build-info');

test('Hostless matches raw source to a complete, unique Git tree and never trusts a stale env', async () => {
  const rootDir=fs.mkdtempSync(path.join(os.tmpdir(),'5trade-hostless-source-'));
  try {
    const git=(...args)=>execFileSync('git',args,{cwd:rootDir,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
    git('init');
    fs.mkdirSync(path.join(rootDir,'api'));
    fs.writeFileSync(path.join(rootDir,'source-revision.txt'),'$Format:%H$\n');
    fs.writeFileSync(path.join(rootDir,'api/a.js'),'module.exports=42;\n');
    fs.writeFileSync(path.join(rootDir,'api/package-lock.json'),'{}\n');
    git('add','.');
    const tree=git('write-tree'),sha='a'.repeat(40),other='b'.repeat(40);
    fs.rmSync(path.join(rootDir,'.git'),{recursive:true,force:true});
    fs.mkdirSync(path.join(rootDir,'.cache'));
    fs.writeFileSync(path.join(rootDir,'.cache','compiler-state'),'generated');
    for(const name of ['package-lock.json','railpack-info.json','railpack-plan.json'])
      fs.writeFileSync(path.join(rootDir,name),'generated metadata');
    assert.equal(sourceTree(rootDir),tree);
    const commit=(sha, t=tree, parents=[])=>({sha,commit:{tree:{sha:t}},parents:parents.map(sha=>({sha}))});
    const fetcher=(...records)=>async(url,opts)=>{
      assert.equal(new URL(url).host,'api.github.com');
      assert.equal(opts.redirect,'error');
      return {ok:true,json:async()=>records};
    };
    const env={BUILD_REQUIRE_STAMP:'1',GIT_SHA:other};
    assert.equal(getBuildInfo({rootDir,env}).commitSha,null);
    const meta=await stampHostless({rootDir,env,fetchImpl:fetcher(commit(sha,tree,['1'.repeat(40),other]),commit(other),commit('1'.repeat(40),'c'.repeat(40)))});
    assert.deepEqual([meta.commitSha,meta.tree,meta.verification],[sha,tree,'github-source-tree']);
    assert.equal(getBuildInfo({rootDir,env}).commitSha,sha);
    assert.equal(await stampHostless({rootDir,env,fetchImpl:fetcher(commit(sha,tree,[other]),commit(other))}),null);
    assert.equal(getBuildInfo({rootDir,env}).commitSha,null);
    fs.writeFileSync(path.join(rootDir,'api/package-lock.json'),'{"unexpected":"change"}\n');
    assert.equal(await resolveHostlessSource({rootDir,fetchImpl:fetcher(commit(sha))}),null);
    fs.writeFileSync(path.join(rootDir,'api/package-lock.json'),'{}\n');
    fs.writeFileSync(path.join(rootDir,'api/extra.js'),'extra source');
    assert.equal(await resolveHostlessSource({rootDir,fetchImpl:fetcher(commit(sha))}),null);
    assert.equal(await stampHostless({rootDir,env,fetchImpl:async()=>{throw Error('offline');}}),null);
  } finally {fs.rmSync(rootDir,{recursive:true,force:true});}
});
