import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parent.parent
src=(root/'frontend/build/app.js').read_text()
part=src[src.index('function Strategies('):src.index('function History(')]
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE'),args=['--no-sandbox'])
 for width in (390,1280):
  page=b.new_page(viewport={'width':width,'height':800})
  errors=[];page.on('pageerror',lambda error: errors.append(str(error)))
  page.set_content('<main id="root"></main>')
  for name in ['react.production.min.js','react-dom.production.min.js']:page.add_script_tag(path=str(root/'frontend/vendor'/name))
  page.add_script_tag(content=part)
  page.evaluate("""() => {
   const {useState,useEffect,useMemo}=React;
   Object.assign(window,{useState,useEffect,useMemo,Reveal:({children})=>children,Spinner:()=>null});
   let reads=0;window.writes=0;
   window.api=async (path, opts)=>{if(opts?.method)window.writes++;
    if(++reads===1)return new Response('{ "success":false }',{status:503});
    return new Response(JSON.stringify({success:true,profils:[
      {id:'paused',actif:false,executabilite:'inactive',version:'2',manquants:['stratégie désactivée','marchés non déclarés']},
      {id:'unversioned',actif:true,executabilite:'executable',regles:['R1']},
      {id:'ready',actif:true,executabilite:'executable',version:'1',regles:['R1']},
      {id:'draft',actif:true,executabilite:'incomplete',motif:'marché inconnu dans la fiche'},
    ]}));};
   const strategies=['paused','unversioned','ready','draft','note','unknown'].map(id=>({id,title:id,type:id==='note'?'concept':'strategy',tags:[]}));
   ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Strategies,{strategies,onDelete:()=>{},onSaved:()=>{}}));
  }""")
  expect(page.get_by_text('Impossible de vérifier les profils.',exact=False)).to_be_visible()
  page.get_by_role('button',name='Réessayer',exact=True).click()
  expect(page.get_by_text('Version : 2',exact=True)).to_be_visible()
  states=page.locator('.strategy-state')
  expect(states).to_have_text(['Désactivée','Règles sans version indiquée','Contrat exécutable','À compléter','Documentation','État indisponible'])
  expect(page.get_by_text('tester une copie figée non publiée',exact=False)).to_be_visible()
  expect(page.get_by_text('marchés non déclarés',exact=True)).to_be_visible()
  expect(page.get_by_text('Le profil n’a pas été obtenu.',exact=False)).to_be_visible()
  page.get_by_role('button',name='Désactivée · 1',exact=True).click()
  expect(states).to_have_text(['Désactivée'])
  assert page.evaluate('window.writes')==0 and not errors, errors
  print(width,'px: 6 états, reprise après erreur et filtre vérifiés',flush=True)
  page.close()
 b.close()
