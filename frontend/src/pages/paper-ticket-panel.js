'use strict';
(function(global){
 const path='/backtest/paper-ticket';
 const date=new Intl.DateTimeFormat('fr-CD',{dateStyle:'short',timeStyle:'short',timeZone:'Africa/Kinshasa'});
 function PaperTicketPanel({api,symbol,tf,provider}){
  const {createElement:e,useState,useRef,useEffect}=global.React;
  const [closes,setCloses]=useState([]),[decision,setDecision]=useState(''),[error,setError]=useState(''),[result,setResult]=useState(null),[busy,setBusy]=useState(false);
  const [source,setSource]=useState('direct'),[history,setHistory]=useState(null);
  const [windowId,setWindowId]=useState('');
  const [form,setForm]=useState({side:'BUY',size:'',stopDistance:'',targetDistance:'',cost:''});
  const current=useRef(0);
  useEffect(()=>()=>{current.current++;},[]);
  const wrap=async work=>{
   if(busy)return;
   const id=++current.current;
   setBusy(true);setResult(null);setError('');
   const active=()=>id===current.current;
   try{await work(active);}catch(ex){if(active())setError(ex.message||'Ticket indisponible.');}
   finally{if(active())setBusy(false);}
  };
  const clearWindow=()=>{setCloses([]);setDecision('');setWindowId('');setHistory(null);};
  const getCloses=()=>wrap(async active=>{
   clearWindow();
   const r=await api(path+'?'+new URLSearchParams({symbol,tf,provider,source})),d=await r.json();
   if(!r.ok||!d.success||!Array.isArray(d.clotures))throw Error(d.error||'Clôtures indisponibles.');
   if(!d.clotures.length)throw Error('Aucune clôture utilisable dans cette fenêtre.');
   if(d.historique?.source!==source||typeof d.windowId!=='string'||!d.windowId)throw Error('Fenêtre de simulation indisponible. Recharge les clôtures.');
   if(active()){setHistory(d.historique);setWindowId(d.windowId);setCloses(d.clotures);setDecision(String(d.clotures[0]));}
  });
  const run=event=>{event.preventDefault();if(!windowId||!decision||Object.entries(form).some(([k,v])=>k!=='side'&&(!v.trim()||!Number.isFinite(+v))))return;
   return wrap(async active=>{
    const b={symbol,tf,provider,source,windowId,decisionAt:Number(decision),side:form.side,size:Number(form.size),stopDistance:Number(form.stopDistance),targetDistance:Number(form.targetDistance),cost:Number(form.cost)};
    const r=await api(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}),d=await r.json();
    if(active()&&d.code==='PAPER_WINDOW_UNAVAILABLE')clearWindow();
    if(!r.ok||!d.success)throw Error(d.error||'Simulation refusée.');
    if(d.instrument?.symbol!==symbol||d.instrument.provider!==provider||d.instrument.tf!==tf||d.historique?.source!==source||d.ordreCourtier!==false)
      throw Error('Réponse hors du périmètre du ticket.');
    if(active())setResult(d);
   });
  };
  const field=(label,key,min)=>e('label',{key},label,e('input',{className:'fld',type:'number',min,max:1e6,step:'any',required:true,value:form[key],
    onChange:ev=>{setResult(null);setError('');setForm(x=>({...x,[key]:ev.target.value}));}}));
  return e('section',{className:'panel',style:{padding:18},'aria-label':'Ticket d’ordre papier'},
    e('h3',null,'Ticket d’ordre papier'),
    e('p',null,'Simulation sur le passé : '+[symbol,provider,tf].filter(Boolean).join(' · ')+'. Aucun ordre broker ni envoi.'),
    e('label',null,'Source du ticket papier',e('select',{className:'fld',value:source,disabled:busy,onChange:ev=>{clearWindow();setResult(null);setError('');setSource(ev.target.value);}},
      e('option',{value:'direct'},'Historique récent du fournisseur'),
      e('option',{value:'archive'},'Archives vérifiées du même fournisseur'))),
    history&&e('p',{className:'research-muted'},(history.source==='archive'?'Archives vérifiées':'Historique récent')+' · '+history.bougies+' bougies · du '+date.format(history.du)+' au '+date.format(history.au)+' (Kinshasa).'),
    e('button',{type:'button',className:'btn ghost sm',disabled:busy||!symbol||!provider,onClick:getCloses},'Charger les clôtures'),
    closes.length>0&&e('form',{onSubmit:run},
      e('fieldset',{disabled:busy,style:{border:0,padding:0,display:'flex',alignItems:'end',flexWrap:'wrap',gap:10}},
        e('legend',null,'Simuler l’entrée à l’ouverture après la clôture choisie'),
        e('label',null,'Clôture de départ · Kinshasa',e('select',{className:'fld',value:decision,onChange:ev=>{setDecision(ev.target.value);setResult(null);}},
          ...closes.map(t=>e('option',{key:t,value:String(t)},date.format(t))))),
        e('label',null,'Sens papier',e('select',{className:'fld',value:form.side,onChange:ev=>{setResult(null);setForm(x=>({...x,side:ev.target.value}));}},
          e('option',{value:'BUY'},'Achat simulé'),e('option',{value:'SELL'},'Vente simulée'))),
        field('Quantité simulée','size','0.00000001'),field('Distance stop (prix)','stopDistance','0.00000001'),
        field('Distance objectif (prix)','targetDistance','0.00000001'),field('Coût aller-retour estimé (prix)','cost',0),
        e('button',{type:'submit',className:'btn primary'},'Rejouer le ticket'))),
    error&&e('p',{role:'alert',className:'research-error'},error),
    result&&e('div',{role:'status'},
      e('b',null,({cloture:'Simulation clôturée',indetermine:'Issue indéterminée',non_execute:'Entrée non simulée',non_cloture:'Simulation non clôturée'})[result.statut]),
      e('p',null,result.motif),
      result.horsGrille>0&&e('p',null,result.horsGrille+' bougie(s) Deriv hors grille écartée(s).'),
      Number.isFinite(result.entree)&&e('p',null,'Entrée : '+result.entree+' · Stop : '+result.stop+' · Objectif : '+result.objectif),
      Number.isFinite(result.resultatNet)&&e('p',null,'Résultat net simulé : '+result.resultatNet.toFixed(4)+' unités de prix × quantité.')),
    e('p',{className:'research-muted'},'Les prix et coûts sont des hypothèses de simulation. En cas de double touche, le stop est retenu. Ce ticket n’est pas le compte démo Deriv.'));
 }
 global.PaperTicketPanel=PaperTicketPanel;
})(typeof window!=='undefined'?window:globalThis);
