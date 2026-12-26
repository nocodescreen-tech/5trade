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
      // Browser-only exact W1 response fixture. The native network/API and
      // PostgreSQL are separately tested; this proves rendering and scope.
      const weeklyRequests=[],week=7*86400000,anchor=Date.UTC(1970,0,5);
      const monday=Math.floor((Date.now()-anchor)/week)*week+anchor;
      await page.route(/\/api\/market\/weekly\/(candles|archive\/sync)(?:\?|$)/,route=>{
        const req=route.request(),q=new URL(req.url()).searchParams,post=req.method()==='POST',body=post?req.postDataJSON():{};
        const symbol=post?body.symbol:q.get('symbol'),provider=post?body.provider:q.get('provider');
        if(provider==='deriv'){
          assert.equal(symbol,'R_75');const count=Number(post?body.count:q.get('count'));
          assert.ok(count>=1&&count<=4);weeklyRequests.push({post,provider,source:q.get('source')});
          const candles=Array.from({length:count},(_,i)=>({t:monday-(count-i)*week,o:100+i,h:102+i,l:99+i,c:101+i,v:null,closed:true,provider}));
          const weeks=candles.map(b=>({from:b.t,to:b.t+week,dailyCount:7,dailyDates:Array.from({length:7},(_,i)=>b.t+i*86400000),days:Array.from({length:7},()=>({})),d1Sha256:'b'.repeat(64),calendarSha256:'c'.repeat(64)}));
          return route.fulfill({json:{success:true,symbol,provider,timeframe:'1w',source:'deriv-d1-aggregate',engineSupported:false,publicationAutorisee:false,pgSynced:post,candles,history:{
            derived:true,nativeTimeframe:'1d',openWeekAvailable:false,volumeAvailable:false,dailyCount:count*7,weeks,alignment:'monday_00_utc',requested:count,requestedBasis:'closed',count,total:count,requestedComplete:true,openWeeks:0,continuity:true,source:post?'postgresql-deriv-d1-aggregate':'deriv-d1-aggregate',first:candles[0].t,lastClose:monday,missingWeeks:0,gaps:[],sha256:'d'.repeat(64),qualification:{eligible:false,reasons:['W1 dérivé, non qualifié.']}
          }}});
        }
        assert.equal(provider,'binance');assert.equal(symbol,'BTCUSDT');
        weeklyRequests.push({post,source:q.get('source'),closedOnly:q.get('closedOnly')});
        const archive=post||q.get('source')==='archive',includeOpen=!archive&&q.get('closedOnly')==='0';
        const closedCount=includeOpen?299:20;
        const candles=Array.from({length:closedCount},(_,i)=>({t:monday-(closedCount-i)*week,o:100+i,h:102+i,l:99+i,c:101+i,v:5,closed:true,provider:'binance'}));
        if(includeOpen)candles.push({t:monday,o:120,h:122,l:119,c:121,v:5,closed:false,provider:'binance'});
        return route.fulfill({json:{success:true,symbol,provider,timeframe:'1w',engineSupported:false,publicationAutorisee:false,pgSynced:post,candles,history:{
          alignment:'monday_00_utc',requested:300,requestedBasis:includeOpen?'total':'closed',count:closedCount,total:candles.length,requestedComplete:includeOpen,openWeeks:includeOpen?1:0,continuity:true,source:archive?'postgresql':'binance-native',first:candles[0].t,lastClose:monday,missingWeeks:0,gaps:[],sha256:'a'.repeat(64),segmentsRepares:post?[{from:monday-2*week,to:monday-week,count:1}]:[],qualification:{eligible:false,reasons:['Contrat causal non validé.']}
        }}});
      });
      // Exact, deterministic preview only; public tick transport is tested separately.
      const Boundary=require('../api/data-engine/session-boundary-diagnostic'),boundaryDate='2026-12-24',boundaryT=1798149600000;
      const boundaryScope={provider:'deriv',symbol:'frxEURUSD',tf:'1m',from:boundaryDate,to:'2026-12-25'};
      const boundaryDay={date:boundaryDate,etat:'archive',sha256:'e'.repeat(64),windows:[{from:Date.parse(boundaryDate+'T00:00:00Z'),to:boundaryT}]};
      const boundaryCandle={t:boundaryT,o:1.07034,h:1.07034,l:1.07034,c:1.07034,v:0,provider:'deriv',closed:true};
      const boundaryCandidate=Boundary.describe({...boundaryScope,step:60000,candle:boundaryCandle,day:boundaryDay});
      const boundarySummary={clotures:1321,ouvertAttendu:1320,absentesPendantOuverture:0,fermeturesConfirmees:119,absentesNonVerifiees:0,presentsHorsSeance:1,presentsBorneFermeture:1,horsSeanceDetailsOmis:0};
      const boundaryRequests=[];
      await page.route(/\/api\/backtest\/imported-research\/market-sessions(?:\/boundary-evidence)?(?:\?|$)/,route=>{
       const req=route.request(),u=new URL(req.url());
       assert.equal(req.method(),'GET');
       for(const [k,v] of Object.entries(boundaryScope))assert.equal(u.searchParams.get(k),v);
       if(u.pathname.endsWith('/boundary-evidence')){
        assert.equal(u.searchParams.get('boundaryT'),String(boundaryT));boundaryRequests.push(u.href);
        const q=Boundary.requestFor(boundaryCandidate);
        const proof=Boundary.checkTicks(boundaryCandidate,boundaryRequests.length===1?{msg_type:'history',req_id:q.req_id,echo_req:q,history:{times:[q.start],prices:[1.07034]}}:null,Date.now());
        return route.fulfill({json:{success:true,mode:'observation_impression_borne',candidate:boundaryCandidate,proof,coverage:{couvertureVerifiee:false,summary:boundarySummary,anomalieConservee:true},conventionAttested:false,qualification:false,publication:false,ordres:false}});
       }
       return route.fulfill({json:{success:true,joursNonSynchronises:[],result:{...boundaryScope,mode:'diagnostic_structurel_sessions',macroPointInTime:false,qualification:false,publication:false,ordres:false,couvertureVerifiee:false,historySha256:'f'.repeat(64),summary:boundarySummary,perDay:[{...boundaryDay,presentsHorsSeance:1,presentsHorsSeanceDetails:[boundaryCandidate]}]}}});
      });
      const ScanHealth=require('../api/delivery/scanner-health'),diagnostics=ScanHealth.createDiagnostics();
      for(let i=0;i<18;i++)diagnostics.add('fermeture_confirmee','MARCHE_FERME_ATTESTE','EUR/USD : fermeture officielle',{symbol:'frxEURUSD',provider:'deriv',tf:'1m'});
      for(let i=0;i<2;i++)diagnostics.add('strategie_incompatible','STRATEGIE_INCOMPATIBLE','R_25 : stratégie incompatible',{symbol:'R_25',provider:'deriv',tf:'15m'});
      for(let i=0;i<3;i++)diagnostics.add('non_fiable','QUALITE_CRITIQUE','Marché : cotation non fiable');
      const scanAt=new Date().toISOString(),dscan=diagnostics.summary(),cycle={at:scanAt,mode:'surveillance',tfs:['1m','5m','15m'],tf:'15m',profilsDemandes:1,profilsAdmissibles:1,marches:16,resultats:[],signaux:0,couverture:{'15m':{demandes:3,cotationsValides:0,evaluations:0}},erreurs:diagnostics.errors,diagnosticsScan:dscan};
      const autoScan={source:'planificateur',actif:true,intervalleMin:15,dernier:cycle,erreurs:diagnostics.errors,diagnosticsScan:dscan,lastAttemptAt:Date.now()};
      const radarRoute=/\/api\/scan\?source=automatique$/;
      let autoReads=0;
      const radarMock=route=>{assert.equal(route.request().method(),'GET');autoReads++;return route.fulfill({json:autoScan});};
      const operationsRoute=/\/api\/system\/operations$/;
      await page.route(operationsRoute,route=>{assert.equal(route.request().method(),'GET');return route.fulfill({json:{success:true,at:scanAt,checks:[ScanHealth.scannerStatus(autoScan)],ordersEnabled:false,externalDeliveryVerified:false,deliveryMode:'observation'}});});
      for(const [id,label] of [['live','Centre de trading'],['radar','Market Radar'],['signals','Signaux'],['macro','Macro'],['cot','Positionnement COT'],['analyze','Analyse'],['news','News'],['strategies','Stratégies'],['patterns','Motifs'],['quant','Quant Lab'],['add','Ajouter'],['history','Historique'],['termes','Termes'],['pilote','Pilote IA'],['risk','Risk Center'],['journal','Journal'],['alerts','Alertes'],['outils','Outils'],['systeme','Système']]){
        if(id==='radar')await page.route(radarRoute,radarMock);
        // Exercise the application's navigation event (shared with its keyboard shortcuts).
        await page.evaluate(id=>window.dispatchEvent(new CustomEvent('5trade-nav',{detail:id})),id);
        await page.locator('.workspace-page-title h1').filter({hasText:label}).waitFor({state:'visible'});
        if(id==='radar'){
          const summary=page.getByText('Diagnostics scanner (23 au total)',{exact:true});
          await summary.waitFor({state:'visible'});await summary.click();
          await page.getByText('Fermetures attestées : 18',{exact:true}).waitFor({state:'visible'});
          await page.getByText('Stratégies incompatibles : 2',{exact:true}).waitFor({state:'visible'});
          await page.getByText('Données non fiables : 3',{exact:true}).waitFor({state:'visible'});
          assert.ok(autoReads>0);
          await page.screenshot({path:out+'/'+name+'-scanner-diagnostics.png',fullPage:true});
          await page.unroute(radarRoute,radarMock);
        }
        if(id==='systeme'){
          const status=page.getByRole('region',{name:'Pilotage de l’agent',exact:true});
          const summary=status.getByLabel('Bilan du scanner automatique',{exact:true});
          await summary.waitFor({state:'visible'});
          await summary.getByText('Planificateur · 23 motif(s) exact(s) · 3 incident(s) techniques',{exact:true}).waitFor({state:'visible'});
          await summary.getByText('Fermetures attestées : 18',{exact:true}).waitFor({state:'visible'});
          await summary.getByText('Stratégies incompatibles : 2',{exact:true}).waitFor({state:'visible'});
          await page.screenshot({path:out+'/'+name+'-scanner-system-health.png',fullPage:true});
        }
        if(id==='macro')await page.getByRole('heading',{name:'Calendrier Macro',exact:true}).waitFor({state:'visible'});
        if(id==='live'){
          await page.getByTitle('Marché, unité de temps, stratégie',{exact:true}).click();
          const symbolSelect=page.getByRole('combobox',{name:'Marché analysé',exact:true});
          await symbolSelect.locator('option[value="binance|BTCUSDT"]').waitFor({state:'attached'});
          await symbolSelect.selectOption('binance|BTCUSDT');
          await page.getByRole('button',{name:'W1 · données',exact:true}).click();
          const weekly=page.getByRole('region',{name:'Observation hebdomadaire Binance W1'});
          await weekly.getByTestId('weekly-evidence').waitFor({state:'visible'});
          await weekly.getByText('Qualification W1 : non disponible',{exact:true}).waitFor({state:'visible'});
          await weekly.locator('canvas').first().waitFor({state:'visible'});
          await weekly.getByText(/300\/300 barres W1 demandées · 299 clôtures · 1 en formation/).waitFor({state:'visible'});
          assert.equal(await weekly.getByText(/profondeur demandée n’est pas entièrement disponible/).count(),0);
          assert.equal(await page.getByText('Situation Live',{exact:true}).count(),0);
          await page.screenshot({path:out+'/'+name+'-weekly-chart.png',fullPage:true});
          await page.getByRole('button',{name:'Retour au moteur de décision',exact:true}).click();
          const derivSelect=page.getByRole('combobox',{name:'Marché analysé',exact:true});
          if(!await derivSelect.isVisible())await page.getByTitle('Marché, unité de temps, stratégie',{exact:true}).click();
          await derivSelect.locator('option[value="deriv|R_75"]').waitFor({state:'attached'});
          await derivSelect.selectOption('deriv|R_75');
          await page.getByRole('button',{name:'W1 · données',exact:true}).click();
          const derived=page.getByRole('region',{name:'Observation hebdomadaire Deriv W1 dérivé'});
          await derived.getByTestId('weekly-evidence').waitFor({state:'visible'});
          await derived.getByText(/sept D1 clôturées, chaque jour attesté/).waitFor({state:'visible'});
          await derived.locator('canvas').first().waitFor({state:'visible'});
          await page.screenshot({path:out+'/'+name+'-deriv-weekly-chart.png',fullPage:true});
          await page.getByRole('button',{name:'Retour au moteur de décision',exact:true}).click();
        }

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
          const symbols=page.locator('#wf-symbol-list');
          await symbols.locator('option[value="binance|BTCUSDT"]').waitFor({state:'attached'});
          await symbols.selectOption('binance|BTCUSDT');
          await tf.selectOption('1w');
          const weekly=page.getByRole('region',{name:'Observation hebdomadaire Binance W1'});
          await weekly.getByTestId('weekly-evidence').waitFor({state:'visible'});
          await weekly.getByRole('button',{name:'Synchroniser l’archive W1',exact:true}).click();
          await weekly.getByText(/PostgreSQL vérifié/).waitFor({state:'visible'});
          assert.equal(await page.getByRole('button',{name:'Qualifier ma stratégie (Walk-Forward)',exact:true}).count(),0);
          assert.ok(weeklyRequests.some(x=>x.post));
          await page.screenshot({path:out+'/'+name+'-weekly-archive.png',fullPage:true});
          await page.locator('#wf-provider').selectOption('deriv');
          await weekly.waitFor({state:'detached'});
          assert.equal(await tf.locator('option[value="1w"]').count(),0);
          await symbols.locator('option[value="deriv|R_75"]').waitFor({state:'attached'});
          await symbols.selectOption('deriv|R_75');
          await tf.selectOption('1w');
          const derived=page.getByRole('region',{name:'Observation hebdomadaire Deriv W1 dérivé'});
          await derived.getByTestId('weekly-evidence').waitFor({state:'visible'});
          await derived.getByRole('button',{name:'Synchroniser l’archive W1',exact:true}).click();
          await derived.getByText(/PostgreSQL vérifié/).waitFor({state:'visible'});
          await derived.getByText(/7 D1 natives et 7 jours calendaires attestés/).waitFor({state:'visible'});
          assert.equal(await page.getByRole('button',{name:'Qualifier ma stratégie (Walk-Forward)',exact:true}).count(),0);
          await page.screenshot({path:out+'/'+name+'-deriv-weekly-archive.png',fullPage:true});
          await symbols.locator('option[value="deriv|frxXAUUSD"]').waitFor({state:'attached'});
          await symbols.selectOption('deriv|frxXAUUSD');
          await derived.waitFor({state:'detached'});
          assert.equal(await tf.locator('option[value="1w"]').count(),0);
          await sections.getByRole('button',{name:'Simulations et outils',exact:true}).click();
          const sessions=page.getByRole('region',{name:'Séances historiques Deriv',exact:true});
          await sessions.waitFor({state:'visible'});
          await sessions.getByRole('combobox',{name:'Instrument',exact:true}).selectOption('frxEURUSD');
          await sessions.getByRole('combobox',{name:'Unité',exact:true}).selectOption('1m');
          await sessions.getByLabel('Début UTC',{exact:true}).fill(boundaryDate);
          await sessions.getByLabel('Fin UTC (date exclue)',{exact:true}).fill('2026-12-25');
          await sessions.getByRole('button',{name:'Lire les archives',exact:true}).click();
          const boundary=sessions.getByRole('region',{name:'Bougies hors séance · diagnostic de borne',exact:true});
          await boundary.getByRole('button',{name:'Examiner la bougie hors séance',exact:true}).waitFor({state:'visible'});
          assert.equal(boundaryRequests.length,0);
          await boundary.getByRole('button',{name:'Examiner la bougie hors séance',exact:true}).click();
          await boundary.getByText('Impression à borne observée',{exact:true}).waitFor({state:'visible'});
          await boundary.getByText('Convention officielle non attestée. Couverture structurelle non établie.',{exact:true}).waitFor({state:'visible'});
          assert.equal(boundaryRequests.length,1);
          await sessions.getByText('Couverture structurelle non établie.',{exact:true}).waitFor({state:'visible'});
          await page.screenshot({path:out+'/'+name+'-session-boundary-proof.png',fullPage:true});
          await boundary.getByRole('button',{name:'Examiner la bougie hors séance',exact:true}).click();
          await boundary.getByText('Impression à borne non prouvée',{exact:true}).waitFor({state:'visible'});
          assert.equal(boundaryRequests.length,2);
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
