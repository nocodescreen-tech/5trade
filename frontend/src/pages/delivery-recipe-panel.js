(function(global){
  'use strict';
  const e=React.createElement;
  const TITLE='[TEST] 5trade — recette technique Telegram et email';
  const TEXT='Vérification des canaux configurés. Aucun signal de marché ni ordre.';
  function DeliveryRecipePanel({api,configured}){
    const [confirmed,setConfirmed]=React.useState(false);
    const [busy,setBusy]=React.useState('');
    const [report,setReport]=React.useState(null);
    const [error,setError]=React.useState('');
    const lock=React.useRef(false);
    async function load(send){
      if(lock.current||(send&&(!configured||!confirmed)))return;
      lock.current=true;
      setConfirmed(false);setBusy(send?'sending':'reading');setError('');setReport(null);
      try{
        const response=await api('/alerts/test-chain',send?{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({confirmation:'TEST_TELEGRAM_EMAIL'})}:{method:'GET'});
        const data=await response.json();
        if(data?.testId&&data.testOnly===true&&data.signalRecorded===false&&data.ordersExecuted===false)setReport(data);
        if(!response.ok||data.success!==true)throw Error(data.error||'Recette non confirmée');
      }catch(err){setError(String(err.message||'Recette non confirmée')+' Aucun renvoi automatique.');}
      finally{setBusy('');lock.current=false;}
    }
    const status=channel=>channel?.providerAccepted===true?'Accepté par le service, réception non confirmée':'Acceptation non confirmée';
    return e('section',{className:'panel workspace-section',style:{padding:18},'aria-label':'Recette technique de livraison','aria-busy':!!busy},
      e('h2',null,'Recette de livraison · [TEST]'),
      e('p',{className:'workspace-muted'},'Vérifie les deux canaux configurés sans modifier les alertes automatiques ni écrire dans le Journal de trading.'),
      e('blockquote',null,e('strong',null,TITLE),e('p',null,TEXT),e('small',null,'Référence : générée à l’envoi et identique sur les deux messages.')),
      !configured&&e('p',{className:'workspace-muted'},'Enregistre les réglages Telegram et email avant la recette.'),
      e('label',null,e('input',{type:'checkbox',checked:confirmed,disabled:!!busy||!configured,onChange:ev=>setConfirmed(ev.target.checked)}),
        ' Je confirme l’envoi de ces deux messages [TEST] aux destinations configurées.'),
      e('div',{style:{display:'flex',gap:8,flexWrap:'wrap',marginTop:12}},
        e('button',{type:'button',className:'btn ok',disabled:!!busy||!configured||!confirmed,onClick:()=>load(true)},busy==='sending'?'Envoi des [TEST]…':'Envoyer les deux [TEST]'),
        e('button',{type:'button',className:'btn ghost',disabled:!!busy,onClick:()=>load(false)},busy==='reading'?'Lecture…':'Relire la dernière recette')),
      !!error&&e('p',{role:'alert'},error),
      !!report&&e('div',{role:'status',style:{overflowWrap:'anywhere',marginTop:12}},
        e('strong',null,'Référence : '+report.testId),
        e('p',null,report.state==='uncertain'?'Tentative incertaine, ne relance pas automatiquement.':report.state==='running'?'Tentative en cours.':'Résultats techniques enregistrés.'),
        e('ul',null,e('li',null,'Telegram : '+status(report.channels?.telegram)),e('li',null,'Email : '+status(report.channels?.email))),
        e('p',null,'Vérifie cette référence dans ton chat Telegram et ta boîte Gmail. L’acceptation par un service ne prouve pas la réception.'))
    );
  }
  global.DeliveryRecipePanel=DeliveryRecipePanel;
})(typeof window==='undefined'?globalThis:window);
