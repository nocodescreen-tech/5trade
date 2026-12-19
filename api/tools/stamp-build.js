'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {getBuildInfo}=require('../core/build-info');

// Persist the immutable revision from the checkout or exported source archive.
// A previous generated file, an abbreviated SHA or a mutable branch is not proof.
function stampBuild({env=process.env,rootDir=path.resolve(__dirname,'../..'),now=()=>new Date()}={}){
 const file=path.join(rootDir,'build-meta.json');
 const checkout=getBuildInfo({env:{},rootDir,includeBuildMeta:false}).commitSha;
 const offered=getBuildInfo({env,rootDir,includeBuildMeta:false}).commitSha;
 const full=x=>typeof x==='string'&&/^[0-9a-f]{40}$/.test(x);
 const commitSha=full(checkout)?checkout:!checkout&&full(offered)?offered:null;
 if(!commitSha){fs.rmSync(file,{force:true});return null;}
 const metadata={commitSha,builtAt:now().toISOString()};
 fs.writeFileSync(file,JSON.stringify(metadata)+'\n');
 return metadata;
}

async function stampHostless({ env=process.env, rootDir=path.resolve(__dirname,'../..'), now=()=>new Date(), fetchImpl=fetch }={}){
 // Use Git/expanded archive proof first. A mutable environment variable is
 // intentionally not trusted on the Hostless source-recovery path.
 const known=stampBuild({env:{},rootDir,now});
 if(known)return known;
 try {
   const proof=await require('./hostless-source').resolveHostlessSource({rootDir,fetchImpl});
   if(!proof)return null;
   const metadata={commitSha:proof.commitSha,builtAt:now().toISOString(),tree:proof.tree,verification:'github-source-tree'};
   fs.writeFileSync(path.join(rootDir,'build-meta.json'),JSON.stringify(metadata)+'\n');
   return metadata;
 }catch {
   // A build can still start if evidence is unavailable, but never claims a SHA.
   return null;
 }
}

if(require.main===module){
 (async()=>{
   const result=process.argv.includes('--hostless')?await stampHostless():stampBuild();
   console.log(result?'Build SHA persisted: '+result.commitSha:'Build SHA unavailable: no verified source revision.');
 })().catch(e=>{console.error(e.message);process.exitCode=1;});
}
module.exports={stampBuild,stampHostless};
