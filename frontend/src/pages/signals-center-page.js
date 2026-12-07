'use strict';

/** Server-side decision replay, not an editable trading ticket. */
(function (global) {
  const roles={contexte:'Contexte',context:'Contexte',setup:'Configuration',confirmation:'Confirmation',
    execution:'Déclenchement',refinement:'Raffinement (facultatif)',surveillance:'Veille'};
  const displayTime=value=>{
    const d=new Date(value??NaN);
    return Number.isFinite(d.getTime())?new Intl.DateTimeFormat('fr-CD',{dateStyle:'short',timeStyle:'short',timeZone:'Africa/Kinshasa'}).format(d)+' · Kinshasa':'Non disponible';
  };
  const value=v=>v===null||v===undefined||v===''?'—':v;
  const keyFor=x=>JSON.stringify([x.provider,x.symbol]);
  function replayChart(e,row){
    const bars=(row.bougies||[]).filter(b=>[b.t,b.o,b.h,b.l,b.c].every(Number.isFinite)).slice(-20);
    if(!bars.length)return e('p',{className:'research-muted'},'Pas de bougies clôturées à afficher pour ce cas.');
    const zone=row.zone||row.preuve?.zone;
    const hi=Math.max(...bars.map(b=>b.h),zone?.high??-Infinity),lo=Math.min(...bars.map(b=>b.l),zone?.low??Infinity);
    const py=n=>104-88*(n-lo)/(hi-lo||1), step=290/bars.length;
    const color=(b)=>b.c>=b.o?'#31b99c':'#ee7780';
    return e('figure',{style:{margin:'8px 0',maxWidth:540}},
      e('svg',{viewBox:'0 0 330 112',width:'100%',height:'auto',role:'img',
        'aria-label':'Bougies '+row.tf+' clôturées au moment de la décision'},
        zone&&Number.isFinite(zone.low)&&Number.isFinite(zone.high)&&e('rect',{x:14,y:py(zone.high),width:290,
          height:Math.max(2,py(zone.low)-py(zone.high)),fill:'#6095ff',opacity:.22}),
        ...bars.map((b,i)=>{const x=14+(i+.5)*step,w=Math.max(3,step*.57),last=i===bars.length-1;
          return e('g',{key:b.t},
            e('title',null,displayTime(b.t)+' · O '+b.o+' · H '+b.h+' · B '+b.l+' · C '+b.c),
            last&&e('rect',{x:x-step/2,y:10,width:step,height:97,fill:'#efb952',opacity:.16}),
            e('line',{x1:x,x2:x,y1:py(b.h),y2:py(b.l),stroke:color(b),strokeWidth:1.45}),
            e('rect',{x:x-w/2,y:Math.min(py(b.o),py(b.c)),width:w,height:Math.max(1.3,Math.abs(py(b.o)-py(b.c))),fill:color(b)}));
        })),
      e('figcaption',{className:'research-muted'},row.tf+' · '+bars.length+' bougies avant ou à la décision'+(zone?' · zone bleue : '+zone.low+'–'+zone.high:'')));
  }
  function replayExplanation(e,d){
    if(!d)return null;
    const labels={donnees:'Données',H4:'Biais H4',H1:'Zone H1',M15:'Confirmation M15',M5:'Entrée M5',liquidite:'Liquidité et ratio',risque:'Contrôle du risque'};
    const zones=d.auditH1;
    return e('div',{style:{marginTop:14}},
      e('h4',null,'Pourquoi le moteur a dit non'),
      e('p',{className:'research-muted'},d.bougiesEvaluees+' bougies M5 évaluées · '+d.admissiblesAvantSimulation+
        ' admissibles avant la simulation · '+d.bougiesIgnorees+' bougies ignorées. Le diagnostic compte le premier blocage de chaque bougie à '+d.ratioDiagnostic+'R, pas un nombre de trades.'),
      ...(d.etapes||[]).map(x=>e('details',{key:x.etape},
        e('summary',null,(labels[x.etape]||x.etape)+' : '+x.nombre),
        ...(x.exemples||[]).map(row=>e('div',{key:row.at+':'+row.raison,style:{marginBottom:14}},
          e('p',null,displayTime(row.at)+' · '+row.raison),
          row.preuve&&e('p',null,'Zone '+row.preuve.direction+' · '+row.preuve.note+'/5 · '+
            (row.preuve.etat==='fresh'?'fraîche':row.preuve.etat==='mitigated'?'déjà testée':row.preuve.etat==='invalidated'?'invalidée':'fraîcheur indéterminée')),
          row.preuve?.criteres?.length>0&&e('ul',null,...row.preuve.criteres.map(c=>e('li',{key:c.label},(c.ok?'Vérifié : ':'Non établi : ')+c.label))),
          row.tf==='M15'&&row.preuve&&e('p',null,row.preuve.structureM15?
            'Dernière bougie M15 vérifiée : '+row.preuve.structureM15.type+' '+(row.preuve.structureM15.direction==='bullish'?'haussier':'baissier')+'.':
            'Aucune cassure sur la dernière bougie M15 vérifiée par la règle actuelle.'),
          Number.isFinite(row.preuve?.ema20)&&e('p',null,'EMA 20 : '+row.preuve.ema20.toFixed(2)+' · EMA 50 : '+row.preuve.ema50.toFixed(2)),
          Number.isFinite(row.preuve?.objectifMinimal)&&e('p',null,'Objectif requis : '+row.preuve.objectifMinimal.toFixed(2)+' · liquidité : '+value(row.preuve.liquidite)),
          replayChart(e,row))))),
      zones&&e('details',{open:zones.nbSortiesRefusees>0||undefined},
        e('summary',null,'Cassures H1 sans sortie complète : '+zones.nbSortiesRefusees),
        e('p',{className:'research-muted'},'Contrôle séparé des cassures H1 dans la fenêtre récente : ces cas ne s’ajoutent pas au compteur M5.'),
        ...(zones.exemples||[]).map(row=>e('div',{key:row.at,style:{marginBottom:14}},
          e('p',null,displayTime(row.at)+' · '+row.structure.type+' '+row.direction+' · '+row.raison),
          e('p',null,(row.direction==='haussier'?'Plus haut des bas : ':'Plus bas des hauts : ')+row.meilleurExtreme+
            ' · devait être strictement '+(row.direction==='haussier'?'au-dessus de ':'au-dessous de ')+row.bordRequis+'.'),
          replayChart(e,row)))));
  }
  function SignalsCenterPage({api,onOpenTerminal}) {
    const {useState,useEffect,useCallback,useRef}=global.React;
    const e=global.React.createElement;
    const [feeds,setFeeds]=useState({}),[loadErrors,setLoadErrors]=useState([]),[loading,setLoading]=useState(false);
    const [instrument,setInstrument]=useState(''),[profile,setProfile]=useState(''),[tf,setTf]=useState('');
    const [busy,setBusy]=useState(false),[result,setResult]=useState(null),[error,setError]=useState('');
    const [ob,setOb]=useState(null),[obLoading,setObLoading]=useState(false),[obError,setObError]=useState('');
    const [obTf,setObTf]=useState('');const obId=useRef(0);
    const [cost,setCost]=useState(''),[buffer,setBuffer]=useState(''),[replaySource,setReplaySource]=useState('direct');
    const [replay,setReplay]=useState(null),[replayError,setReplayError]=useState(''),[replayLoading,setReplayLoading]=useState(false);
    const replayId=useRef(0);

    const loadId=useRef(0),analysisId=useRef(0);
    const get=useCallback(async(path)=>{
      const res=await api(path),data=await res.json().catch(()=>null);
      if(!res.ok||!data||data.success===false)throw Error(data?.error||'Données indisponibles');
      return data;
    },[api]);
    const load=useCallback(async()=>{
      const id=++loadId.current;
      setLoading(true);
      const routes={instruments:'/instruments/actifs',profiles:'/strategies/profiles',scan:'/scan',
        journal:'/journal-signaux?limite=25',publications:'/signal-publications?limit=25',paper:'/paper-observations?limit=25',ops:'/system/operations'};
      const res=await Promise.allSettled(Object.values(routes).map(get));
      if(id!==loadId.current)return;
      const ok={},errors=[];
      Object.keys(routes).forEach((key,i)=>{if(res[i].status==='fulfilled')ok[key]=res[i].value;else errors.push([key,res[i].reason?.message||'Indisponible']);});
      setFeeds(ok);setLoadErrors(errors);setLoading(false);
    },[get]);
    useEffect(()=>{void load();return()=>{loadId.current++;analysisId.current++;};},[load]);
    const instruments=(feeds.instruments?.instruments||[]).filter(x=>x?.actif!==false&&x.symbol&&x.provider);
    const selected=instruments.find(x=>keyFor(x)===instrument)||instruments[0];
    const allProfiles=(feeds.profiles?.profils||[]).filter(p=>p.id&&p.executabilite!=='documentation');
    const profiles=allProfiles.filter(p=>p.actif!==false);
    const drafts=allProfiles.filter(p=>p.actif===false||p.executable===false||p.partiel);
    const formatScope=s=>({'symbol:xauusd':'XAUUSD seulement','synthetique:deriv':'Synthétiques Deriv seulement','*':'Sans restriction déclarée'})[s]||s;
    const activeProfile=profiles.find(p=>p.id===profile);
    const declaration=activeProfile?.timeframesDeclares;
    const canonical=u=>{const raw=String(u||'').toLowerCase();const alias={m1:'1m',m5:'5m',m15:'15m',m30:'30m',h1:'1h',h4:'4h',d1:'1d'};return alias[raw]||raw;};
    const available=['1m','5m','15m','30m','1h','4h','1d'];
    const explicit=declaration&&!Array.isArray(declaration)?(declaration.execution??declaration.entree):null;
    const ranked=Array.isArray(declaration)?declaration.map(canonical).filter(x=>available.includes(x)).sort((a,b)=>available.indexOf(a)-available.indexOf(b)):[];
    const units=explicit?(Array.isArray(explicit)?explicit:[explicit]).map(canonical).filter(x=>available.includes(x)):ranked.length?[ranked[0]]:available;
    const selectedTf=units.includes(tf)?tf:units.includes(selected?.tf)?selected.tf:units[0];
    const reset=()=>{analysisId.current++;setResult(null);setError('');setBusy(false);};
    const resetOb=()=>{obId.current++;replayId.current++;setOb(null);setObError('');setObLoading(false);setReplay(null);setReplayError('');setReplayLoading(false);};
    const selectedObTf=available.includes(obTf)?obTf:available.includes(selected?.tf)?selected.tf:'';
    const observeOb=async()=>{
      if(!selected||!selectedObTf)return;
      const id=++obId.current;
      const p=new URLSearchParams({symbol:selected.symbol,provider:selected.provider,tf:selectedObTf});
      setOb(null);setObError('');setObLoading(true);
      try{const d=await get('/market/ob-five-stars?'+p);if(id===obId.current)setOb(d);}
      catch(ex){if(id===obId.current)setObError(ex.message||'Diagnostic indisponible');}
      finally{if(id===obId.current)setObLoading(false);}
    };

    const analyze=async event=>{
      event.preventDefault();
      if(!selected||!selectedTf)return;
      const id=++analysisId.current;
      const p=new URLSearchParams({symbol:selected.symbol,provider:selected.provider,tf:selectedTf,mode:profile?'manuel':'auto'});
      if(profile)p.set('strategies',profile);
      setBusy(true);setResult(null);setError('');
      try{const d=await get('/decision?'+p);if(id===analysisId.current)setResult(d);}
      catch(ex){if(id===analysisId.current)setError(ex.message||'Décision indisponible');}
      finally{if(id===analysisId.current)setBusy(false);}
    };
    const replayOb=async ev=>{
      ev.preventDefault();
      if(!selected||cost===''||buffer==='')return;
      const id=++replayId.current;setReplayLoading(true);setReplayError('');setReplay(null);
      const p=new URLSearchParams({symbol:selected.symbol,provider:selected.provider,coutPrix:cost,bufferStop:buffer,source:replaySource});
      try{const data=await get('/market/ob-five-stars/replay?'+p);if(id===replayId.current)setReplay(data);}
      catch(ex){if(id===replayId.current)setReplayError(ex.message||'Rejeu indisponible');}
      finally{if(id===replayId.current)setReplayLoading(false);}
    };
    const panel=(title,...children)=>e('section',{className:'panel',style:{padding:16,minWidth:0}},e('h3',null,title),...children);
    const table=(headers,rows,empty)=>rows.length?e('div',{className:'research-table-wrap',style:{maxWidth:'100%',overflowX:'auto'}},e('table',{className:'research-table'},
      e('thead',null,e('tr',null,...headers.map(x=>e('th',{key:x,scope:'col'},x)))),
      e('tbody',null,...rows.map((row,i)=>e('tr',{key:i},...row.map((x,j)=>e('td',{key:j},value(x))))))))
      :e('p',{className:'research-muted'},empty);
    const badge=(text)=>e('span',{className:'badge'},text);
    const scan=feeds.scan?.dernier;
    const decisions=result?.decision;
    const s=decisions?.signal;
    const confirmed=s&&['ACHAT','VENTE'].includes(decisions.decision)&&decisions.risque?.ok===true;
    const plan=s?.levels||null;
    const paths=Object.entries(result?.confluencesStrategie||{});
    const fmtError={scan:'Dernier scan',journal:'Journal des signaux',paper:'Observations',publications:'Livraisons',instruments:'Instruments',profiles:'Stratégies',ops:'État de fonctionnement'};
    return e('div',{style:{display:'grid',gridTemplateColumns:'minmax(0,1fr)',minWidth:0,gap:14}},
      e('section',{className:'panel',style:{padding:18,minWidth:0}},
        e('div',{className:'research-head'},e('div',null,e('div',{className:'research-eyebrow'},'5TRADE · MARCHÉS ET PREUVES'),
          e('h2',null,'Centre des signaux'),e('p',null,'Comprends la décision avant de lire les niveaux. Cet écran ne place aucun ordre.')),
          e('button',{type:'button',className:'btn ghost sm',onClick:load,disabled:loading},loading?'Actualisation…':'Actualiser')),
        feeds.ops?.deliveryMode==='observation'&&e('p',{role:'status',className:'research-muted'},'Mode observation · aucune alerte externe'),
        ...loadErrors.map(([key,message])=>e('p',{key,role:'status',className:'research-error'},fmtError[key]+' : '+message))),
      panel('Analyser un instrument actif',
        e('form',{onSubmit:analyze,style:{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,165px),1fr))',gap:10}},
          e('label',null,'Instrument et fournisseur',e('select',{className:'fld','aria-label':'Instrument et fournisseur',value:selected?keyFor(selected):'',onChange:ev=>{reset();resetOb();setInstrument(ev.target.value);}},
            instruments.length?instruments.map(x=>e('option',{key:keyFor(x),value:keyFor(x)},(x.label||x.symbol)+' · '+x.provider)):e('option',{value:''},'Aucun instrument actif'))),
          e('label',null,'Stratégie',e('select',{className:'fld','aria-label':'Stratégie',value:profile,onChange:ev=>{reset();setProfile(ev.target.value);setTf('');}},
            e('option',{value:''},'Auto · fiches compatibles'),...profiles.map(p=>e('option',{key:p.id,value:p.id,disabled:p.executable===false||p.partiel},(p.titre||p.id)+(p.executable===false||p.partiel?' · non opérationnelle':''))))),
          e('label',null,'Unité de déclenchement',e('select',{className:'fld','aria-label':'Unité de déclenchement',value:selectedTf||'',onChange:ev=>{reset();setTf(ev.target.value);}},...units.map(x=>e('option',{key:x,value:x},x)))),
          e('button',{type:'submit',className:'btn sm',disabled:busy||!selected||!selectedTf},busy?'Lecture en cours…':'Analyser maintenant')),
        error&&e('p',{role:'alert',className:'research-error'},error),
        result&&e('div',{role:'status'},e('p',null,displayTime(result.atDecision)+' · '+value(result.provider)),
          badge(decisions?.decision||'Données insuffisantes'),e('p',null,decisions?.raison||result.note||'Décision indisponible')),
        confirmed&&table(['Entrée','Stop','TP1','TP2','TP3','Ratio'],[[plan?.entry??s.entree,plan?.stop??s.stop,plan?.target1??s.objectifs?.[0],plan?.target2??s.objectifs?.[1],plan?.target3??s.objectifs?.[2],s.rr]],'Niveaux non vérifiés.'),
        paths.map(([id,p])=>e('details',{key:id,open:true},e('summary',null,id.replace(/^strat:/,'')+' · '+(p.aligne?'séquence confirmée':'non confirmée')),
          e('p',null,p.motif||p.raison||''),
          table(['Rôle','UT','Clôture','Lecture','Preuve / blocage'],[...(p.detail||[]),...(p.affinements||[])].map(d=>[roles[d.role]||d.role,d.tf,displayTime(d.candleCloseAt),d.direction||d.status,d.raison||d.erreur||(Array.isArray(d.preuves)?d.preuves.map(v=>typeof v==='string'?v:v.detail||v.condition).filter(Boolean).join(' · '):null)]),'Aucune étape vérifiée.'))),
        (result?.selection?.candidates?.length>0||result?.profilesRefuses?.length>0)&&e('details',null,e('summary',null,'Stratégies évaluées et refus'),
          table(['Fiche','État','Raison'],[...(result.selection?.candidates||[]).map(c=>[c.titre,c.statut,c.motif]),...(result.profilesRefuses||[]).map(c=>[c.id,'refusée',c.motif])],'Aucune stratégie.'))),
      panel('OB 5 étoiles · diagnostic',
        e('p',{className:'research-muted'},'Note de la zone, pas un signal d’entrée. Sélectionne l’unité de la zone dans ce diagnostic.'),
        e('div',{style:{display:'flex',gap:10,alignItems:'end',flexWrap:'wrap'}},
          e('label',null,'Unité de la zone OB',e('select',{className:'fld',value:selectedObTf,onChange:ev=>{resetOb();setObTf(ev.target.value);}},
            e('option',{value:''},'Choisir'),...available.map(x=>e('option',{key:x,value:x},x)))),
          e('button',{type:'button',className:'btn ghost sm',onClick:observeOb,disabled:obLoading||!selected||!selectedObTf},obLoading?'Vérification…':'Diagnostiquer les OB')),
        obError&&e('p',{role:'alert',className:'research-error'},obError),
        ob&&e('div',{role:'status'},
          e('p',null,ob.symbol+' · '+ob.provider+' · '+ob.tf),
          e('p',null,'Réglages de recherche non validés : déplacement '+ob.parametresRecherche?.displacementAtr+' × ATR ; OTE 61,8–79 %, repère 70,5 %.'),
          e('p',null,ob.raison||(!ob.candidats?.length?'Aucune zone qualifiée dans les bougies vérifiées.':null)),
          ...((ob.candidats||[]).map(x=>e('details',{key:x.direction+':'+x.zone.at},
            e('summary',null,x.direction+' · '+x.etoiles+'/5 étoiles · '+({fresh:'fraîche',mitigated:'déjà testée',invalidated:'invalidée',unknown:'fraîcheur indéterminée'}[x.etat]||x.etat)),
            e('p',null,'Zone : '+x.zone.low+' à '+x.zone.high+' · '+x.structure.type),
            e('ul',null,...(x.criteres||[]).map(c=>e('li',{key:c.label},(c.ok?'Vérifié · ':'Non établi · ')+c.label))),
            x.qualificationAvantRetest&&e('p',null,'Avant le premier retour : '+x.qualificationAvantRetest.etoiles+'/5 étoiles. Cela ne valide pas une entrée.')))),
          e('details',null,e('summary',null,'Confirmations d’entrée non évaluées'),e('ul',null,...(ob.confirmations||[]).map(c=>e('li',{key:c},c)))))),
      panel('Rejeu OB 5 étoiles · simulation',
        e('p',{className:'research-muted'},'H4 → H1 → M15 → M5 · EMA 20/50 sur M5 · risque simulé 0,5 %. Compare 2R, 3R et 4R avec ou sans breakeven à 1R, sur l’historique du fournisseur sélectionné.'),
        e('form',{onSubmit:replayOb,style:{display:'flex',gap:10,flexWrap:'wrap',alignItems:'end'}},
          e('label',null,'Source du rejeu',e('select',{className:'fld',disabled:replayLoading,value:replaySource,onChange:ev=>{setReplaySource(ev.target.value);setReplay(null);setReplayError('');}},
            e('option',{value:'archive'},'Archives vérifiées'),e('option',{value:'direct'},'Historique récent du fournisseur'))),
          e('label',null,'Coût aller-retour (prix)',e('input',{className:'fld',type:'number',min:0,step:'any',value:cost,disabled:replayLoading,required:true,onChange:ev=>{setCost(ev.target.value);setReplay(null);}})),
          e('label',null,'Marge du stop (prix)',e('input',{className:'fld',type:'number',min:'0.00000001',step:'any',value:buffer,disabled:replayLoading,required:true,onChange:ev=>{setBuffer(ev.target.value);setReplay(null);}})),
          e('button',{type:'submit',className:'btn ghost sm',disabled:replayLoading||!selected},replayLoading?'Rejeu en cours…':'Comparer en simulation')),
        replayError&&e('p',{role:'alert',className:'research-error'},replayError),
        replay&&e('div',{role:'status'},
          e('p',null,replay.raison||'Les issues ambiguës ne comptent pas comme des gains.'),
          replay.coverage&&e('p',null,(replay.source==='direct'?'Bougies du fournisseur : ':'Bougies archivées : ')+Object.entries(replay.coverage).map(([k,v])=>k+' : '+v.count).join(' · ')),
          replayExplanation(e,replay.diagnostic),
          table(['Ratio','Breakeven','Cas','Résolus','Ambigus','Espérance nette'],
            (replay.resultats||[]).map(x=>[x.ratio+'R',x.breakeven?'1R':'Non',x.cas,x.resolues,x.ambigues,
              Number.isFinite(x.esperanceR)?x.esperanceR.toFixed(2)+'R':null]),'Échantillon non disponible.'))),
      drafts.length>0&&panel('Fiches à compléter avant test',
        e('p',{className:'research-muted'},'Le texte source est conservé. Une fiche incomplète ne peut ni confirmer un signal ni envoyer une alerte.'),
        ...drafts.map(p=>e('details',{key:p.id},
          e('summary',null,(p.titre||p.id)+' · '+(p.actif===false?'inactive':'incomplète')),
          p.marches?.length>0&&e('p',null,'Marchés déclarés : '+p.marches.map(formatScope).join(', ')),
          p.manquants?.length>0?e('ul',null,...p.manquants.map(v=>e('li',{key:v},v))):e('p',null,p.motif||'Aucun motif détaillé disponible.'),
          p.nonImplementees?.length>0&&e('div',null,e('p',null,'À traduire en règles vérifiables :'),
            e('ul',null,...p.nonImplementees.map((v,i)=>e('li',{key:i},v))))))),
      panel('Dernier scan · repérage sans ordre',
        e('p',null,scan?displayTime(scan.at)+' · UT : '+(scan.tfs||[]).join(', '):'Aucun cycle visible.'),
        table(['Instrument/provider','UT','État','Fiche','Raison'],(scan?.resultats||[]).slice(0,25).map(x=>[x.symbole+' · '+value(x.provider),x.tf,x.decision||x.status,x.strategie,x.raison]),'Aucune opportunité dans ce cycle.'),
        !!scan?.erreurs?.length&&e('details',null,e('summary',null,'Refus et données indisponibles'),e('ul',null,...scan.erreurs.map((x,i)=>e('li',{key:i},x))))),
      panel('Historique des signaux notifiés',
        e('p',null,'Issues simulées sur cotations, distinctes des trades réellement exécutés.'),
        table(['Heure','Instrument/provider','UT','Stratégie','Issue','R simulé'],(feeds.journal?.signaux||[]).map(x=>[displayTime(x.at),x.symbol+' · '+value(x.provider),x.timeframe,x.strategie||x.nom,x.resultat,x.r]),'Aucune entrée disponible.')),
      panel('Livraison des alertes',
        table(['Heure','Instrument / fournisseur','Fiche','État','Canaux confirmés'],(feeds.publications?.publications||[]).map(x=>{
          const s=x.signal||{};return [displayTime(s.atClose),s.symbol+' · '+value(s.provider),[s.strategieId,s.version].filter(Boolean).join(' · '),
            {sending:'Envoi réservé',sent:'Livrée',uncertain:'Réception incertaine'}[x.state]||x.state,Object.keys(x.channels||{}).filter(k=>x.channels[k]).join(', ')];
        }),'Aucune livraison enregistrée.')),
      panel('Observations prospectives · paper',
        e('p',null,'Un prix touché dans les bougies ne prouve pas une exécution. Les cas ambigus restent distincts.'),
        table(['Heure','Instrument/provider','UT','Fiche','Résultat'],(feeds.paper?.observations||[]).map(x=>{const a=x.snapshot||x;return [displayTime(a.observedAt),a.symbol+' · '+value(a.provider),a.timeframe,[a.strategyId,a.strategyVersion].filter(Boolean).join(' · '),x.outcome?.status||'En observation'];}),'Aucune observation disponible.'),
        onOpenTerminal&&e('button',{type:'button',className:'btn ghost sm',onClick:onOpenTerminal},'Ouvrir le Terminal'))
    );
  }
  global.SignalsCenterPage=SignalsCenterPage;
})(typeof window!=='undefined'?window:globalThis);
