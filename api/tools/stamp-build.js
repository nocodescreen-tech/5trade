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

if(require.main===module){
 const result=stampBuild();
 console.log(result?'Build SHA persisted: '+result.commitSha:'Build SHA unavailable: no exact Git checkout, archive revision or build environment value.');
}
module.exports={stampBuild};
