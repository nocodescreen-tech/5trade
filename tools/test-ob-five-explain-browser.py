import os
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parent.parent
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE'),args=['--no-sandbox'])
 page=browser.new_page(viewport={'width':390,'height':844})
 errors=[]
 page.on('pageerror',lambda ex:errors.append(str(ex)))
 page.set_content('<!doctype html><meta name="viewport" content="width=device-width"><style>.research-table-wrap{overflow:auto}*{box-sizing:border-box}</style><div id="root"></div>')
 for f in ['frontend/vendor/react.production.min.js','frontend/vendor/react-dom.production.min.js','frontend/src/pages/signals-center-page.js']:
  page.add_script_tag(path=str(root/f))
 page.evaluate("""
 () => {
  const data = {
   '/system/operations':{deliveryMode:'observation'},
   '/market/ob-five-stars':{symbol:'frxXAUUSD',provider:'deriv',tf:'15m',parametresRecherche:{displacementAtr:1.5},
      confirmations:['EMA distincte'],candidats:[{direction:'haussier',etoiles:5,etat:'fresh',zone:{at:42,low:100,high:101},structure:{type:'BOS'},criteres:[{ok:true,label:'OB frais'}]}]},
   '/market/ob-five-stars/replay':{source:'direct',coverage:{M5:{count:300}},resultats:[{ratio:3,breakeven:false,cas:0,resolues:0,ambigues:0,esperanceR:null}],diagnostic:{
      ratioDiagnostic:2,bougiesEvaluees:300,bougiesIgnorees:0,admissiblesAvantSimulation:0,
      etapes:[{etape:'H1',nombre:300,exemples:[{at:1796396400000,raison:'Aucune zone H1 testable sur le retour',tf:'M5',bougies:[{t:1796396100000,o:100,h:103,l:99,c:102}]}]}],
      auditH1:{nbSortiesRefusees:1,exemples:[{at:1796396400000,tf:'H1',direction:'haussier',raison:'Mèche restée dans la zone',meilleurExtreme:99,bordRequis:100,zone:{low:98,high:100},structure:{type:'BOS'},bougies:[{t:1796392800000,o:99,h:104,l:98,c:103}]}]}}},

   '/instruments/actifs':{instruments:[{symbol:'frxXAUUSD',provider:'deriv',tf:'15m',label:'Or test'}]},
   '/strategies/profiles':{profils:[{id:'exemple',titre:'Fiche test',executable:true,timeframesDeclares:{context:['4h'],setup:['1h'],confirmation:['15m'],execution:['5m']}},{id:'draft',titre:'Fiche à compléter',actif:false,executable:false,marches:['symbol:xauusd'],manquants:['Déclenchement à préciser'],nonImplementees:['Critère non traduit']}]},
   '/scan':{dernier:{at:'2026-12-04T15:00:00Z',tfs:['5m'],resultats:[{symbole:'frxXAUUSD',provider:'deriv',tf:'5m',decision:'ATTENTE',strategie:'Fiche test',raison:'Attendre une validation'}]}},
   '/journal-signaux?limite=25':{signaux:[{symbol:'EURUSD',provider:'deriv',resultat:'ambigu',timeframe:'5m',r:null}]},
   '/paper-observations?limit=25':{observations:[{snapshot:{symbol:'R_75',provider:'deriv',strategyId:'recherche'},outcome:{status:'ambiguous_entry_bar'}}]},
   '/signal-publications?limit=25':{publications:[{signal:{symbol:'XAUUSD',provider:'deriv'},channels:{telegram:true},state:'sent'}]},
  };
  window.used=[];
  const api=async path=>{
   window.used.push(path);
   return new Response(JSON.stringify(path.startsWith('/decision?')?{provider:'deriv',atDecision:1796396400000,
    decision:{decision:'ATTENTE',raison:'M15 : preuve manquante',risque:{ok:false}},
    confluencesStrategie:{'strat:exemple':{aligne:false,detail:[{role:'contexte',tf:'4h'},{role:'setup',tf:'1h'},{role:'confirmation',tf:'15m',erreur:'Preuve M15 manquante'}]}}}:data[path.split('?')[0]]||data[path]),{status:200});
  };
  ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(SignalsCenterPage,{api}));
 }
 """)
 page.get_by_text('Attendre une validation').wait_for()
 page.get_by_text('Mode observation · aucune alerte externe').wait_for()
 page.get_by_text('Fiche à compléter · inactive').click()
 page.get_by_text('Marchés déclarés : XAUUSD seulement').wait_for()
 page.get_by_text('Déclenchement à préciser',exact=True).wait_for()
 page.get_by_role('button',name='Diagnostiquer les OB').click()
 page.get_by_text('haussier · 5/5 étoiles · fraîche',exact=True).wait_for()
 page.get_by_label('Coût aller-retour (prix)').fill('0.1')
 page.get_by_label('Marge du stop (prix)').fill('0.2')
 page.get_by_role('button',name='Comparer en simulation').click()
 page.get_by_text('Bougies du fournisseur : M5 : 300',exact=True).wait_for()
 page.get_by_text('Livrée',exact=True).wait_for()
 page.get_by_text('ambiguous_entry_bar').wait_for()
 page.get_by_text('Pourquoi le moteur a dit non',exact=True).wait_for()
 page.get_by_text('Cassures H1 sans sortie complète : 1',exact=True).wait_for()
 page.get_by_role('img',name='Bougies H1 clôturées au moment de la décision').wait_for()
 page.get_by_text('Zone H1 : 300',exact=True).click()
 page.get_by_role('img',name='Bougies M5 clôturées au moment de la décision').wait_for()
 page.get_by_label('Stratégie',exact=True).select_option('exemple')
 assert page.get_by_label('Unité de déclenchement').input_value()=='5m'
 page.get_by_role('button',name='Analyser maintenant').click()
 page.get_by_text('Preuve M15 manquante',exact=True).wait_for()
 assert any('tf=5m' in s and 'provider=deriv' in s and 'strategies=exemple' in s for s in page.evaluate('window.used'))
 assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth')
 page.set_viewport_size({'width':1440,'height':900})
 assert page.get_by_text('Historique des signaux notifiés',exact=True).is_visible()
 assert not errors,errors
 print('5TRADE UI smoke: fixture scan/read-only histories, live payload, open pipeline, desktop/mobile PASS')
 page.set_viewport_size({'width':1280,'height':900})
 assert page.get_by_role('img',name='Bougies H1 clôturées au moment de la décision').is_visible()
 assert not errors,errors
 browser.close()
