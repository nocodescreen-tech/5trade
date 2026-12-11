'use strict';

(function (global) {
  const path='/backtest/research-strategies';
  const date=t=>new Intl.DateTimeFormat('fr-CD',{dateStyle:'short',timeStyle:'short',timeZone:'Africa/Kinshasa'}).format(t);
  const fmt=(v,s='')=>Number.isFinite(v)?v.toFixed(2)+s:'Non mesurable';
  function StrategyResearchPanel({api,symbol,provider,tf}){
    const {createElement:e,useState,useEffect,useRef}=global.React;
    const [catalog,setCatalog]=useState(null),[catalogError,setCatalogError]=useState(''),[revision,setRevision]=useState(0);
    const [ids,setIds]=useState(['ema-9-21']),[source,setSource]=useState('direct'),[cost,setCost]=useState('');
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
    const rows=catalog?.strategies||[];
    const valid=!!symbol&&!!provider&&catalog?.unites?.includes(tf)&&ids.length>0&&cost.trim()!==''&&
      Number.isFinite(Number(cost))&&Number(cost)>=0&&Number(cost)<=1e6;
    const reset=()=>{setError('');setResult(null);};
    const run=async ev=>{
      ev.preventDefault();if(!valid||busy)return;
      const id=++current.current;reset();setBusy(true);
      try{
        const r=await api(path,{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({symbol,provider,tf,source,strategyIds:ids,coutPrix:Number(cost)})});
        const d=await r.json();
        if(!r.ok||d.success!==true)throw Error(d.error||'Simulation indisponible.');
        if(d.symbol!==symbol||d.provider!==provider||d.tf!==tf||d.source!==source||
          !Array.isArray(d.resultats)||d.resultats.length!==ids.length||
          new Set(d.resultats.map(x=>x.id)).size!==ids.length||d.resultats.some(x=>!ids.includes(x.id)))
          throw Error('Résultat incohérent avec la demande.');
        if(id===current.current)setResult(d);
      }catch(err){if(id===current.current)setError(err.message||'Simulation indisponible.');}
      finally{if(id===current.current)setBusy(false);}
    };
    const name=id=>rows.find(x=>x.id===id)?.titre||id;
    return e('section',{className:'panel',style:{padding:18,minWidth:0},'aria-label':'Stratégies de recherche'},
      e('h3',null,'Stratégies de recherche · simulation'),
      e('p',null,symbol?[symbol,provider,tf].join(' · '):'Renseigne l’instrument dans le formulaire Walk-forward ci-dessus.'),
      e('p',{className:'research-muted'},'Ces stratégies se testent séparément des fiches importées. Aucun signal, ordre, classement automatique ni activation en direct.'),
      catalogError&&e('div',{role:'alert'},e('p',{className:'research-error'},catalogError),
        e('button',{type:'button',className:'btn ghost sm',onClick:()=>{setCatalogError('');setRevision(x=>x+1);}},'Réessayer')),
      !catalog&&!catalogError&&e('p',{role:'status',className:'research-muted'},'Chargement du catalogue…'),
      catalog&&e('form',{onSubmit:run},
        e('fieldset',{disabled:busy,style:{border:0,padding:0,margin:0}},
          e('legend',null,'Choisis une ou plusieurs stratégies'),
          e('div',{style:{display:'grid',gridTemplateColumns:'repeat(auto-fit, minmax(min(100%,235px),1fr))',gap:8,margin:'10px 0'}},
            ...rows.map(item=>e('label',{key:item.id,style:{display:'flex',alignItems:'start',gap:8,border:'1px solid var(--border)',borderRadius:8,padding:10}},
              e('input',{type:'checkbox',checked:ids.includes(item.id),onChange:ev=>{const on=ev.target.checked;reset();setIds(prev=>on?[...prev,item.id]:prev.filter(x=>x!==item.id));}}),
              e('span',null,e('strong',null,item.titre),e('br'),e('small',{className:'research-muted'},item.famille+' · v'+item.version),e('br'),item.regle)))),
          e('div',{style:{display:'flex',gap:10,alignItems:'end',flexWrap:'wrap'}},
            e('button',{type:'button',className:'btn ghost sm',onClick:()=>{reset();setIds(rows.map(x=>x.id));}},'Tout sélectionner'),
            e('label',null,'Source des stratégies',e('select',{className:'fld',value:source,onChange:ev=>{reset();setSource(ev.target.value);}},
              e('option',{value:'direct'},'Historique récent du fournisseur'),e('option',{value:'archive'},'Archives vérifiées'))),
            e('label',null,'Coût aller-retour estimé (prix)',e('input',{className:'fld',type:'number',min:0,max:1000000,step:'any',required:true,value:cost,onChange:ev=>{reset();setCost(ev.target.value);}})),
            e('button',{type:'submit',className:'btn primary',disabled:!valid||busy},busy?'Simulation en cours…':'Tester la sélection'))),
        e('p',{className:'research-muted'},'Coût à saisir en unités de prix (frais + spread + slippage estimés). Décision à la clôture, entrée simulée à l’ouverture suivante, stop à 1,5 ATR(14), objectif net 2R, durée maximale 24 bougies.')),
      error&&e('p',{role:'alert',className:'research-error'},error),
      result&&e('div',{role:'status',style:{marginTop:12}},
        e('p',null,result.historique.count+' bougies · '+date(result.historique.from)+' à '+date(result.historique.to)+' · Kinshasa / Matadi'),
        e('p',{className:'research-muted'},'Comparaison historique à paramètres fixes, non Walk-forward. Les coûts saisis ne sont pas mesurés.'),
        e('details',null,e('summary',null,'Données du test'),
          e('p',null,'Source : '+(result.source==='archive'?'archives vérifiées':'historique récent du fournisseur')+' · Coût aller-retour : '+result.coutPrix),
          e('p',null,'Empreinte des bougies : ',e('code',{style:{overflowWrap:'anywhere'}},result.historique.sha256))),
        e('div',{className:'research-table-wrap',style:{maxWidth:'100%',overflowX:'auto'}},
          e('table',{className:'research-table'},
            e('thead',null,e('tr',null,...['Stratégie','Clôtures','Net','Moyenne','Max. drawdown','Profit factor'].map(v=>e('th',{key:v,scope:'col'},v)))),
            e('tbody',null,...result.resultats.map(x=>e('tr',{key:x.id},
              ...[name(x.id),x.clotures,fmt(x.metriques.netR,' R'),fmt(x.metriques.esperanceR,' R'),fmt(x.metriques.drawdownR,' R'),fmt(x.metriques.profitFactor)].map((v,i)=>e('td',{key:i},v))))))),
        ...result.resultats.map(x=>e('details',{key:x.id},
          e('summary',null,name(x.id)+' · '+x.signaux+' détection(s)'),
          e('p',null,x.suspens+' non clôturé(s) ou en attente · '+x.gapEntrees+' entrée(s) et '+x.gapPositions+' position(s) exclues pour discontinuité · '+x.stopsAmbigus+' bougie(s) stop et objectif, comptée(s) au stop · '+x.plansRefuses+' niveau(x) invalide(s).'),
          x.trades?.length>0&&e('ul',null,...x.trades.slice(-10).reverse().map(t=>e('li',{key:t.entreeAt},
            date(t.entreeAt)+' · '+t.direction+' simulé · '+t.motif.replace(/_/g,' ')+' · '+fmt(t.netR,' R'))))))));
  }
  global.StrategyResearchPanel=StrategyResearchPanel;
})(typeof window!=='undefined'?window:globalThis);
