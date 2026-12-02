'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {performance}=require('node:perf_hooks');
const base='http://127.0.0.1:3001';
const out='/tmp/5trade-rc-smoke';
async function authenticated(browser){
  for(const [name,viewport] of [['desktop',{width:1440,height:900}],['mobile',{width:390,height:844}]]){
    const context=await browser.newContext({viewport,reducedMotion:'reduce'});
    await context.addCookies([{name:'s5_session',value:'a'.repeat(64),url:base,httpOnly:true,sameSite:'Strict'}]);
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
    try{
      const me=await context.request.get(base+'/api/me');
      assert.equal(me.status(),200);assert.equal((await me.json()).user.username,'rcfixture');
      await page.goto(base,{waitUntil:'domcontentloaded'});
      await page.locator('#workspace-content').waitFor({state:'visible',timeout:30000});
      for(const [id,label] of [['live','Centre de trading'],['strategies','Stratégies'],['journal','Journal'],['analyze','Analyse'],['systeme','Système'],['alerts','Alertes']]){
        // Exercise the application's navigation event (shared with its keyboard shortcuts).
        await page.evaluate(id=>window.dispatchEvent(new CustomEvent('5trade-nav',{detail:id})),id);
        await page.locator('.workspace-page-title h1').filter({hasText:label}).waitFor({state:'visible'});
        await page.waitForTimeout(350);
        assert.deepEqual(errors,[],name+' '+id+' uncaught JavaScript errors');
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false,name+' '+id+' horizontal overflow');
        await page.screenshot({path:out+'/'+name+'-'+id+'.png',fullPage:true});
      }
      console.log(name+' authenticated navigation passed');
    }finally{await context.close();}
  }
}
async function main(){
 await fs.mkdir(out,{recursive:true});
 const browser=await chromium.launch({headless:true});
 try {
   if(process.env.RC_AUTHENTICATED==='1'){await authenticated(browser);return;}
   for(const [name,viewport] of [['desktop',{width:1440,height:900}],['mobile',{width:390,height:844}]]){
     const context=await browser.newContext({viewport, reducedMotion:'reduce'});
     const page=await context.newPage();
     const errors=[];
     page.on('pageerror',e=>errors.push(e.message));
     // Do not depend on third-party font/CDN availability.
     await page.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
     try{
       await page.goto(base,{waitUntil:'domcontentloaded'});
       await page.locator('#auth-user').waitFor({state:'visible',timeout:20000});
       await page.getByRole('tab',{name:'Connexion',exact:true}).click();
       assert.equal(await page.locator('#auth-password').getAttribute('autocomplete'),'current-password');
       await page.getByRole('tab',{name:'Inscription',exact:true}).click();
       await page.locator('#auth-email').waitFor({state:'visible'});
       assert.equal(await page.locator('#auth-password').getAttribute('autocomplete'),'new-password');
       await page.locator('#auth-user').fill('rcbrowser');
       await page.locator('#auth-email').fill('rcbrowser@example.invalid');
       await page.locator('#auth-password').fill('RcBrowser!2026Long');
       const response=page.waitForResponse(r=>r.url()===base+'/api/signup'&&r.request().method()==='POST');
       await page.getByRole('button',{name:"S'inscrire",exact:true}).click();
       assert.equal((await response).status(),403);
       await page.getByText('Inscription propriétaire non autorisée',{exact:false}).waitFor({state:'visible'});
       await page.getByRole('tab',{name:'Connexion',exact:true}).click();
       assert.equal(await page.locator('#auth-email').count(),0);
       const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2);
       assert.equal(overflow,false,name+' horizontal overflow');
       assert.deepEqual(errors,[],name+' uncaught JavaScript errors');
       console.log(name+' auth interaction passed');
     }finally{
       await page.screenshot({path:out+'/'+name+'.png',fullPage:true}).catch(()=>{});
       await context.close();
     }
   }
 }finally{await browser.close();}
 // Small bounded readiness benchmark, not a production capacity certification.
 const durations=[];
 for(let batch=0;batch<5;batch++){
   await Promise.all(Array.from({length:10},async()=>{
     const start=performance.now();
     const response=await fetch(base+'/healthz',{signal:AbortSignal.timeout(5000)});
     assert.equal(response.status,200);
     assert.deepEqual(await response.json(),{ok:true});
     durations.push(performance.now()-start);
   }));
 }
 durations.sort((a,b)=>a-b);
 console.log(JSON.stringify({requests:durations.length,concurrency:10,p50Ms:Math.round(durations[24]),p95Ms:Math.round(durations[47]),maxMs:Math.round(durations.at(-1))}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
