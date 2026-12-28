'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {versionApplicationScripts}=require('../../frontend/asset-version');
test('application script URLs use stable content hashes and change when their bytes change',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'5trade-assets-'));
 try{
  for(const file of ['src/pages/quant-lab-page.js','build/app.js']){
   const dest=path.join(dir,file);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,'v1');
  }
  const html='<script src="/src/pages/quant-lab-page.js?v=35"></script><script src="/build/app.js?v=65"></script><script src="/vendor/react.js"></script>';
  const v1=versionApplicationScripts(html,dir);
  assert.match(v1,/quant-lab-page\.js\?v=[a-f0-9]{20}/);
  assert.match(v1,/build\/app\.js\?v=[a-f0-9]{20}/);
  assert.match(v1,/src="\/vendor\/react.js"/);
  assert.equal(versionApplicationScripts(v1,dir),v1);
  fs.writeFileSync(path.join(dir,'src/pages/quant-lab-page.js'),'v2');
  const v2=versionApplicationScripts(v1,dir);
  assert.notEqual(v2,v1);
  assert.equal(v2.split('<script src="/build/')[1],v1.split('<script src="/build/')[1]);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
