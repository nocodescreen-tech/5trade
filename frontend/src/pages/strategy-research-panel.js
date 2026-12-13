'use strict';

(function (global) {
  const path='/backtest/research-strategies';
  const date=t=>new Intl.DateTimeFormat('fr-CD',{dateStyle:'short',timeStyle:'short',timeZone:'Africa/Kinshasa'}).format(t);
  const fmt=(v,s='')=>Number.isFinite(v)?v.toFixed(2)+s:'Non mesurable';
  const price=v=>Number.isFinite(v)?new Intl.NumberFormat('fr-CD',{maximumFractionDigits:8}).format(v):'—';
  function StrategyLiveReadings({api,symbol,provider,tf,rows}){
    const {createElement:e,useState,useEffect,useRef}=global.React;
    const expected=new Set(rows.map(row=>row.id));
    const [loading,setLoading]=useState(false),[result,setResult]=useState(null),[error,setError]=useState('');
    const [qa,setQa]=useState(null),[qaError,setQaError]=useState(''),[qaBusy,setQaBusy]=useState(false);
    const qualification=async()=>{
      const run=++current.current;
      setQaBusy(true);setQa(null);setQaError('');
      try{
        const r=await api(path+'/qualification-ema?'+new URLSearchParams({symbol,provider,tf}),{cache:'no-store'});
        const d=await r.json(),v=d.rapport;
        if(!r.ok||!d.success)throw Error(d.error||'Qualification indisponible');
        if(!v||v.symbol!==symbol||v.provider!==provider||v.tf!==tf||v.publication!==false||v.ordres!==false)
          throw Error('Rapport incohérent avec le périmètre demandé');
        if(current.current===run)setQa(v);
      }catch(err){if(current.current===run)setQaError(err.message);}
      finally{if(current.current===run)setQaBusy(false);}
    };
    const current=useRef(0);
    useEffect(()=>()=>{current.current++;},[]);
    const read=async()=>{
      const run=++current.current;
      setLoading(true);setError('');setResult(null);
      try{
        const r=await api(path+'/observation?'+new URLSearchParams({symbol,provider,tf}),{cache:'no-store'});
        const d=await r.json();
        if(!r.ok||d.success!==true)throw Error(d.error||'Flux direct indisponible.');
        if(d.symbol!==symbol||d.provider!==provider||d.tf!==tf||
          d.mode!=='observation_recherche'||!Number.isSafeInteger(d.clotureAt)||d.clotureAt<=0||
          !Array.isArray(d.lectures)||d.lectures.length!==expected.size||new Set(d.lectures.map(x=>x.id)).size!==expected.size||
          d.lectures.some(x=>!expected.has(x.id)||typeof x.titre!=='string'||typeof x.version!=='string'||
              !['detection_haussiere','detection_baissiere','aucun_motif'].includes(x.lecture))||
          d.publication?.envoiEffectue!==false||d.ordres!==false)throw Error('Réponse incohérente avec le flux demandé.');
        if(current.current===run)setResult(d);
      }catch(err){if(current.current===run)setError(err.message||'Flux direct indisponible.');}
      finally{if(current.current===run)setLoading(false);}
    };
    const labels={detection_haussiere:'Motif haussier',detection_baissiere:'Motif baissier',aucun_motif:'Aucun motif'};
    return e('section',{'aria-label':'Lectures sur le marché en direct',style:{marginBlock:14}},
      e('h4',null,'Marché en direct · dernière bougie clôturée'),
      e('p',{className:'research-muted'},'Lecture de toutes les méthodes du catalogue sur les données du fournisseur choisi. Ni backtest, ni signal envoyé, ni ordre. Aucun repli sur le cache ou les archives.'),
      e('button',{type:'button',className:'btn ghost sm',disabled:loading||qaBusy||!symbol||!provider||!expected.size,onClick:read},
        loading?'Lecture du flux…':'Lire la dernière clôture'),
      e('button',{type:'button',className:'btn ghost sm',disabled:loading||qaBusy||!symbol||!provider,onClick:qualification},
        qaBusy?'Vérification en cours…':'Vérifier la règle EMA 9/21'),
      qaError&&e('p',{role:'alert',className:'research-error'},qaError),
      qa&&e('div',{role:'status'},
        e('p',null,(qa.coherenceTechnique?'Concordance technique vérifiée':'Concordance non établie')+' · '+qa.clotures+' clôtures · '+qa.provider),
        e('p',null,'Hors échantillon : '+qa.horsEchantillon.haussiers+' croisements haussiers, '+qa.horsEchantillon.baissiers+' baissiers. '+(qa.fluxFrais?'Dernière clôture fraîche.':'Flux non frais : aucun constat en direct.')),
        e('p',{className:'research-muted'},'Cette vérification ne mesure pas la rentabilité et n’active aucune publication.')),
      error&&e('p',{role:'alert',className:'research-error'},error),
      result&&e('div',{role:'status'},
        e('p',null,symbol+' · '+provider+' · '+tf+' · Clôture à '+date(result.clotureAt)+' (Matadi)'),
        e('ul',null,...result.lectures.map(x=>e('li',{key:x.id},x.titre+' · v'+x.version+' : '+labels[x.lecture])))));
  }
  function StrategyResearchPanel({api,symbol,provider,tf}){
    const {createElement:e,useState,useEffect,useRef}=global.React;
    const [catalog,setCatalog]=useState(null),[catalogError,setCatalogError]=useState(''),[revision,setRevision]=useState(0);
    const [exclus,setExclus]=useState([]),[source,setSource]=useState('direct'),[cost,setCost]=useState(''),[modeSortie,setModeSortie]=useState('tp1_tp2');
    const [busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState(null);
    const current=useRef(0);
    useEffect(()=>{
      let alive=true;
      api(path).then(async r=>{
        const d=await r.json();
        if(!r.ok||!Array.isArray(d.strategies))throw Error(d.error||'Catalogue indisponible.');
        if(alive){setCatalog(d);setCatalogError('');}
      }).catch(err=>{if(alive)setCatalogError(err.message||'Catalogue indisponible.');});
      return ()=>{alive=false;current.current++;};
    },[api,revision]);
    useEffect(()=>{current.current++;setResult(null);setError('');setBusy(false);},[symbol,provider,tf]);
    const rows=catalog?.strategies||[];
    const ids=rows.filter(x=>!exclus.includes(x.id)).map(x=>x.id);
    const valid=!!symbol&&!!provider&&catalog?.unites?.includes(tf)&&ids.length>0&&cost.trim()!==''&&
      Number.isFinite(Number(cost))&&Number(cost)>=0&&Number(cost)<=1e6;
    const reset=()=>{setError('');setResult(null);};
    const run=async ev=>{
      ev.preventDefault();if(!valid||busy)return;
      const id=++current.current;reset();setBusy(true);
      try{
        const r=await api(path,{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({symbol,provider,tf,source,strategyIds:ids,coutPrix:Number(cost),modeSortie})});
        const d=await r.json();
        if(!r.ok||d.success!==true)throw Error(d.error||'Simulation indisponible.');
        if(d.symbol!==symbol||d.provider!==provider||d.tf!==tf||d.source!==source||d.modeSortie!==modeSortie||
          !Array.isArray(d.resultats)||d.resultats.length!==ids.length||
          new Set(d.resultats.map(x=>x.id)).size!==ids.length||d.resultats.some(x=>!ids.includes(x.id)))
          throw Error('Résultat incohérent avec la demande.');
        if(id===current.current)setResult(d);
      }catch(err){if(id===current.current)setError(err.message||'Simulation indisponible.');}
      finally{if(id===current.current)setBusy(false);}
    };
    const name=id=>rows.find(x=>x.id===id)?.titre||id;
    return e('section',{className:'panel',style:{padding:18,minWidth:0},'aria-label':'Stratégies de recherche'},
      e('h3',null,'Stratégies · marché en direct et backtests'),
      e('p',null,symbol?[symbol,provider,tf].join(' · '):'Choisis d’abord un instrument actif et son fournisseur.'),
      e('p',{className:'research-muted'},'Ces stratégies se testent séparément des fiches importées. Aucun signal, ordre, classement automatique ni activation en direct.'),
      e(StrategyLiveReadings,{key:JSON.stringify([symbol,provider,tf]),api,symbol,provider,tf,rows}),
      catalogError&&e('div',{role:'alert'},e('p',{className:'research-error'},catalogError),
        e('button',{type:'button',className:'btn ghost sm',onClick:()=>{setCatalogError('');setRevision(x=>x+1);}},'Réessayer')),
      !catalog&&!catalogError&&e('p',{role:'status',className:'research-muted'},'Chargement du catalogue…'),
      catalog&&e('form',{onSubmit:run},
        e('fieldset',{disabled:busy,style:{border:0,padding:0,margin:0}},
          e('legend',null,'Toutes les stratégies sont sélectionnées par défaut pour le backtest'),
          e('div',{style:{display:'grid',gridTemplateColumns:'repeat(auto-fit, minmax(min(100%,235px),1fr))',gap:8,margin:'10px 0'}},
            ...rows.map(item=>e('label',{key:item.id,style:{display:'flex',alignItems:'start',gap:8,border:'1px solid var(--border)',borderRadius:8,padding:10}},
              e('input',{type:'checkbox',checked:ids.includes(item.id),onChange:ev=>{const on=ev.target.checked;reset();setExclus(prev=>on?prev.filter(x=>x!==item.id):[...new Set([...prev,item.id])]);}}),
              e('span',null,e('strong',null,item.titre),e('br'),e('small',{className:'research-muted'},item.famille+' · v'+item.version+' · '+(ids.includes(item.id)?'Sélectionnée pour le test':'Non sélectionnée')),e('br'),item.regle)))),
          e('div',{style:{display:'flex',gap:10,alignItems:'end',flexWrap:'wrap'}},
            e('button',{type:'button',className:'btn ghost sm',onClick:()=>{reset();setExclus([]);}},'Tout sélectionner'),
            e('label',null,'Source des stratégies',e('select',{className:'fld',value:source,onChange:ev=>{reset();setSource(ev.target.value);}},
              e('option',{value:'direct'},'Historique récent du fournisseur'),e('option',{value:'archive'},'Archives vérifiées'))),
            e('label',null,'Sorties simulées',e('select',{className:'fld',value:modeSortie,onChange:ev=>{reset();setModeSortie(ev.target.value);}},
              e('option',{value:'tp1_tp2'},'TP1 et TP2 · moitié chacun'),e('option',{value:'unique'},'Objectif unique'))),
            e('label',null,'Coût aller-retour estimé (prix)',e('input',{className:'fld',type:'number',min:0,max:1000000,step:'any',required:true,value:cost,onChange:ev=>{reset();setCost(ev.target.value);}})),
            e('button',{type:'submit',className:'btn primary',disabled:!valid||busy},busy?'Simulation en cours…':'Tester la sélection'))),
        e('p',{className:'research-muted'},'Coût à saisir en unités de prix (frais + spread + slippage estimés). Décision à la clôture, entrée simulée à l’ouverture suivante, stop à 1,5 ATR(14), TP1 net 1R et TP2 net 2R (ou objectif unique net 2R), durée maximale 24 bougies.')),
      error&&e('p',{role:'alert',className:'research-error'},error),
      result&&e('div',{role:'status',style:{marginTop:12}},
        e('p',null,result.historique.count+' bougies · '+date(result.historique.from)+' à '+date(result.historique.to)+' · Kinshasa / Matadi'),
        e('p',{className:'research-muted'},'Comparaison historique à paramètres fixes, non Walk-forward. Les coûts saisis ne sont pas mesurés.'),
        e('details',null,e('summary',null,'Données du test'),
          e('p',null,'Source : '+(result.source==='archive'?'archives vérifiées':'historique récent du fournisseur')+' · Coût aller-retour : '+result.coutPrix),
          result.historique.horsGrille>0&&e('p',null,result.historique.horsGrille+' bougie(s) Deriv hors grille écartée(s).'),
          e('p',null,'Empreinte des bougies : ',e('code',{style:{overflowWrap:'anywhere'}},result.historique.sha256))),
        e('div',{className:'research-table-wrap',style:{maxWidth:'100%',overflowX:'auto'}},
          e('table',{className:'research-table'},
            e('thead',null,e('tr',null,...['Stratégie','Clôtures','Net','Moyenne','Max. drawdown','Profit factor'].map(v=>e('th',{key:v,scope:'col'},v)))),
            e('tbody',null,...result.resultats.map(x=>e('tr',{key:x.id},
              ...[name(x.id),x.clotures,fmt(x.metriques.netR,' R'),fmt(x.metriques.esperanceR,' R'),fmt(x.metriques.drawdownR,' R'),fmt(x.metriques.profitFactor)].map((v,i)=>e('td',{key:i},v))))))),
        ...result.resultats.map(x=>e('details',{key:x.id},
          e('summary',null,name(x.id)+' · '+x.signaux+' détection(s)'),
          e('p',{className:'research-muted'},'Exécution vérifiée sur cette fenêtre. Rentabilité non démontrée.'),
          e('p',null,x.suspens+' non clôturé(s) ou en attente · '+x.gapEntrees+' entrée(s) et '+x.gapPositions+' position(s) exclues pour discontinuité · '+x.stopsAmbigus+' bougie(s) stop et objectif, comptée(s) au stop · '+x.plansRefuses+' niveau(x) invalide(s).'),
          x.trades?.length>0&&e('ul',null,...x.trades.slice(-10).reverse().map(t=>e('li',{key:t.entreeAt},
            date(t.entreeAt)+' · '+t.direction+' simulé · '+t.motif.replace(/_/g,' ')+' · '+fmt(t.netR,' R'),
            Number.isFinite(t.tp2)&&Array.isArray(t.executions)&&e('small',{style:{display:'block'}},
              'Entrée '+price(t.entree)+' · SL '+price(t.stop)+' · TP1 '+price(t.tp1)+' · TP2 '+price(t.tp2)+' · Sorties : '+t.executions.map(j=>j.niveau+' ('+Math.round(j.part*100)+' %)').join(', ')))))))));
  }
  function StrategyResearchLibrary({api}){
    const {createElement:e,useState,useEffect}=global.React;
    const [list,setList]=useState(null),[error,setError]=useState(''),[revision,refresh]=useState(0);
    const [scope,setScope]=useState(''),[tf,setTf]=useState('5m');
    const key=x=>JSON.stringify([x.symbol,x.provider]);
    useEffect(()=>{
      let alive=true;
      api('/instruments/actifs').then(async r=>{
        const d=await r.json();
        if(!r.ok||!Array.isArray(d.instruments))throw Error('Liste des instruments indisponible.');
        if(alive){
          const items=d.instruments.filter(x=>x?.actif!==false&&typeof x?.symbol==='string'&&x.symbol&&typeof x.provider==='string'&&x.provider);
          setList([...new Map(items.map(x=>[key(x),x])).values()]);setError('');
        }
      }).catch(err=>{if(alive){setList([]);setError(err.message||'Liste des instruments indisponible.');}});
      return ()=>{alive=false;};
    },[api,revision]);
    const selected=list?.find(x=>key(x)===scope)||list?.find(x=>x.symbol==='frxXAUUSD'&&x.provider==='deriv')||list?.[0];
    return e('div',{style:{display:'grid',gap:8,marginBottom:20}},
      e('div',{style:{display:'flex',alignItems:'end',flexWrap:'wrap',gap:10}},
        e('label',null,'Instrument',e('select',{className:'fld',value:selected?key(selected):'',disabled:!selected,
          onChange:ev=>setScope(ev.target.value)},...((list?.length?list:[null]).map(x=>x?
            e('option',{key:key(x),value:key(x)},(x.label||x.symbol)+' · '+x.provider):
            e('option',{key:'none',value:''},list?'Aucun instrument actif':'Chargement des instruments…'))))),
        e('label',null,'Unité de temps',e('select',{className:'fld',value:tf,onChange:ev=>setTf(ev.target.value)},
          ...[['5m','M5'],['15m','M15'],['1h','H1'],['4h','H4']].map(([v,label])=>e('option',{key:v,value:v},label)))),
        error&&e('div',{role:'alert'},error,' ',e('button',{type:'button',className:'btn ghost sm',onClick:()=>{setError('');setList(null);refresh(n=>n+1);}},'Réessayer'))),
      e(StrategyResearchPanel,{api,symbol:selected?.symbol,provider:selected?.provider,tf}));
  }
  global.StrategyResearchLibrary=StrategyResearchLibrary;
  global.StrategyResearchPanel=StrategyResearchPanel;
})(typeof window!=='undefined'?window:globalThis);
