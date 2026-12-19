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
      // Local icon fonts must actually render with all external requests blocked.
      const fonts = await page.evaluate(async()=>{
        const free = await document.fonts.load('900 16px "Font Awesome 6 Free"','\uf080');
        const brands = await document.fonts.load('400 16px "Font Awesome 6 Brands"','\uf2c6');
        const icon = document.createElement('i');
        icon.className = 'fas fa-radar'; document.body.appendChild(icon);
        const content = getComputedStyle(icon,'::before').content;
        const width = icon.getBoundingClientRect().width; icon.remove();
        return {free:free.length,brands:brands.length,content,width};
      });
      assert.ok(fonts.free>0 && fonts.brands>0, 'Local Font Awesome fonts did not load');
      assert.ok(fonts.content!=='none' && fonts.content!=='normal' && fonts.width>0, 'Radar icon did not render');

      if(name==='mobile'){
        const mobileNav=page.getByRole('navigation',{name:'Navigation mobile',exact:true});
        const buttons=mobileNav.getByRole('button');
        assert.equal(await buttons.count(),5);
        for(const button of await buttons.all()){
          assert.equal(await button.evaluate(el=>{
            const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
            return el===hit||el.contains(hit);
          }),true,'A mobile navigation button is obscured');
        }
        await mobileNav.getByRole('button',{name:'Journal',exact:true}).click();
        await page.locator('.workspace-page-title h1').filter({hasText:'Journal'}).waitFor({state:'visible'});
        await mobileNav.getByRole('button',{name:'Plus',exact:true}).click();
        await page.locator('#workspace-mobile-menu').getByRole('button',{name:'Market Radar',exact:true}).click();
        await page.locator('.workspace-page-title h1').filter({hasText:'Market Radar'}).waitFor({state:'visible'});
        const options=page.getByRole('button',{name:'Options',exact:true});
        await options.click();
        await page.getByRole('button',{name:'Déconnexion',exact:true}).waitFor({state:'visible'});
        await options.click();
        await page.getByRole('button',{name:'Déconnexion',exact:true}).waitFor({state:'hidden'});
        await page.getByRole('group',{name:'Accès rapides',exact:true}).getByRole('button',{name:'Recherche',exact:true}).waitFor({state:'visible'});
      }
      for(const [id,label] of [['live','Centre de trading'],['radar','Market Radar'],['signals','Signaux'],['macro','Macro'],['cot','Positionnement COT'],['analyze','Analyse'],['news','News'],['strategies','Stratégies'],['patterns','Motifs'],['quant','Quant Lab'],['add','Ajouter'],['history','Historique'],['termes','Termes'],['pilote','Pilote IA'],['risk','Risk Center'],['journal','Journal'],['alerts','Alertes'],['outils','Outils'],['systeme','Système']]){
        // Exercise the application's navigation event (shared with its keyboard shortcuts).
        await page.evaluate(id=>window.dispatchEvent(new CustomEvent('5trade-nav',{detail:id})),id);
        await page.locator('.workspace-page-title h1').filter({hasText:label}).waitFor({state:'visible'});
        if(id==='macro')await page.getByRole('heading',{name:'Calendrier Macro',exact:true}).waitFor({state:'visible'});
        if(id==='strategies'){
          const fiches=page.getByRole('region',{name:'Vérification des fiches importées',exact:true});
          await fiches.waitFor({state:'visible'});
          // Loading instruments remounts this form with the verified market/provider key.
          // Wait for the active instrument, otherwise the initial selection can be lost.
          await page.getByRole('combobox',{name:'Instrument',exact:true}).and(page.locator('select:enabled')).waitFor({state:'visible'});
          const choix=fiches.getByRole('combobox',{name:'Fiche à vérifier',exact:true});
          for(const [id,texte] of [['ema-structure','la fiche ne fixe aucun objectif'],['ob5','contre le biais H4'],['fractal','le ratio net ne sont pas validés']]){
            await choix.selectOption(id);
            await fiches.getByText(texte,{exact:false}).waitFor({state:'visible'});
          }
        }
        if(id==='risk'){
          await page.route('**/api/deriv/status',route=>route.fulfill({json:{success:true,connecte:true,ordersEnabled:false}}));
          const reads=[];
          await page.route('**/api/deriv/portfolio?*',route=>{
            const mode=new URL(route.request().url()).searchParams.get('mode');
            assert.equal(route.request().method(),'GET');
            reads.push(mode);
            const isVirtual=mode==='demo';
            return route.fulfill({json:{success:true,ordersEnabled:false,account:{isVirtual,loginid:isVirtual?'DEMO_FIX':'REAL_FIX',balance:isVirtual?100:0,currency:'USD'},contracts:[]}});
          });
          await page.getByRole('button',{name:'Actualiser',exact:true}).click();
          const selector=page.getByRole('combobox',{name:'Compte Deriv',exact:true});
          assert.equal(await selector.inputValue(),'demo');
          await page.getByRole('button',{name:'Lire les positions Démo',exact:true}).click();
          await page.getByText(/DEMO_FIX/).waitFor({state:'visible'});
          await selector.selectOption('real');
          assert.equal(await page.getByText(/DEMO_FIX/).count(),0);
          assert.deepEqual(reads,['demo']);
          await page.getByRole('button',{name:'Lire les positions Réel',exact:true}).click();
          await page.getByText(/REAL_FIX/).waitFor({state:'visible'});
          assert.deepEqual(reads,['demo','real']);
          await selector.selectOption('demo');
          assert.equal(await page.getByText(/REAL_FIX/).count(),0);
          assert.equal(await page.getByRole('link',{name:'Ouvrir Deriv',exact:true}).getAttribute('href'),'https://home.deriv.com/');
          const ticket=page.getByRole('region',{name:'Ticket Deriv Démo',exact:true});
          const quotes=[], confirmations=[], confirmationId='f'.repeat(32);
          await page.route('**/api/deriv/demo-confirm',route=>{
            assert.equal(route.request().method(),'POST');
            confirmations.push(route.request().postDataJSON());
            return route.fulfill({json:{success:true,mode:'demo',status:'confirmed',contract:123,amount:1.05,currency:'USD'}});
          });
          await page.route('**/api/deriv/demo-preview',route=>{
            assert.equal(route.request().method(),'POST');
            const input=route.request().postDataJSON();
            quotes.push(input);
            return route.fulfill({json:{success:true,mode:'demo',ordersEnabled:false,
              symbol:input.symbol,side:input.side,minutes:input.minutes,amount:Number(input.stake),price:1.05,payout:1.9,currency:'USD',quotedAt:'2026-12-13T12:00:00Z',confirmationId,validForMs:25000}});
          });
          const preview=ticket.getByRole('button',{name:'Obtenir le prix Démo',exact:true});
          assert.equal(await preview.isDisabled(),true);
          await ticket.getByRole('combobox',{name:'Marché Démo'}).selectOption('R_75');
          await ticket.getByRole('combobox',{name:'Sens du contrat'}).selectOption('PUT');
          await ticket.getByRole('combobox',{name:'Durée du contrat'}).selectOption('15');
          await ticket.getByRole('textbox',{name:'Mise virtuelle'}).fill('1,05');
          await preview.click();
          await ticket.getByText(/Paiement total si gagnant/).waitFor({state:'visible'});
          assert.deepEqual(quotes,[{symbol:'R_75',side:'PUT',minutes:15,stake:'1.05'}]);
          assert.deepEqual(confirmations,[]);
          await ticket.getByRole('button',{name:/Confirmer l’ordre Démo.*1,05 USD virtuels/}).click();
          await ticket.getByText(/Ordre Démo confirmé par Deriv.*123/).waitFor({state:'visible'});
          assert.deepEqual(confirmations,[{confirmationId,maxPrice:1.05}]);
          await selector.selectOption('real');
          assert.equal(await ticket.count(),0);
          await selector.selectOption('demo');
          assert.equal(await ticket.getByRole('textbox',{name:'Mise virtuelle'}).inputValue(),'');
        }
        if(id==='quant'){
          const panel=page.getByRole('region',{name:'Stratégies de recherche',exact:true});
          const sections=page.getByRole('navigation',{name:'Sections Quant Lab'});
          const tf=page.locator('#wf-tf');
          const ticket=page.getByRole('region',{name:'Ticket d’ordre papier',exact:true});
          for(const unit of ['15m','5m']){
            await sections.getByRole('button',{name:'Qualification',exact:true}).click();
            await tf.selectOption(unit);
            await sections.getByRole('button',{name:'Modèles intégrés',exact:true}).click();
            await panel.waitFor({state:'visible'});
            assert.equal(await panel.count(),1,name+' duplicate Quant Lab research panel');
            await panel.getByText(new RegExp(' · '+unit+'$')).waitFor({state:'visible'});
            await sections.getByRole('button',{name:'Simulations et outils',exact:true}).click();
            await ticket.waitFor({state:'visible'});
            assert.equal(await ticket.count(),1);
            await ticket.getByText(' · '+unit+'. Aucun ordre broker ni envoi.',{exact:false}).waitFor({state:'visible'});
          }
          await sections.getByRole('button',{name:'Qualification',exact:true}).click();
        }
        await page.waitForTimeout(350);
        assert.deepEqual(errors,[],name+' '+id+' uncaught JavaScript errors');
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false,name+' '+id+' horizontal overflow');
        await page.screenshot({path:out+'/'+name+'-'+id+'.png',fullPage:true});
      }
      console.log(name+' authenticated navigation passed');
    }finally{await context.close();}
  }
  // Secondary viewport and light-theme visual acceptance: same authenticated
  // fixture and same navigation, no broker fixture operations or external sends.
  for(const [name,viewport] of [['desktop-light',{width:1280,height:800}],['mobile-light',{width:360,height:800}]]){
    const context=await browser.newContext({viewport,reducedMotion:'reduce'});
    await context.addCookies([{name:'s5_session',value:'a'.repeat(64),url:base,httpOnly:true,sameSite:'Strict'}]);
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
    try{
      await page.goto(base,{waitUntil:'domcontentloaded'});
      await page.locator('#workspace-content').waitFor({state:'visible',timeout:30000});
      const quick=page.getByRole('group',{name:'Accès rapides',exact:true});
      const toLight=quick.getByRole('button',{name:'Clair',exact:true});
      if(await toLight.isVisible())await toLight.click();
      await page.locator('html[data-theme=light]').waitFor({state:'attached'});
      for(const [id,label] of [['live','Centre de trading'],['radar','Market Radar'],['signals','Signaux'],['macro','Macro'],['cot','Positionnement COT'],['analyze','Analyse'],['news','News'],['strategies','Stratégies'],['patterns','Motifs'],['quant','Quant Lab'],['add','Ajouter'],['history','Historique'],['termes','Termes'],['pilote','Pilote IA'],['risk','Risk Center'],['journal','Journal'],['alerts','Alertes'],['outils','Outils'],['systeme','Système']]){
        await page.evaluate(id=>window.dispatchEvent(new CustomEvent('5trade-nav',{detail:id})),id);
        await page.locator('.workspace-page-title h1').filter({hasText:label}).waitFor({state:'visible'});
        if(id==='macro')await page.getByRole('heading',{name:'Calendrier Macro',exact:true}).waitFor({state:'visible'});
        await page.waitForTimeout(200);
        if(id==='termes'){
          const card=page.locator('.glossary-card').first();
          await card.waitFor({state:'visible'});
          const contrast=await card.locator('b').first().evaluate(el=>{
            const rgb=s=>s.match(/\d+(?:\.\d+)?/g).slice(0,3).map(Number);
            const luminance=s=>rgb(s).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
            const a=luminance(getComputedStyle(el).color),b=luminance(getComputedStyle(el.closest('.glossary-card')).backgroundColor);
            return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
          });
          assert.ok(contrast>=4.5,name+' glossary label contrast '+contrast);
        }
        assert.deepEqual(errors,[],name+' '+id+' uncaught JavaScript errors');
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false,name+' '+id+' horizontal overflow');
        await page.screenshot({path:out+'/'+name+'-'+id+'.png',fullPage:true});
      }
      const toDark=quick.getByRole('button',{name:'Sombre',exact:true});
      if(await toDark.isVisible())await toDark.click();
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
       // Wait for initial account lookup before changing tabs.
       await page.getByRole('tab',{name:'Inscription',exact:true}).and(page.locator('[aria-selected=true]')).waitFor({state:'visible',timeout:10000}).catch(async()=>{const a=await page.request.get(base+'/api/account-exists');assert.equal(a.status(),200);});
       await page.getByRole('tab',{name:'Connexion',exact:true}).click();
       assert.equal(await page.locator('#auth-password').getAttribute('autocomplete'),'current-password');
       await page.getByRole('tab',{name:'Inscription',exact:true}).click();
       await page.locator('#auth-email').waitFor({state:'visible'});
       assert.equal(await page.locator('#auth-password').getAttribute('autocomplete'),'new-password');
       await page.locator('#auth-user').fill('rcbrowser');
       await page.locator('#auth-email').fill('rcbrowser@example.invalid');
       await page.locator('#auth-password').fill('RcBrowser!2026Long');
       const terms=page.getByRole('checkbox',{name:/J'accepte les CGU\/CGV/});
       assert.equal(await terms.isChecked(),false,'Consent must not be preselected');
       assert.equal(await terms.evaluate(el=>el.validity.valueMissing),true,'Consent must be required');
       await terms.check();
       assert.equal(await terms.isChecked(),true);
       const invalid=await page.locator('form').evaluate(form=>Array.from(form.querySelectorAll(':invalid')).map(el=>({id:el.id,message:el.validationMessage})));
       assert.deepEqual(invalid,[],'Form validation must permit submission');
       const [response]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/api/signup'&&r.request().method()==='POST',{timeout:15000}),page.locator('form button[type=submit]').click()]);
       assert.equal(response.request().postDataJSON().termsAccepted,true,'Signup request must carry the consent');
       assert.equal(response.status(),403);
       await page.getByText('Inscription propriétaire non autorisée',{exact:false}).waitFor({state:'visible'});
       await page.getByRole('tab',{name:'Connexion',exact:true}).click();
       assert.equal(await page.locator('#auth-email').count(),0);
       const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2);
       assert.equal(overflow,false,name+' horizontal overflow');
       assert.deepEqual(errors,[],name+' uncaught JavaScript errors');
       console.log(name+' auth interaction passed');
     }catch(e){console.error(name+' browser state:',await page.evaluate(()=>({title:document.title,buttons:Array.from(document.querySelectorAll('form button')).map(b=>({text:b.textContent,disabled:b.disabled})),invalid:Array.from(document.querySelectorAll('form :invalid')).map(b=>({id:b.id,message:b.validationMessage}))})));throw e;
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
