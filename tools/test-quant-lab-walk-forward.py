import os
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parent.parent
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE'), args=['--no-sandbox'])
    for width in [390, 1280]:
        page = browser.new_page(viewport={'width': width, 'height': 860})
        errors = []
        page.on('pageerror', lambda ex: errors.append(str(ex)))
        page.set_content('<!doctype html><meta name="viewport" content="width=device-width"><div id="root"></div>')
        for name in ['frontend/vendor/react.production.min.js','frontend/vendor/react-dom.production.min.js','frontend/src/pages/quant-lab-page.js']:
            page.add_script_tag(path=str(root / name))
        page.evaluate("""() => {
          window.posts=[];
          let costsChecks=0;
          const api=async(path, options)=>{
            if(path.startsWith('/backtest/walk-forward/candidates?')){
              const args=new URLSearchParams(path.split('?')[1]);
              const fixture=[{id:'trend',titre:'Brouillon de tendance',eligible:false,motif:'stratégie désactivée · moteur de règles explicite requis'}];
              if(args.get('tf')==='5m')fixture.push({id:'good',titre:'Fiche testable',eligible:true});
              return new Response(JSON.stringify({candidats:fixture,blocage:costsChecks++===0?{code:'WALK_FORWARD_COSTS_REQUIRED',message:'Coûts non configurés pour frxXAUUSD.'}:null}));
            }
            if(path==='/backtest/walk-forward'){
              const input=JSON.parse(options.body);window.posts.push(input);
              return new Response(JSON.stringify({instrument:{symbol:input.symbol,timeframe:input.tf}, data:{count:800},
                candidates:[{id:'good',version:'snapshot-non-publie',sha256:'123456789abcdef0'}],outOfSample:{n:0,expectancyR:null},folds:[{reason:'Aucun candidat admissible sur entraînement'}]}));
            }
            return new Response(JSON.stringify({success:true}));
          };
          ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(QuantLabPage,{api}));
        }""")
        chooser = page.get_by_label('Stratégie candidate')
        button = page.get_by_role('button', name='Lancer Walk-Forward')
        page.get_by_text('Fiches non admissibles (1)').wait_for()
        assert chooser.locator('option').count() == 2 and chooser.input_value() == ''
        assert button.is_disabled()
        assert 'Brouillon de tendance' not in chooser.inner_text()
        page.get_by_text('Fiches non admissibles (1)').click()
        page.get_by_text('stratégie désactivée · moteur de règles explicite requis', exact=False).wait_for()
        chooser.select_option('good')
        page.get_by_text('Coûts non configurés pour frxXAUUSD.',exact=False).wait_for()
        assert button.is_disabled() and page.evaluate('window.posts.length')==0
        page.get_by_role('button',name='Revérifier les coûts').click()
        chooser.locator('option',has_text='Fiche testable').wait_for(state='attached')
        chooser.select_option('good')
        button.click()
        page.get_by_text('Espérance non mesurable.', exact=False).wait_for()
        page.get_by_text('Copie figée non publiée (recherche uniquement)', exact=False).wait_for()
        page.get_by_text('Empreinte 123456789abc', exact=False).wait_for()
        req = page.evaluate('window.posts')
        assert len(req) == 1 and req[0]['strategyIds'] == ['good'] and req[0]['source'] == 'live' and req[0]['bougies'] == 800
        page.get_by_label('Timeframe').select_option('15m')
        page.get_by_text('Aucune stratégie testable sur cet instrument', exact=False).wait_for()
        assert button.is_disabled() and chooser.is_disabled()
        assert page.get_by_text('Walk-Forward terminé', exact=False).count() == 0
        assert not errors, errors
        page.close()
    browser.close()
