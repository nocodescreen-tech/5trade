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
  function SignalsCenterPage({api,onOpenTerminal}) {
    const {useState,useEffect,useCallback,useRef}=global.React;
    const e=global.React.createElement;
    const [section,setSection]=useState('overview');
    const [feeds,setFeeds]=useState({}),[loadErrors,setLoadErrors]=useState([]),[loading,setLoading]=useState(false);
    const [instrument,setInstrument]=useState(''),[profile,setProfile]=useState(''),[tf,setTf]=useState('');
    const [busy,setBusy]=useState(false),[result,setResult]=useState(null),[error,setError]=useState('');
    const [ob,setOb]=useState(null),[obLoading,setObLoading]=useState(false),[obError,setObError]=useState('');
    const [obTf,setObTf]=useState('');const obId=useRef(0);
    const [researchTf,setResearchTf]=useState('5m');
    const [research,setResearch]=useState(null),[researchError,setResearchError]=useState(''),[researchLoading,setResearchLoading]=useState(false);
    const researchId=useRef(0);
    const resetResearch=()=>{researchId.current++;setResearch(null);setResearchError('');setResearchLoading(false);};
    useEffect(()=>()=>{researchId.current++;},[]);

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
        journal:'/journal-signaux?limite=25',publications:'/signal-publications?limit=25',paper:'/paper-observations?limit=25',ops:'/system/operations',readiness:'/alerts/diagnostic',watches:'/setups/watches'};
      const res=await Promise.allSettled(Object.values(routes).map(get));
      if(id!==loadId.current)return;
      const ok={},errors=[];
      Object.keys(routes).forEach((key,i)=>{if(res[i].status==='fulfilled')ok[key]=res[i].value;else errors.push([key,res[i].reason?.message||'Indisponible']);});
      setFeeds(ok);setLoadErrors(errors);setLoading(false);
    },[get]);
    useEffect(()=>{void load();return()=>{loadId.current++;analysisId.current++;};},[load]);
    useEffect(()=>{
      const ls=global.FiveTradeLiveStream;
      if(!ls||typeof ls.subscribe!=='function')return undefined;
      return ls.subscribe(ev=>{
        if(['signal.published','scanner.cycle','strategy.updated','setup.approaching','setup.zone_reached','setup.invalidated'].includes(ev?.type))void load();
      });
    },[load]);
    const instruments=(feeds.instruments?.instruments||[]).filter(x=>x?.actif!==false&&x.symbol&&x.provider);
    const selected=instruments.find(x=>keyFor(x)===instrument)||instruments[0];
    const allProfiles=(feeds.profiles?.profils||[]).filter(p=>p.id&&p.executabilite!=='documentation');
    const profiles=allProfiles.filter(p=>p.actif!==false);
    const drafts=allProfiles.filter(p=>p.actif===false||p.executable===false||p.partiel);
    const formatScope=s=>({'symbol:xauusd':'XAUUSD seulement','synthetique:deriv':'Synthétiques Deriv seulement','*':'Sans restriction déclarée'})[s]||s;
    const activeProfile=profiles.find(p=>p.id===profile);
    const declaration=activeProfile?.timeframesDeclares;
    const canonical=u=>{const raw=String(u||'').toLowerCase();const alias={m1:'1m',m5:'5m',m15:'15m',m30:'30m',h1:'1h',h2:'2h',h4:'4h',h8:'8h',d1:'1d'};return alias[raw]||raw;};
    const available=['1m','5m','15m','30m','1h','2h','4h','8h','1d'];
    const explicit=declaration&&!Array.isArray(declaration)?(declaration.execution??declaration.entree):null;
    const ranked=Array.isArray(declaration)?declaration.map(canonical).filter(x=>available.includes(x)).sort((a,b)=>available.indexOf(a)-available.indexOf(b)):[];
    const units=explicit?(Array.isArray(explicit)?explicit:[explicit]).map(canonical).filter(x=>available.includes(x)):ranked.length?[ranked[0]]:available;
    const selectedTf=units.includes(tf)?tf:units.includes(selected?.tf)?selected.tf:units[0];
    const reset=()=>{analysisId.current++;setResult(null);setError('');setBusy(false);};
    const resetOb=()=>{obId.current++;setOb(null);setObError('');setObLoading(false);};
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

    const observeResearch=async()=>{
      if(!selected||researchLoading)return;
      const id=++researchId.current;
      setResearch(null);setResearchError('');setResearchLoading(true);
      try{
        const params=new URLSearchParams({symbol:selected.symbol,provider:selected.provider,tf:researchTf});
        const d=await get('/backtest/research-strategies/observation?'+params);
        if(d?.mode!=='observation_recherche'||d.symbol!==selected.symbol||d.provider!==selected.provider||
          d.tf!==researchTf||d.publication?.eligible!==false||d.publication?.envoiEffectue!==false||d.ordres!==false)
          throw Error('La réponse ne correspond pas à cette observation.');
        if(id===researchId.current)setResearch(d);
      }catch(err){if(id===researchId.current)setResearchError(err.message||'Observation indisponible.');}
      finally{if(id===researchId.current)setResearchLoading(false);}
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
    const groups={overview:['Surveillance automatique · état de publication','Surveillance persistante des setups (côté serveur)','Dernier scan · repérage sans ordre'],analysis:['Analyser un instrument actif','Six stratégies · observation du flux','OB 5 étoiles · diagnostic','Fiches à compléter avant test'],delivery:['Historique des signaux consignés','Livraison des alertes'],observations:['Observations prospectives · paper']};
    const panel=(title,...children)=>e('section',{className:'panel workspace-section',hidden:!groups[section].includes(title),style:{padding:16,minWidth:0}},e('h3',null,title),...children);
    const table=(headers,rows,empty)=>rows.length?e('div',{className:'research-table-wrap',style:{maxWidth:'100%',overflowX:'auto'}},e('table',{className:'research-table'},
      e('thead',null,e('tr',null,...headers.map(x=>e('th',{key:x,scope:'col'},x)))),
      e('tbody',null,...rows.map((row,i)=>e('tr',{key:i},...row.map((x,j)=>e('td',{key:j},value(x))))))))
      :e('p',{className:'research-muted'},empty);
    const badge=(text)=>e('span',{className:'badge'},text);
    const scan=typeof global.readTradeScanSnapshot==='function'?global.readTradeScanSnapshot(feeds.scan):feeds.scan?.dernier;
    const decisions=result?.decision;
    const s=decisions?.signal;
    const confirmed=s&&['ACHAT','VENTE'].includes(decisions.decision)&&decisions.risque?.ok===true;
    const plan=s?.levels||null;
    const paths=Object.entries(result?.confluencesStrategie||{});
    const fmtError={scan:'Dernier scan',journal:'Journal des signaux',paper:'Observations',publications:'Livraisons',instruments:'Instruments',profiles:'Stratégies',ops:'État de fonctionnement',readiness:'Diagnostic de publication'};
    const readiness=feeds.readiness;
    const reasons={instrument_inactif:'Instrument désactivé',instrument_non_selectionne:'Instrument actif non sélectionné',synthetique_recherche_uniquement:'Indice synthétique · recherche uniquement',aucune_version_publiable:'Aucune version publiable',aucune_fiche_compatible:'Aucune fiche compatible',aucune_unite_execution_supportee:'Unité d’exécution non supportée'};
    return e('div',{className:'workspace-page signals-workspace'},
      e('section',{className:'panel',style:{padding:18,minWidth:0}},
        e('div',{className:'research-head'},e('div',null,
          e('h2',null,'Centre des signaux'),e('p',null,'Comprends la décision avant de lire les niveaux. Cet écran ne place aucun ordre.')),
          e('button',{type:'button',className:'btn ghost sm',onClick:load,disabled:loading},loading?'Actualisation…':'Actualiser')),
        feeds.ops?.deliveryMode==='observation'&&e('p',{role:'status',className:'research-muted'},'Mode observation · aucune alerte externe'),
        ...loadErrors.map(([key,message])=>e('p',{key,role:'status',className:'research-error'},fmtError[key]+' : '+message))),
      e('nav',{className:'workspace-tabs','aria-label':'Sections des signaux'},...[['overview','Surveillance','fa-satellite-dish'],['analysis','Diagnostic','fa-crosshairs'],['delivery','Signaux & livraison','fa-bell'],['observations','Observations','fa-eye']].map(([id,label,icon])=>e('button',{key:id,type:'button','aria-pressed':section===id,className:section===id?'is-active':'',onClick:()=>setSection(id)},e('i',{className:'fas '+icon,'aria-hidden':true}),label))),
      panel('Surveillance automatique · état de publication',
        !readiness?e('p',{role:'status'},loading?'Vérification…':'Diagnostic indisponible. Aucun état de préparation supposé.'):
          e('div',null,
            e('p',null,readiness.pret===true?'Prérequis de publication satisfaits (réception non vérifiée)':'Publication bloquée ou prérequis incomplets'),
            e('p',null,'Mode : '+value(readiness.deliveryMode)+' · Fiches publiables : '+value(readiness.strategiesPubliables)+' / '+value(readiness.fichesEnSurveillance)+' · Cibles planifiées : '+value(readiness.ciblesPlanifiees)),
            e('p',null,'Telegram : '+(readiness.telegramConfigure===true?'configuré':'non confirmé')+' · Email : '+(readiness.emailConfigure===true?'configuré':'non confirmé')+' · Configuration ≠ réception'),
            e('ul',null,...(readiness.manques||[]).map((m,i)=>e('li',{key:i},m))),
            table(['Instrument','Fournisseur','Stratégies','Cibles','Motif'],(readiness.planification?.marches||[]).map(m=>[m.symbol,m.provider,m.strategies,m.cibles,m.raison?(reasons[m.raison]||m.raison):'Planifié']),readiness.planification?'Aucun instrument dans le plan.':'Plan détaillé indisponible.'),
            e('details',null,e('summary',null,'États et blocages des fiches'),
              table(['Fiche','Version','État','Publication'],(readiness.fiches||[]).map(p=>[p.titre||p.id,p.version,p.etatBibliotheque||p.etat,p.publiable===true?'Autorisée':p.raison||'Non autorisée']),'Aucune fiche vérifiable.')))),
      panel('Analyser un instrument actif',
        e('form',{onSubmit:analyze,style:{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,165px),1fr))',gap:10}},
          e('label',null,'Instrument et fournisseur',e('select',{className:'fld','aria-label':'Instrument et fournisseur',value:selected?keyFor(selected):'',onChange:ev=>{reset();resetOb();resetResearch();setInstrument(ev.target.value);}},
            instruments.length?instruments.map(x=>e('option',{key:keyFor(x),value:keyFor(x)},(x.label||x.symbol)+' · '+x.provider)):e('option',{value:''},'Aucun instrument actif'))),
          e('label',null,'Stratégie',e('select',{className:'fld','aria-label':'Stratégie',value:profile,onChange:ev=>{reset();setProfile(ev.target.value);setTf('');}},
            e('option',{value:''},'Auto · fiches compatibles'),...profiles.map(p=>e('option',{key:p.id,value:p.id,disabled:p.executable===false||p.partiel},(p.titre||p.id)+(p.executable===false||p.partiel?' · non opérationnelle':''))))),
          e('label',null,'Unité de déclenchement',e('select',{className:'fld','aria-label':'Unité de déclenchement',value:selectedTf||'',onChange:ev=>{reset();setTf(ev.target.value);}},...units.map(x=>e('option',{key:x,value:x},x)))),
          e('button',{type:'submit',className:'btn sm',disabled:busy||!selected||!selectedTf},busy?'Lecture en cours…':'Analyser maintenant')),
        error&&e('p',{role:'alert',className:'research-error'},error),
        result&&e('div',{role:'status'},e('p',null,displayTime(result.atDecision)+' · '+value(result.provider)),
          badge(decisions?.decision||'Données insuffisantes'),e('p',null,decisions?.raison||result.note||'Décision indisponible'),
          result.fundamentalContext&&e('div',{style:{marginTop:8,padding:'10px 12px',borderRadius:8,background:'var(--panel2)',border:'1px solid var(--border)',fontSize:12.5}},
            e('div',{style:{fontWeight:700,marginBottom:4}},
              'Contexte fondamental & News ('+(result.fundamentalContext.pair||result.fundamentalContext.symbol)+') · ',
              ({BULLISH:'Biais haussier',BEARISH:'Biais baissier',MIXED:'Signaux mixtes',NEUTRAL:'Neutre'})[result.fundamentalContext.bias]||'Neutre',
              ' · ',
              ({ALIGNED:'Aligné avec le setup',COUNTER:'Contre le setup',NEUTRAL:'Neutre'})[result.fundamentalContext.alignment]||'Neutre'
            ),
            result.fundamentalContext.macroBlocked&&e('div',{style:{color:'var(--bad)'}},result.fundamentalContext.macroReason||'Fenêtre macro bloquée'),
            result.fundamentalContext.nextEvent&&e('div',{className:'research-muted'},'Prochaine annonce : '+result.fundamentalContext.nextEvent.title+' ('+(result.fundamentalContext.nextEvent.kinshasaTime||'horaire inconnu')+')'),
            Array.isArray(result.fundamentalContext.reasons)&&result.fundamentalContext.reasons.length>0&&e('ul',{style:{margin:'6px 0 0 16px',padding:0}},
              result.fundamentalContext.reasons.map((r,idx)=>e('li',{key:idx},r))
            )
          )),
        confirmed&&table(['Entrée','Stop','TP1','TP2','TP3','Ratio'],[[plan?.entry??s.entree,plan?.stop??s.stop,plan?.target1??s.objectifs?.[0],plan?.target2??s.objectifs?.[1],plan?.target3??s.objectifs?.[2],s.rr]],'Niveaux non vérifiés.'),
        paths.map(([id,p])=>e('details',{key:id,open:true},e('summary',null,id.replace(/^strat:/,'')+' · '+(p.aligne?'séquence confirmée':'non confirmée')),
          e('p',null,p.motif||p.raison||''),
          table(['Rôle','UT','Clôture','Lecture','Preuve / blocage'],[...(p.detail||[]),...(p.affinements||[])].map(d=>[roles[d.role]||d.role,d.tf,displayTime(d.candleCloseAt),d.direction||d.status,d.raison||d.erreur||(Array.isArray(d.preuves)?d.preuves.map(v=>typeof v==='string'?v:v.detail||v.condition).filter(Boolean).join(' · '):null)]),'Aucune étape vérifiée.'))),
        (result?.selection?.candidates?.length>0||result?.profilesRefuses?.length>0)&&e('details',null,e('summary',null,'Stratégies évaluées et refus'),
          table(['Fiche','État','Raison'],[...(result.selection?.candidates||[]).map(c=>[c.titre,c.statut,c.motif]),...(result.profilesRefuses||[]).map(c=>[c.id,'refusée',c.motif])],'Aucune stratégie.'))),
      panel('Six stratégies · observation du flux',
        e('p',{className:'research-muted'},'Vérifie les six motifs sur la dernière bougie clôturée du fournisseur choisi. Une détection n’est pas un signal validé.'),
        e('div',{style:{display:'flex',gap:10,alignItems:'end',flexWrap:'wrap'}},
          e('label',null,'Unité de recherche',e('select',{className:'fld',value:researchTf,onChange:ev=>{resetResearch();setResearchTf(ev.target.value);}},
            ...[['5m','M5'],['15m','M15'],['1h','H1'],['4h','H4']].map(([v,label])=>e('option',{key:v,value:v},label)))),
          e('button',{type:'button',className:'btn ghost sm',disabled:researchLoading||!selected,onClick:observeResearch},researchLoading?'Vérification…':'Vérifier la dernière clôture')),
        researchError&&e('p',{role:'alert',className:'research-error'},researchError),
        research&&e('div',{role:'status'},
          e('p',null,research.symbol+' · '+research.provider+' · clôture : '+displayTime(research.clotureAt)),
          research.horsGrille>0&&e('p',null,research.horsGrille+' bougie(s) Deriv hors grille écartée(s).'),
          table(['Stratégie','Version','Lecture'],(research.lectures||[]).map(x=>[x.titre,x.version,
            ({detection_haussiere:'Motif haussier',detection_baissiere:'Motif baissier',aucun_motif:'Aucun motif'})[x.lecture]]),'Aucune lecture disponible.'),
          e('p',null,'Alertes externes : non éligibles. Aucun envoi ni ordre.'),e('p',{className:'research-muted'},research.publication.motif))),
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
      e('div',{className:'workspace-pane',hidden:section!=='analysis'},typeof global.ObFiveReplayPanel==='function'&&e(global.ObFiveReplayPanel,{
        key:keyFor(selected||{}),api,symbol:selected?.symbol,provider:selected?.provider})),
      drafts.length>0&&panel('Fiches à compléter avant test',
        e('p',{className:'research-muted'},'Le texte source est conservé. Une fiche incomplète ne peut ni confirmer un signal ni envoyer une alerte.'),
        ...drafts.map(p=>e('details',{key:p.id},
          e('summary',null,(p.titre||p.id)+' · '+(p.actif===false?'inactive':'incomplète')),
          p.marches?.length>0&&e('p',null,'Marchés déclarés : '+p.marches.map(formatScope).join(', ')),
          p.manquants?.length>0?e('ul',null,...p.manquants.map(v=>e('li',{key:v},v))):e('p',null,p.motif||'Aucun motif détaillé disponible.'),
          p.nonImplementees?.length>0&&e('div',null,e('p',null,'À traduire en règles vérifiables :'),
            e('ul',null,...p.nonImplementees.map((v,i)=>e('li',{key:i},v))))))),
      panel('Surveillance persistante des setups (côté serveur)',
        e('p',{className:'research-muted'},'Suivi persistant des zones d’approche et d’entrée sur le serveur, même navigateur fermé (distinct des signaux publiés).'),
        table(['Instrument / UT','Sens','Zone','Invalidation','État','Dernier prix','MAJ'],(feeds.watches?.watches||[]).map(w=>[
          `${w.symbol} · ${w.provider} · ${w.tf}`,
          w.direction,
          `${w.zoneLow} – ${w.zoneHigh}`,
          w.invalidation==null?'—':String(w.invalidation),
          w.state,
          w.lastPrice==null?'—':String(w.lastPrice),
          displayTime(w.updatedAt)
        ]),'Aucun setup sous surveillance persistante.')),
      panel('Dernier scan · repérage sans ordre',
        e('p',null,scan?.at?displayTime(scan.at)+' · UT : '+((scan.tfs||[]).join(', ')||scan.tf||'non indiquée'):'Aucun cycle terminé disponible.'),
        table(['Instrument/provider','UT','État','Fiche','Raison'],(scan?.resultats||[]).slice(0,25).map(x=>[x.symbole+' · '+value(x.provider),x.tf,x.decision||x.status,x.strategie,x.raison]),'Aucune opportunité dans ce cycle.'),
        !!scan?.erreurs?.length&&e('details',null,e('summary',null,'Refus et données indisponibles'),e('ul',null,...scan.erreurs.map((x,i)=>e('li',{key:i},x))))),
      panel('Historique des signaux consignés',
        e('p',null,'Issues simulées sur cotations, distinctes des ordres et des accusés de livraison.'),
        table(['Heure','Instrument/provider','UT','Stratégie','Issue','R simulé'],(feeds.journal?.signaux||[]).map(x=>[displayTime(x.at),x.symbol+' · '+value(x.provider),x.timeframe,x.strategie||x.nom,x.resultat,x.r]),'Aucune entrée disponible.')),
      panel('Livraison des alertes',
        e('p',{className:'research-muted'},'Acceptation par le service ≠ réception confirmée par le destinataire. Aucun accusé utilisateur n’est déduit.'),
        table(['Clôture','Instrument / fournisseur','Fiche','Référence externe / identifiant','Évaluation','État','Canaux acceptés','Délai registre'],(feeds.publications?.publications||[]).map(x=>{
          const s=x.signal||{},fin=Date.parse(x.finished_at||''),debut=Date.parse(x.created_at||'');
          const elapsed=Number.isFinite(fin)&&Number.isFinite(debut)&&fin>=debut?((fin-debut)/1000).toFixed(1)+' s':'Non mesuré';
          return [displayTime(s.atClose),s.symbol+' · '+value(s.provider),[s.strategieId,s.version].filter(Boolean).join(' · '),
            [x.reference,x.publication_key].filter(Boolean).join(' · ')||'Non disponible',x.evaluation_id==null?'Non disponible':String(x.evaluation_id),
            {sending:'Envoi réservé',blocked:'Non envoyée · Journal non confirmé',sent:'Acceptée par un service',uncertain:'Acceptation non confirmée'}[x.state]||x.state,
            Object.keys(x.channels||{}).filter(k=>x.channels[k]===true).join(', ')||'Aucun confirmé',elapsed];
        }),'Aucune livraison enregistrée.')),
      panel('Observations prospectives · paper',
        e('p',null,'Un prix touché dans les bougies ne prouve pas une exécution. Les cas ambigus restent distincts.'),
        table(['Heure','Instrument/provider','UT','Fiche','Résultat'],(feeds.paper?.observations||[]).map(x=>{const a=x.snapshot||x;return [displayTime(a.observedAt),a.symbol+' · '+value(a.provider),a.timeframe,[a.strategyId,a.strategyVersion].filter(Boolean).join(' · '),x.outcome?.status||'En observation'];}),'Aucune observation disponible.'),
        onOpenTerminal&&e('button',{type:'button',className:'btn ghost sm',onClick:()=>onOpenTerminal(selected&&selected.symbol?{symbol:selected.symbol,tf:selected.timeframe||selected.tf,provider:selected.provider}:undefined)},'Ouvrir le Terminal'))
    );
  }
  global.SignalsCenterPage=SignalsCenterPage;
})(typeof window!=='undefined'?window:globalThis);
