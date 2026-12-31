'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
// Run with Playwright Chromium installed, or set PLAYWRIGHT_MODULE and CHROMIUM_PATH.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(__dirname,'..');
const captures=process.env.PILOTE_CAPTURE_DIR;
const streaming=process.env.PILOTE_TEST_STREAM==='1';
const date='2026-12-19T09:00:00Z';
const msg=(id,role,texte)=>({id,role,texte,creeAt:date,editable:role==='user'});
let threads, n, changed, adds, patchCalls;
function reset(){
  changed=[];adds=[];patchCalls=0;n=0;
  threads=new Map([
    ['a',{id:'a',title:'Scénario initial',updatedAt:'2026-12-19T09:02:00Z',revision:2,commandes:false,messages:[msg('a1','user','Question initiale'),msg('a2','assistant','## Réponse initiale'),msg('a3','user','Suite ancienne'),msg('a4','assistant','Ancienne fin.')]}],
    ['b',{id:'b',title:'Conversation à garder',updatedAt:'2026-12-19T09:01:00Z',revision:0,commandes:false,messages:[msg('b1','assistant','Message préservé.')] }],
    ['legacy',{id:'legacy',title:'Anciennes commandes',updatedAt:date,readOnly:true,commandes:false,messages:[msg('l1','user','Ancien diagnostic')]}]
  ]);
}
const summary=({messages,...d})=>d;
const json=(res,value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
function echanger(req,res,d,publier){
   if(!streaming)return json(res,publier());
   assert.equal(req.headers.accept,'text/event-stream');
   res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache'});
   const event=(type,data)=>res.write('event: '+type+'\ndata: '+JSON.stringify(data)+'\n\n');
   const abort=()=>{clearTimeout(reset);clearTimeout(commit);};
   event('delta',{text:'Aperçu temporaire'});
   const reset=setTimeout(()=>{event('reset',{});event('delta',{text:'Reprise du flux'});},850);
   const commit=setTimeout(()=>{const d2=publier();event('done',{...d2,texte:d.messages.at(-1).texte,revision:d.revision});res.end();},1650);
   res.on('close',abort);
}
const server=http.createServer(async(req,res)=>{
 let p=new URL(req.url,'http://127.0.0.1').pathname;
 if(p.startsWith('/api/')){
   if(p==='/api/me')return json(res,{success:true,user:{username:'test',nom:'Test',role:'admin'}});
   if(p==='/api/history')return json(res,{success:true,history:[]});
   if(p==='/api/knowledge')return json(res,{success:true,strategies:[]});
   const [,api,chat,conversations,id,fragment,mid]=p.split('/');
   if(api!=='api'||chat!=='chat'||conversations!=='conversations')return json(res,{success:true,preferences:{theme:'dark'}});
   const body=await new Promise(resolve=>{let s='';req.on('data',c=>s+=c);req.on('end',()=>resolve(s?JSON.parse(s):{}));});
   if(!id&&req.method==='GET')return json(res,{success:true,conversations:[...threads.values()].map(summary)});
   if(!id&&req.method==='POST'){
     const d={id:'new'+(++n),title:'Nouvelle discussion',updatedAt:'2026-12-19T09:04:00Z',revision:0,commandes:false,messages:[]};
     threads.set(d.id,d);return json(res,{success:true,conversation:summary(d)});
   }
   const d=threads.get(id);if(!d)return json(res,{error:'Introuvable'},404);
   if(!fragment&&req.method==='GET')return json(res,{success:true,conversation:summary(d),messages:d.messages});
   if(!fragment&&req.method==='DELETE'){changed.push(id);threads.delete(id);return json(res,{success:true});}
   if(fragment==='messages'&&req.method==='PATCH'){
     patchCalls++;const i=d.messages.findIndex(x=>x.id===mid);
     if(i===-1||body.revision!==d.revision)return json(res,{error:'Conflit de version'},409);
     return echanger(req,res,d,()=>{
       d.messages=[...d.messages.slice(0,i),msg(mid,'user',body.message),msg(mid+'-generated','assistant','## Nouvelle réponse\n\n- Sans doublon\n- #Risque intact')];d.revision++;
       return {success:true,conversation:summary(d),messages:d.messages};
     });
   }
   if(fragment==='messages'&&req.method==='POST'){
     if(streaming&&body.message==='Flux interrompu'){
       assert.equal(req.headers.accept,'text/event-stream');
       res.writeHead(200,{'Content-Type':'text/event-stream'});
       return res.end('event: delta\ndata: {"text":"Texte non enregistré"}\n\n');
     }
     adds.push(id);
     if(body.revision!==d.revision)return json(res,{error:'Conflit de version'},409);
     return echanger(req,res,d,()=>{
       d.messages.push(msg(id+'-user','user',body.message),msg(id+'-ai','assistant','## Réponse enregistrée'));
       d.revision++;return {success:true,conversation:summary(d),messages:d.messages};
     });
   }
   return json(res,{error:'Méthode inattendue'},400);
 }
 if(p==='/ai')p='/index.html';
 const file=path.join(root,p);
 const ext=path.extname(file);
 res.setHeader('Content-Type',({'.js':'application/javascript','.css':'text/css','.html':'text/html; charset=utf-8','.svg':'image/svg+xml'})[ext]||'application/octet-stream');
 if(!fs.existsSync(file)){res.statusCode=404;return res.end();}
 if(ext!=='.html')return fs.createReadStream(file).pipe(res);
 let html=fs.readFileSync(file,'utf8').replace(/<link[^>]+https:\/\/fonts\.googleapis\.com[^>]*>/g,'').replace(/https:\/\/(?:unpkg\.com|cdn\.jsdelivr\.net)\/[^'"]+/g,'/lightweight-charts.js');
 return res.end(html);
});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true});
 try{
  for(const width of [390,1280]){
   reset();
   const mobile=width===390;
   const page=await browser.newPage({viewport:{width,height:844},isMobile:mobile,hasTouch:mobile,deviceScaleFactor:1});
   page.setDefaultTimeout(10000);
   await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
   await page.goto(origin+'/ai',{waitUntil:'domcontentloaded'});
   await page.getByText('Question initiale',{exact:true}).waitFor();
   await page.getByRole('link',{name:'Mode commandes',exact:true}).waitFor();
   const history=page.getByRole('complementary',{name:'Historique des conversations'});
   assert.equal(await history.isVisible(),!mobile);
   const open=async()=>{if(mobile&&!(await history.isVisible()))await page.getByRole('button',{name:'Historique',exact:true}).click();};
   const composer=page.getByRole('textbox',{name:'Message au pilote IA'});
   const verifierCompositeur=async()=>{
     await page.waitForFunction(()=>{
       const box=document.querySelector('textarea[aria-label="Message au pilote IA"]')?.getBoundingClientRect();
       const nav=document.querySelector('.mobile-nav')?.getBoundingClientRect();
       return box&&nav&&box.height>=40&&box.top>0&&box.bottom<=nav.top-2;
     });
   };
   if(mobile){
     await verifierCompositeur();
     await open();await verifierCompositeur();
     await page.getByRole('button',{name:'Fermer l’historique'}).click();
     await page.setViewportSize({width,height:610});
     await verifierCompositeur();
     await page.setViewportSize({width,height:844});
     await verifierCompositeur();
   }
   await composer.fill('brouillon à préserver');
   await open();await page.getByRole('button',{name:'Conversation à garder',exact:true}).click();
   await page.getByText('Message préservé.').waitFor();
   await open();await page.getByRole('button',{name:'Scénario initial',exact:true}).click();
   await page.getByText('Question initiale',{exact:true}).waitFor();
   assert.equal(await composer.inputValue(),'brouillon à préserver');
   // Recherche de conversation (réconciliation #219 → #220) : le filtre local
   // par titre isole le fil cherché sans requête serveur, reste insensible à
   // la casse, et annonce honnêtement l'absence de résultat.
   await open();
   const recherche=page.getByRole('searchbox',{name:'Rechercher une conversation'});
   await recherche.fill('garder');
   assert.equal(await page.getByRole('button',{name:'Scénario initial',exact:true}).count(),0,'la recherche masque les fils non correspondants');
   await page.getByRole('button',{name:'Conversation à garder',exact:true}).click();
   await page.getByText('Message préservé.').waitFor();
   await open();
   await recherche.fill('zzz-inexistant');
   assert.equal(await page.getByRole('button',{name:'Conversation à garder',exact:true}).count(),0,'aucun fil ne correspond à zzz-inexistant');
   assert.equal(await page.getByRole('button',{name:'Scénario initial',exact:true}).count(),0);
   await page.getByText('Aucune conversation ne correspond').waitFor();
   await recherche.fill('scénario');
   assert.equal(await page.getByRole('button',{name:'Conversation à garder',exact:true}).count(),0,'le filtre est insensible à la casse');
   await page.getByRole('button',{name:'Scénario initial',exact:true}).click();
   await page.getByText('Question initiale',{exact:true}).waitFor();
   assert.equal(await composer.inputValue(),'brouillon à préserver');
   await page.getByRole('button',{name:'Modifier ce message'}).first().click();
   const edit=page.getByRole('textbox',{name:'Modifier le message'});
   await edit.fill('Question corrigée');
   page.once('dialog',async d=>{assert.match(d.message(),/ni rejouées ni annulées/);await d.dismiss();});
   await page.getByRole('button',{name:'Modifier et renvoyer'}).click();
   assert.equal(patchCalls,0);
   page.once('dialog',async d=>d.accept());
   await page.getByRole('button',{name:'Modifier et renvoyer'}).click();
   if(streaming){
     await page.getByText('Aperçu temporaire',{exact:true}).waitFor();
     assert.equal(await page.getByText('Suite ancienne',{exact:true}).count(),1,'aucune mutation avant l’engagement');
     await page.getByText('Reprise du flux',{exact:true}).waitFor();
     assert.equal(await page.getByText('Aperçu temporaire',{exact:true}).count(),0);
   }
   await page.getByRole('heading',{name:'Nouvelle réponse'}).waitFor();
   assert.equal(await page.getByText('Reprise du flux',{exact:true}).count(),0);
   assert.equal(await page.getByText('Question corrigée',{exact:true}).count(),1);
   assert.equal(await page.getByText('Suite ancienne',{exact:true}).count(),0);
   assert.equal(await page.getByText('#Risque intact',{exact:true}).count(),1);
   assert.equal(patchCalls,1);assert.equal(adds.length,0);
   await page.getByRole('button',{name:'Nouvelle conversation'}).click();
   await page.getByRole('heading',{name:'Comment puis-je vous aider ?'}).waitFor();
   await composer.fill('Nouveau message');
   const oldScroll=await page.evaluate(()=>window.scrollY);
   await page.getByRole('button',{name:'Envoyer',exact:true}).click();
   if(streaming)await page.getByText('Aperçu temporaire',{exact:true}).waitFor();
   await page.getByRole('heading',{name:'Réponse enregistrée'}).waitFor();
   assert.equal(await page.getByText('Aperçu temporaire',{exact:true}).count(),0);
   if(mobile){await verifierCompositeur();assert.equal(await page.evaluate(()=>window.scrollY),oldScroll);}
   assert.deepEqual(adds,['new1']);
   if(streaming){
     await composer.fill('Flux interrompu');
     await page.getByRole('button',{name:'Envoyer',exact:true}).click();
     await page.getByText(/Flux de réponse interrompu/).waitFor();
     assert.equal(await composer.inputValue(),'Flux interrompu');
     assert.equal(await page.getByText('Texte non enregistré',{exact:true}).count(),0);
     assert.equal(await page.getByRole('heading',{name:'Réponse enregistrée'}).count(),1);
     assert.equal(threads.get('new1').messages.length,2);
   }
   await open();page.once('dialog',async d=>{assert.match(d.message(),/Nouvelle discussion/);await d.accept();});
   await page.getByRole('button',{name:'Supprimer Nouvelle discussion'}).click();
   await page.getByRole('button',{name:'Supprimer Nouvelle discussion'}).waitFor({state:'hidden'});
   assert.deepEqual(changed,['new1']);assert.equal(threads.has('b'),true);
   await open();await page.getByRole('button',{name:'Anciennes commandes',exact:true}).click();
   await page.getByText('Ancien diagnostic',{exact:true}).waitFor();
   assert.equal(await page.getByRole('button',{name:'Modifier ce message'}).count(),0);
   assert.equal(await composer.count(),0);
   await open();await page.getByRole('button',{name:'Scénario initial',exact:true}).click();
   await page.getByRole('heading',{name:'Nouvelle réponse'}).waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   if(captures){
     if(mobile)await page.screenshot({path:path.join(captures,'5trade-pilote-threads-390-ferme.png')});
     if(mobile){await open();await verifierCompositeur();}
     await page.screenshot({path:path.join(captures,'5trade-pilote-threads-'+width+'.png')});
   }
   console.log(width+'px : historique, brouillon, modification sans doublon, création, envoi, suppression ciblée, ancien historique et périmètre de commandes OK');
   await page.close();
  }
 } finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);server.close();process.exitCode=1});
