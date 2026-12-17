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
  function ImportedResearch({api,symbol,provider}){
    const {createElement:e,useState,useRef}=global.React;
    const [id,setId]=useState(''),[unit,setUnit]=useState(''),[higher,setHigher]=useState(''),[width,setWidth]=useState(''),[side,setSide]=useState('');
    const [busy,setBusy]=useState(false),[state,setState]=useState(null),[error,setError]=useState('');
    const req=useRef(0);
    const definitions={
      'ema-structure':['EMA 9/21 + Structure de marché','Vérifie un croisement clôturé dans le sens de la structure. Le marché, l’unité et la largeur du pivot sont des choix de recherche ; la fiche ne fixe aucun objectif.'],
      ob5:['Retournement et continuation sur OB 5 étoiles','Variante de recherche H4 → H1 → M15 → M5 : premier retour dans le sens H4 sur un OB 5★ frais. Ne teste pas un retournement contre le biais H4. Aucun stop ou objectif n’est inventé.'],
      fractal:['Fractal Trend Strategy','Diagnostic partiel : fractales de Williams confirmées, structure, EMA 50/200, ATR 14 et cassure par clôture. Le retracement, les seuils, les sorties et le ratio net ne sont pas validés.']
    };
    const units=id==='fractal'?['1m','5m','15m']:['5m','15m','1h','4h'];
    const reset=()=>{req.current++;setState(null);setError('');setBusy(false);};
    const select=(label,value,fn,values)=>e('label',null,label,
      e('select',{className:'fld',value,onChange:ev=>{reset();fn(ev.target.value);}},
        e('option',{value:''},'Choisir…'),...values.map(([v,t])=>e('option',{key:v,value:v},t))));
    const run=async ev=>{
      ev.preventDefault();if(busy||!id||!symbol||!provider)return;
      const n=++req.current;
      setBusy(true);setError('');setState(null);
      try{
        const query=new URLSearchParams({symbol,provider,tf:unit,...(id==='fractal'?{higherTf:higher}:id==='ema-structure'?{width,...(side?{side}:{})}:{})});
        const r=await api('/backtest/imported-research/'+id+'?'+query,{cache:'no-store'});
        const d=await r.json();
        if(!r.ok||d.success!==true)throw Error(d.error||'Lecture indisponible.');
        if(d.id!==id||d.symbol!==symbol||d.provider!==provider||d.tf!==(id==='ob5'?'5m':unit)||
          d.publication!==false||d.ordres!==false||d.ficheValidee!==false||
          !Number.isSafeInteger(d.clotureAt)||!d.rapport||
          (id==='fractal'&&d.higherTf!==higher)||(id==='ema-structure'&&(d.width!==Number(width)||d.side!==(side||null))))
           throw Error('Réponse incohérente avec la demande.');
        if(n===req.current)setState(d);
      }catch(err){if(n===req.current)setError(err.message);}
      finally{if(n===req.current)setBusy(false);}
    };
    const r=state?.rapport;
    const history=Array.isArray(state?.historique)?state.historique:[];
    const execution=history.find(x=>x.unite===state.tf);
    const warming=execution?.minimum>execution?.cloturesRetenues;
    const sense=d=>({BUY:'haussier',SELL:'baissier',bullish:'haussière',bearish:'baissière',range:'sans tendance'}[d]||d);
    const reasons={historique_insuffisant:'Historique insuffisant.',historique_incoherent_ou_non_cloture:'Historique incohérent.',clotures_recentes_discontinues:'Clôtures récentes discontinues.',range:'Pas de tendance exploitable.',structure_indeterminee:'Structure indéterminée.',croisement_absent:'Aucun croisement à cette clôture.',croisement_hors_structure:'Croisement opposé à la structure, ignoré.'};
    return e('section',{className:'panel',style:{padding:18},'aria-label':'Vérification des fiches importées'},
      e('h3',null,'Vérification des fiches importées'),
      e('p',{className:'research-muted'},'Teste les règles codées sur le marché choisi ci-dessus. Ne modifie ni la fiche d’origine, ni les alertes, ni les ordres.'),
      e('form',{onSubmit:run,style:{display:'grid',gap:8}},
        select('Fiche à vérifier',id,v=>{setId(v);setUnit('');setHigher('');setWidth('');setSide('');},Object.entries(definitions).map(([k,[label]])=>[k,label])),
        id&&e('p',null,definitions[id][1]),
        id&&id!=='ob5'&&select('Unité d’exécution du diagnostic',unit,v=>{setUnit(v);setHigher('');},units.map(u=>[u,u])),
        id==='ema-structure'&&e('label',null,'Bougies de chaque côté du pivot (1 à 5)',e('input',{className:'fld',type:'number',min:1,max:5,required:true,value:width,
          onChange:ev=>{reset();setWidth(ev.target.value);}})),
        id==='ema-structure'&&select('Position fictive à vérifier (facultatif)',side,setSide,[['BUY','Long simulé'],['SELL','Court simulé']]),
        id==='fractal'&&select('Unité supérieure de confirmation',higher,setHigher,(unit==='15m'?['1h']:['15m','1h']).map(u=>[u,u])),
        e('button',{type:'submit',className:'btn ghost sm',disabled:busy||!id||!symbol||!provider||(id!=='ob5'&&!unit)||(id==='fractal'&&!higher)||(id==='ema-structure'&&!/^[1-5]$/.test(width))},
          busy?'Vérification en cours…':'Vérifier sur la dernière clôture')),
      error&&e('p',{role:'alert',className:'research-error'},error),
      r&&e('div',{role:'status',style:{marginTop:10}},
        e('p',null,[state.symbol,state.provider,state.tf,'Clôture : '+date(state.clotureAt)+' (Matadi)'].join(' · ')),
        id!=='ob5'&&history.length>0&&e('ul',{className:'research-muted','aria-label':'Historique utilisé'},...history.map(x=>
          e('li',{key:x.unite},x.unite+' : '+x.cloturesRetenues+' clôtures consécutives (sur '+x.cloturesDisponibles+' disponibles)'+
            (x.minimum?' · minimum '+x.minimum:'')+(x.ecartAvantFenetre?' · historique coupé à la dernière interruption':'')+
            (x.derniereCloture?' · dernière : '+date(x.derniereCloture)+' (Matadi)':'')))),
        warming&&e('p',null,'Diagnostic incomplet : pas assez de clôtures consécutives. Ce n’est pas un verdict de marché.'),
        id==='ema-structure'&&!warming&&e('p',null,r.invalidation?'Scénario simulé invalidé : '+r.invalidation.motifs.map(m=>m==='croisement_inverse'?'croisement inverse':'perte de la structure directionnelle').join(' et ')+'.':r.entree?'Croisement '+sense(r.entree.direction)+' aligné avec la structure : motif de recherche.':reasons[r.raison]||(state.side?'Aucune invalidation observée sur cette clôture.':'Aucun motif confirmé.')),
        id==='ob5'&&e('p',null,r.statut==='configuration_recherche_confirmee'?'Retour sur OB 5★ confirmé pour ce scénario de recherche.':r.raison||'Configuration non confirmée.'),
        id==='fractal'&&!warming&&e('p',null,r.candidat?'Cassure structurelle '+sense(r.candidat.sens)+' ; règles complètes non évaluées.':r.raison||'Aucune cassure confirmée.'),
        id==='ob5'&&Array.isArray(r.preuve?.criteres)&&e('ul',null,...r.preuve.criteres.map((c,i)=>e('li',{key:i},c.label+' : '+(c.ok?'confirmé':'non confirmé')))),
        id==='fractal'&&r.metrics&&e('p',null,'Structure : '+r.metrics.tendance+' · confirmation : '+r.metrics.confirmation+' · EMA 50 : '+price(r.metrics.ema50)+' · EMA 200 : '+price(r.metrics.ema200)+' · ATR 14 : '+price(r.metrics.atr14)),
        id==='fractal'&&Array.isArray(r.manquants)&&e('ul',null,...r.manquants.map(x=>e('li',{key:x},x))),
        e('p',{className:'research-muted'},'Diagnostic uniquement. Fiche non validée pour publication.')));
  }
  const suivis=Object.freeze([
    {id:'ema',titre:'EMA 9/21 + Structure',marche:'EUR/USD · M15',symbol:'frxEURUSD',tf:'15m',step:900000,
      limites:'Hypothèse testée : croisement EMA et structure dans le même sens. Pas de publication automatique.'},
    {id:'ob5',titre:'OB 5 étoiles',marche:'R_75 · H4 / H1 / M15 / M5',symbol:'R_75',tf:'5m',step:300000,
      limites:'Testé : retour sur zone aligné avec le biais H4. Retournement contre ce biais : non évalué.'}
  ]);
  function lireSuivis(payload,instruments,now){
    const cycle=payload?.dernier, at=Date.parse(cycle?.at), data=cycle?.recherche;
    if(!Number.isFinite(at)||at>now||data?.mode!=='observation_recherche'||
      data.publication!==false||data.ordres!==false)return suivis.map(spec=>({spec,p:null,etat:'absent'}));
    const synth=Array.isArray(data.pilotesSynthetiques)?data.pilotesSynthetiques:[];
    return suivis.map(spec=>{
      const p=spec.id==='ema'?data.piloteImporte:synth.find(x=>x?.diagnostic==='ob5');
      if(p?.mode!=='hypothese_recherche'||p.publication!==false||p.ordres!==false||p.provider!=='deriv'||
        p.symbole!==spec.symbol||p.tf!==spec.tf||typeof p.raison!=='string'||
        !instruments?.some(x=>x.symbol===spec.symbol&&x.provider==='deriv'&&x.actif!==false))
        return {spec,p:null,etat:'absent'};
      const observationValide=Number.isSafeInteger(p.observeAt)&&p.observeAt<=at;
      const recent=observationValide&&Number.isSafeInteger(p.clotureAt)&&p.clotureAt>0&&
        p.clotureAt<=p.observeAt&&p.observeAt-p.clotureAt<spec.step&&now-p.observeAt<1800000;
      return {spec,p,etat:p.statut!=='evalue'?'non_evalue':recent?'evalue':'ancien'};
    });
  }
  function lireReglesEma(spec,p,statut){
    const r=p?.regles;
    if(spec?.id!=='ema'||statut!=='evalue'||r?.version!=='ema-structure-observation-v1')return null;
    const structure={bullish:'haussière',bearish:'baissière',range:'en range',indeterminee:'indéterminée'};
    const croisement={hausse:'haussier',baisse:'baissier',aucun:'aucun'};
    const alignement={confirme:'confirmé',oppose:'opposé',non_confirme:'non confirmé'};
    if(!Object.hasOwn(structure,r.structure)||!Object.hasOwn(croisement,r.croisement)||
      !Object.hasOwn(alignement,r.alignement))return null;
    return ['Structure : '+structure[r.structure], 'Croisement EMA 9/21 : '+croisement[r.croisement],
      'Alignement : '+alignement[r.alignement]];
  }
  function lireBlocages(payload){
    const list=payload?.dernier?.surveillanceFiches;
    if(list?.publication!==false||list.ordres!==false||!Array.isArray(list.fiches))return [];
    return list.fiches.filter(f=>f?.publication===false&&f.classement===false&&typeof f.id==='string'&&
      typeof f.titre==='string'&&Array.isArray(f.manquants)&&f.manquants.some(x=>typeof x==='string'&&x.trim()))
      .map(f=>({...f,manquants:f.manquants.filter(x=>typeof x==='string'&&x.trim())}));
  }
  function lireEtatPlanificateur(snapshot,now){
    if(snapshot?.source!=='planificateur'||!Number.isFinite(now))return null;
    const at=Date.parse(snapshot.dernier?.at);
    const interval=Number.isFinite(snapshot.intervalleMin)&&snapshot.intervalleMin>0
      ?snapshot.intervalleMin*60000:900000;
    const fini=Number.isFinite(at)&&at<=now;
    return {actif:snapshot.actif===true,enCours:snapshot.enCours===true,
      dernierAt:fini?at:null,ancien:fini&&now-at>2*interval,
      erreurs:Array.isArray(snapshot.erreurs)?snapshot.erreurs.filter(x=>typeof x==='string'&&x.trim()):[]};
  }
  function StrategySpecialistStatus({api,instruments}){
    const {createElement:e,useState,useEffect}=global.React;
    const [snapshot,setSnapshot]=useState(null),[etat,setEtat]=useState('loading'),[revision,refresh]=useState(0);
    useEffect(()=>{
      let alive=true;
      api('/scan?source=automatique',{method:'GET',cache:'no-store'}).then(async r=>{
        if(!r.ok)throw Error('Suivi indisponible');
        const d=await r.json();
        if(d?.source!=='planificateur')throw Error('Source automatique non vérifiable');
        if(alive){setSnapshot(d);setEtat('ready');}
      }).catch(()=>{if(alive){setSnapshot(null);setEtat('error');}});
      return ()=>{alive=false;};
    },[api,revision]);
    const blocages=lireBlocages(snapshot),plan=lireEtatPlanificateur(snapshot,Date.now());
    const labels={absent:'Aucun cycle disponible pour cette stratégie',non_evalue:'Non évaluée',evalue:'● Évaluée · recherche uniquement',ancien:'Dernière évaluation ancienne'};
    return e('section',{className:'panel',style:{padding:16},'aria-label':'Suivi des stratégies spécialisées'},
      e('h3',null,'Suivi des stratégies spécialisées'),
      e('p',{className:'research-muted'},'Dernier cycle automatique. La surveillance ne signifie pas qu’un signal est prêt à être envoyé.'),
      etat==='loading'&&e('p',{role:'status'},'Lecture du dernier cycle…'),
      etat==='error'&&e('p',{role:'status'},'Suivi indisponible. Aucun changement appliqué.'),
      etat==='ready'&&plan&&!plan.actif&&e('p',{role:'status'},'Planificateur arrêté.'),
      etat==='ready'&&plan?.enCours&&e('p',{role:'status'},'Cycle serveur en cours.'),
      etat==='ready'&&plan?.dernierAt!=null&&e('p',null,'Dernier cycle serveur achevé : '+date(plan.dernierAt)+' (Matadi)'),
      etat==='ready'&&plan?.actif&&plan.dernierAt==null&&!plan.enCours&&e('p',{role:'status'},'Aucun cycle serveur achevé.'),
      etat==='ready'&&plan?.ancien&&e('p',{role:'status'},'Dernier cycle ancien : surveillance récente non confirmée.'),
      etat==='ready'&&plan?.erreurs.length>0&&e('p',null,'Dernière difficulté : '+plan.erreurs[0]),
      e('button',{type:'button',className:'btn ghost sm',disabled:etat==='loading',onClick:()=>{setEtat('loading');refresh(x=>x+1);}},'Actualiser le suivi'),
      ...lireSuivis(snapshot,instruments,Date.now()).map(({spec,p,etat:statut})=>
        e('article',{key:spec.id,style:{marginTop:12}},
          e('h4',null,spec.titre+' · '+spec.marche),
          etat==='ready'&&instruments!==null&&e('p',{style:statut==='evalue'?{color:'var(--green,#15803d)'}:undefined},labels[statut]),
          p&&e('p',null,p.raison+
            (Number.isSafeInteger(p.retenues)?' '+p.retenues+' clôtures utilisées.':'')),
          Number.isSafeInteger(p?.clotureAt)&&p.clotureAt>0&&e('p',null,'Dernière clôture : '+date(p.clotureAt)+' (Matadi)'),
          (lireReglesEma(spec,p,statut)||[]).map(ligne=>e('p',{key:ligne,className:'research-muted'},ligne)),
          e('small',null,spec.limites))),
      etat==='ready'&&!!blocages.length&&e('details',{style:{marginTop:12}},
        e('summary',null,'Pourquoi certaines fiches ne sont pas classées'),
        ...blocages.map(f=>e('article',{key:f.id},
          e('h4',null,f.titre),
          e('ul',null,...f.manquants.map((x,i)=>e('li',{key:i},x)))))));
  }
  if(typeof module!=='undefined'&&module.exports)module.exports={lireSuivis,lireBlocages,lireReglesEma,lireEtatPlanificateur};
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
      e(StrategySpecialistStatus,{api,instruments:list}),
      e('div',{style:{display:'flex',alignItems:'end',flexWrap:'wrap',gap:10}},
        e('label',null,'Instrument',e('select',{className:'fld',value:selected?key(selected):'',disabled:!selected,
          onChange:ev=>setScope(ev.target.value)},...((list?.length?list:[null]).map(x=>x?
            e('option',{key:key(x),value:key(x)},(x.label||x.symbol)+' · '+x.provider):
            e('option',{key:'none',value:''},list?'Aucun instrument actif':'Chargement des instruments…'))))),
        e('label',null,'Unité de temps',e('select',{className:'fld',value:tf,onChange:ev=>setTf(ev.target.value)},
          ...[['5m','M5'],['15m','M15'],['1h','H1'],['4h','H4']].map(([v,label])=>e('option',{key:v,value:v},label)))),
        error&&e('div',{role:'alert'},error,' ',e('button',{type:'button',className:'btn ghost sm',onClick:()=>{setError('');setList(null);refresh(n=>n+1);}},'Réessayer'))),
      e(StrategyResearchPanel,{api,symbol:selected?.symbol,provider:selected?.provider,tf}),
      e(ImportedResearch,{key:JSON.stringify([selected?.symbol,selected?.provider]),api,symbol:selected?.symbol,provider:selected?.provider}));
  }
  global.StrategyResearchLibrary=StrategyResearchLibrary;
  global.StrategyResearchPanel=StrategyResearchPanel;
})(typeof window!=='undefined'?window:globalThis);
