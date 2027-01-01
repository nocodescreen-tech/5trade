'use strict';
/**
 * 5TRADE PRO V2.0 — Quant Lab & Analytics Page (Lots 11 & 16).
 * Consomme GET /api/trades/quant-metrics, GET /api/modele, GET /api/strategies/profiles
 * et POST /api/backtest/walk-forward.
 */
(function (global) {
  function renderSvgCurve(e, points, { color = 'var(--ok)', fill = 'rgba(16,185,129,0.12)', title, unit = '', emptyText }) {
    if (!Array.isArray(points) || points.length < 2) {
      return e('div', { style: { padding: '18px 12px', borderRadius: 8, background: 'var(--panel2)', border: '1px solid var(--border)', fontSize: 12, color: 'var(--dim)' } },
        emptyText || 'Au moins 2 trades clôturés requis pour tracer la courbe.'
      );
    }
    const vals = points.map((p) => Number(typeof p === 'number' ? p : (p?.equity ?? p?.drawdownPct ?? p?.value ?? 0)));
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = max - min || 1;
    const W = 520;
    const H = 140;
    const padX = 10;
    const padY = 14;
    const coords = vals.map((v, idx) => {
      const x = padX + (idx / Math.max(1, vals.length - 1)) * (W - padX * 2);
      const y = H - padY - ((v - min) / span) * (H - padY * 2);
      return [x.toFixed(1), y.toFixed(1)];
    });
    const linePoints = coords.map(([x, y]) => `${x},${y}`).join(' ');
    const areaPoints = `${coords[0][0]},${H - padY} ${linePoints} ${coords[coords.length - 1][0]},${H - padY}`;
    return e('div', { style: { background: 'var(--panel2)', border: '1px solid var(--border)', borderRadius: 8, padding: 12 } },
      e('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, fontSize: 12 } },
        e('strong', { style: { color: 'var(--txt)' } }, title),
        e('span', { style: { color: 'var(--dim)' } }, `Min: ${min.toFixed(2)}${unit} · Max: ${max.toFixed(2)}${unit} · Dernier: ${vals[vals.length - 1].toFixed(2)}${unit}`)
      ),
      e('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height: 140, role: 'img', 'aria-label': title, style: { display: 'block' } },
        e('polygon', { points: areaPoints, fill }),
        e('polyline', { points: linePoints, fill: 'none', stroke: color, strokeWidth: 2, strokeLinejoin: 'round', strokeLinecap: 'round' })
      )
    );
  }

  const drawdownLabel = value => value === 'realized_close' ? 'selon l’ordre des clôtures' :
    value === 'estimated_entry_order' ? 'estimé : clôtures manquantes ou incohérentes' : 'base non confirmée';

  function SimulatedPerformance(e, data, error) {
    const fmtR = n => Number.isFinite(n) ? n + ' R' : 'Non calculable';
    const m = data?.global, mc = data?.monteCarlo;
    const aligned = mc?.ok === true && ['realized_close','estimated_entry_order'].includes(m?.drawdownBasis) && mc.drawdownBasis === m?.drawdownBasis && mc.drawdownReel === m?.maxDrawdownR;
    return e('section', { className: 'panel', 'aria-label': 'Performance des signaux simulés', style:{padding:18} },
      e('h3', null, 'Signaux simulés · Profit Factor, drawdown et Monte-Carlo'),
      e('p', {className:'research-muted'}, 'Registre distinct du journal de trades. Aucun ordre réel et aucune prévision de rendement.'),
      error ? e('p',{role:'status'},error) : !m ? e('p',{role:'status'},'Données indisponibles.') :
        e('div', {className:'research-metrics'},
          e('div',null,e('small',null,'Profit Factor'),e('strong',null,Number.isFinite(m.profitFactor)?String(m.profitFactor):
            m.sansPerte===true?'Sans perte observée':'Non calculable')),
          e('div',null,e('small',null,'Drawdown de référence'),e('strong',null,m.n?fmtR(m.maxDrawdownR):'Non calculable'),
            m.n>0&&e('small',null,drawdownLabel(m.drawdownBasis))),
          e('div',null,e('small',null,'Monte-Carlo'),
            aligned ? e('strong',null,'Médiane '+fmtR(mc.drawdownMedian)+' · 95e centile '+fmtR(mc.drawdown95)) :
              e('strong',null,mc?.ok===true?'Données incohérentes : simulation non affichée':mc?.raison||'Données insuffisantes'),
            aligned&&e('small',null,mc.iterations+' permutations · scénario de repli, pas une probabilité de perte future'))
        ));
  }



  // Presentation only: qualification is determined by the server, not the UI.
  const reportNum=(v,d=2)=>Number.isFinite(v)?v.toLocaleString('fr-FR',{maximumFractionDigits:d}):'Non mesuré';
  const reportDate=v=>Number.isFinite(v)&&Math.abs(v)<=8640000000000000?new Date(v).toISOString().slice(0,16).replace('T',' ')+' UTC':'Date inconnue';
  const proofCreatedDate=v=>typeof v==='string'?reportDate(Date.parse(v)):reportDate(v);
  const proofScopeLabel=r=>[r.instrument?.symbol||'Instrument non documenté',r.instrument?.provider||'Fournisseur non documenté',r.instrument?.timeframe||'Unité non documentée'].join(' · ');
  const proofVersionLabel=c=>c?.version==='snapshot-non-publie'?'Copie figée non publiée (recherche uniquement)':c?.version||'Version inconnue';
  const proofHistoryStatus=r=>r.qualificationRecherche?.statut==='criteres_atteints'?'Critères historiques atteints · recherche uniquement':
    r.qualificationRecherche?.statut==='non_etablie'?'Qualification historique non établie':'Verdict historique non documenté';
  function researchCoverageRows(r){
    const baseTf=r.instrument?.timeframe;
    const rows=(Array.isArray(r.dataMtf)?r.dataMtf:[]).filter(x=>x&&typeof x.timeframe==='string').map(x=>({...x,base:x.timeframe===baseTf}));
    // A specialist replay may include warm-up data in its M5 series. Keep the
    // replay window distinct from that series when their fingerprints differ.
    const base={...(r.data||{}),timeframe:baseTf,base:true,replay:true,
      requested:r.data?.requested??r.replayCoverage?.requested,count:r.data?.count??r.coverage?.candles};
    if(baseTf&&base.count!==undefined)return [base,...rows.filter(x=>x.timeframe!==baseTf||!base.sha256||base.sha256!==x.sha256)];
    return rows;
  }
  function HistoryCoverage(e,r){
    const rows=researchCoverageRows(r);
    const muted={color:'var(--dim)',fontSize:12,lineHeight:1.55,overflowWrap:'anywhere'};
    const paragraph=(message,key)=>e('p',{key,style:muted},message);
    const interval=(from,to)=>reportDate(from)+' → '+reportDate(to);
    const gapList=(label,spans,renderSpan)=>{
      if(!Array.isArray(spans))return paragraph(label+' : non documenté');
      return e('details',null,e('summary',null,label+' : '+reportNum(spans.length,0)),
        spans.length?e('ul',null,...spans.map((g,i)=>e('li',{key:i,style:muted},renderSpan(g||{})))):paragraph('Aucun segment signalé dans ce contrôle.'));
    };
    const status=state=>state==='verifie'?'Vérifiée lors du rejeu':state==='incomplet'?'Incomplète':state==='continuite_interne_verifiee'?'Continuité interne observée (pas une synchronisation)':state==='non_verifie'?'Non vérifiée':'Non documentée';
    if(!rows.length)return paragraph('Périodes et unités historiques non documentées.');
    return e('div',{style:{display:'grid',gap:10}},
      paragraph('Les périodes sont exprimées en UTC. Les horodatages first/last représentent les ouvertures des bougies, pas leur heure de clôture.'),
      ...rows.map((x,i)=>e('article',{key:x.timeframe+':'+i,style:{border:'1px solid var(--border)',borderRadius:8,padding:10,minWidth:0}},
        e('strong',null,x.timeframe+(x.replay?' · Fenêtre de rejeu':x.base?' · Série de déclenchement (avec chauffe)':' · Série MTF')),
        x.unavailable?paragraph('Série indisponible : '+(x.reason||'motif non documenté')):e('div',null,
          paragraph('Profondeur demandée : '+reportNum(x.requested,0)+' · Réellement disponible : '+reportNum(x.count,0)+' bougies'),
          Number.isFinite(x.from)||Number.isFinite(x.to)?paragraph('Période couverte : '+interval(x.from,x.to)):
            paragraph('Première / dernière ouverture : '+interval(x.first,x.last)),
          paragraph('État de synchronisation : '+status(x.etatSynchronisation)),
          x.raisonSynchronisation&&paragraph(x.raisonSynchronisation),
          x.observedWindow?.scope==='interieur_de_la_serie_fournie'&&paragraph('Contrôle limité à la fenêtre réelle fournie ; couverture de profondeur : '+(x.requestedComplete===true?'complète':x.requestedComplete===false?'inférieure à la demande':'non documentée')+'. Hors fenêtre : inconnu.'),
          gapList('Fermetures normales attestées',x.fermeturesConfirmees,g=>interval(g.from,g.to)+' · '+(g.provider||'Fournisseur non documenté')+' / '+(g.source||'Source non documentée')+(g.daysSha256?' · SHA-256 '+g.daysSha256:'')),
          gapList('Trous réels détectés',x.trousReels,g=>interval(g.from,g.to)+' · '+(g.reason||'Motif non documenté')),
          gapList('Intervalles non vérifiés',x.trousNonVerifies,g=>interval(g.from,g.to)+' · '+(g.reason||'Motif non documenté')),
          gapList('Segments réparés',x.segmentsRepares,g=>interval(g.from,g.to)+' · '+reportNum(g.count,0)+' bougies'),
          paragraph('SHA-256 données : '+(x.sha256||'Non documenté')),
          x.ohlcvProof?.status==='available'?e('div',null,
            paragraph('Empreinte OHLCV canonique ('+x.ohlcvProof.version+') : '+x.ohlcvProof.sha256),
            paragraph('Périmètre exact : '+[x.ohlcvProof.scope?.symbol,x.ohlcvProof.scope?.provider,x.ohlcvProof.scope?.timeframe].filter(Boolean).join(' · ')),
            paragraph('Fenêtre de clôtures : '+interval(x.ohlcvProof.window?.from,x.ohlcvProof.window?.to)+' (fin exclusive) · '+reportNum(x.ohlcvProof.window?.count,0)+' bougies. Comparer uniquement les mêmes fenêtres.'),
            x.ohlcvProof.providerEvidence&&paragraph('Fournisseur explicite sur '+reportNum(x.ohlcvProof.providerEvidence.explicitRows,0)+' bougies ; issu du périmètre sur '+reportNum(x.ohlcvProof.providerEvidence.scopedRows,0)+'. Aucune authentification indépendante de la source par cette empreinte.'),
            paragraph('Empreinte de valeurs, pas une validation de la parité avec le direct ni une qualification.')):
            paragraph('Empreinte OHLCV canonique : '+(x.ohlcvProof?.reason||'Non documentée dans cette preuve'))))));
  }
  function ResearchFees(e,r){
    const symbol=r.instrument?.symbol;
    const cfg=r.fees;
    const norm=typeof symbol==='string'?symbol.replace(/\//g,''):'';
    const fee=symbol&&(cfg?.parSymbole?.[symbol]||cfg?.parSymbole?.[norm]||cfg?.parSymbole?.['frx'+norm]);
    const fmt=(v,unit)=>Number.isFinite(v)?reportNum(v,10)+unit:'Non documenté';
    if(!fee)return e('p',{className:'research-muted'},'Frais et glissement de cet instrument : valeurs non documentées dans cette preuve. Le coût n’est pas supposé nul.');
    return e('div',null,e('p',{className:'research-muted'},'Hypothèses de coûts déclarées au moment du rejeu ; pas des mesures du courtier pour chaque opération.'),
      e('dl',{style:{display:'grid',gridTemplateColumns:'minmax(0,1fr) minmax(0,1fr)',gap:8}},
        ...[['Spread (unité de prix)',fmt(fee.spread,'')],['Commission par côté',fmt(Number.isFinite(fee.commissionPct)?fee.commissionPct*100:undefined,' %')],
          ['Glissement par exécution',fmt(fee.glissement,' unité(s) de prix')],['Part maximale du coût sur risque',fmt(Number.isFinite(cfg.partMax)?cfg.partMax*100:undefined,' %')]]
          .flatMap(([label,value])=>[e('dt',{key:label},label),e('dd',{key:label+'-v',style:{margin:0}},value)])));
  }
  function ResearchRobustness(e,r){
    const b=r.bootstrap;
    const pct=v=>Number.isFinite(v)?reportNum(v)+' %':'Non mesuré';
    const successful=b?.ok===true;
    return e('div',null,
      e('h5',null,'Bootstrap par blocs'),
      !b?e('p',{className:'research-muted'},'Résultats non documentés dans cette preuve.'):
        !successful?e('p',{className:'research-muted'},b.reason||'Robustesse non établie : motif non documenté.'):
          e('div',null,
            e('p',null,'Échantillon : '+reportNum(b.sample,0)+' trades · '+reportNum(b.iterations,0)+' simulations · Bloc : '+reportNum(b.block,0)),
            e('p',null,'Rendement simulé P05 / médiane / P95 : '+pct(b.returnPct?.p05)+' / '+pct(b.returnPct?.median)+' / '+pct(b.returnPct?.p95)),
            e('p',null,'Drawdown simulé médian / P95 : '+pct(b.maxDrawdownPct?.median)+' / '+pct(b.maxDrawdownPct?.p95)+' · Trajectoires historiques négatives : '+pct(b.negativePathsPct)),
            e('p',{className:'research-muted'},b.caveat||'Scénarios conditionnels aux résultats historiques, pas une probabilité de perte future.')),
      e('p',{className:'research-muted'},'Stress de coûts opérationnel et validation indépendante : non démontrés par ces seules preuves de recherche.'));
  }
  function WalkForwardReport(e,r,{nameFor=id=>id,exportProof,savedProof}={}){
    const folds=r.folds||[],m=r.outOfSample||{},c=r.coverage||{},n=folds.filter(f=>f.selected).length;
    const qualified=r.qualificationRecherche?.statut==='criteres_atteints',has=m.n>0,total=r.data?.count??c.candles,tail=c.unusedTail;
    const minimum=r.trainingCriteria?.minTrades,actual=c.validationCandlesExecuted??(Number.isFinite(c.test)?n*c.test:undefined);
    const card={border:'1px solid var(--border)',borderRadius:12,padding:14,minWidth:0,background:'var(--panel2)'};
    const grid={display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,155px),1fr))',gap:10};
    const muted={color:'var(--dim)',fontSize:12,lineHeight:1.55};
    const paragraph=(s,key)=>e('p',{key,style:muted},s);
    const metric=(label,value,hint)=>e('div',{key:label,style:{...card,padding:12}},paragraph(label),e('strong',{style:{display:'block',fontSize:21,overflowWrap:'anywhere'}},value),paragraph(hint));
    const section=(title,...children)=>e('section',{style:card},e('h4',{style:{margin:'0 0 12px',fontSize:15}},title),...children);
    const tiles=items=>e('div',{style:grid},...items.map(x=>metric(...x)));
    const title=qualified?'Critères historiques atteints':!folds.length?'Validation non documentée':!n?'Entraînement insuffisant':!has?'Validation sans trade clôturé':'Critères historiques non atteints';
    const explanation=qualified?'Les critères du test historique sont atteints. Ce résultat ne déclenche aucun signal.':!folds.length?'Le rapport ne contient pas les fenêtres nécessaires pour expliquer la sélection.':!n?'Aucun candidat retenu à l’entraînement. La stratégie n’a pas été évaluée sur les périodes de validation.':!has?'Des validations ont été lancées, mais aucun trade net clôturé ne permet de mesurer la rentabilité.':'Des trades ont été évalués hors entraînement, mais certains critères ne sont pas satisfaits.';
    const next=qualified?'Vérifier la version exacte et effectuer une validation indépendante avant toute autorisation de publication.':!n?'Consulter les motifs par cycle. Vérifier les règles et les frais. Tester un historique plus large ou d’autres instruments compatibles sans assouplir les critères pour obtenir un résultat.':!has?'Consulter les motifs de validation et contrôler les règles d’entrée.':'Lire les critères non atteints. Toute modification des règles constitue une nouvelle variante à tester séparément.';
    const steps=[['Historique',Number.isFinite(total)?reportNum(total,0)+' bougies':'Non documenté','Données obtenues'],['Entraînement',n+'/'+folds.length+' retenues','Sélection sur le passé'],['Validation',n?n+' fenêtre(s) lancée(s)':'Non lancée','Test sur une période distincte'],['Publication','Non autorisée','Recherche uniquement']];
    const financial=[['Trades clôturés',reportNum(m.n,0),'Opérations terminées en validation'],['Résultat net',has?reportNum(m.rTotal)+' R':'Non mesuré','Gain ou perte après frais'],['Profit Factor',has&&m.sansPerte===true?'Sans perte observée':has?reportNum(m.profitFactor):'Non mesuré','Gains divisés par pertes'],['Drawdown maximal',has?reportNum(m.maxDrawdownR)+' R':'Non mesuré','Plus forte baisse depuis un sommet'],['Taux de réussite',has&&Number.isFinite(m.winRate)?reportNum(m.winRate)+' %':'Non mesuré','Part des trades gagnants parmi gains et pertes'],['Espérance par trade',has?reportNum(m.expectancyR)+' R':'Non mesuré','Résultat net moyen par opération']];
    const coverage=[['Bougies obtenues',reportNum(total,0),'Demandées : '+reportNum(r.data?.requested??r.replayCoverage?.requested,0)],['Validation planifiée',reportNum(c.validationCandles,0),'Bougies réservées aux tests'],['Validation lancée',reportNum(actual,0),'Fenêtres lancées, pas preuve de rejeu intégral'],['Fin non planifiée',reportNum(tail,0),'Bougies hors du plan de fenêtres']];
    const bar=Number.isFinite(total)&&total>0&&Number.isFinite(tail)&&tail>=0&&tail<=total?e('div',{style:{marginTop:12}},e('div',{role:'img','aria-label':reportNum(total-tail,0)+' bougies planifiées, '+reportNum(tail,0)+' non planifiées',style:{height:10,borderRadius:8,background:'var(--border)',overflow:'hidden'}},e('div',{style:{height:'100%',width:100*(total-tail)/total+'%',background:'var(--ok)'}})),paragraph(reportNum((total-tail)*100/total,1)+' % dans le plan de fenêtres. Cela ne signifie pas que toutes ces bougies ont été évaluées.')):null;
    const training=t=>{
      const d=t.diagnostic,measured=t.n>0;
      const rows=d?[['Clôtures évaluées',d.evaluated],['Configurations détectées',d.candidates],['Entrées acceptées',d.entries],['Entrées refusées',d.rejectedAtOpen],['Doublons écartés',d.duplicates],...(Number.isFinite(d.qualityBlocked)?[['Clôtures bloquées par le filtre de volatilité',d.qualityBlocked]]:[])]:[];
      const diagnostics=rows.map(([label,v])=>e('div',{key:label,style:{display:'flex',justifyContent:'space-between',gap:8,padding:'6px 0',borderBottom:'1px solid var(--border)'}},e('span',null,label),e('strong',null,reportNum(v,0))));
      if(d?.openRejections){
        diagnostics.push(e('h5',{key:'opening'},'Pourquoi les entrées ont été refusées'));
        for(const [label,v] of [['Stop franchi ou risque invalide',d.openRejections.invalidRisk],['Premier objectif déjà dépassé',d.openRejections.pastFirstTarget],['Gain potentiel inférieur à deux fois le risque',d.openRejections.below2R],...(Number.isFinite(d.openRejections.unavailableTarget)?[['Objectif de sortie non disponible',d.openRejections.unavailableTarget]]:[]),...(Number.isFinite(d.openRejections.costAbove15Percent)?[['Coût non documenté ou supérieur à 15 % du risque',d.openRejections.costAbove15Percent]]:[])])diagnostics.push(paragraph(label+' : '+reportNum(v,0),label));
      }
      for(const [reason,v] of Object.entries(d?.byReason||{}).sort((a,b)=>b[1]-a[1]))diagnostics.push(paragraph(reason+' : '+reportNum(v,0)+' clôtures',reason));
      if(Object.keys(d?.byStage||{}).length){
        diagnostics.push(e('h5',{key:'sr-stages'},'Détail des étapes S/R'));
        diagnostics.push(paragraph('Une clôture est attribuée à l’étape la plus avancée observée. Ce ne sont pas des configurations uniques.','sr-stage-explanation'));
        for(const [label,v] of Object.entries(d.byStage).sort((a,b)=>b[1]-a[1]))diagnostics.push(paragraph(label+' : '+reportNum(v,0)+' clôtures','stage-'+label));
      }
      if(Array.isArray(d?.engineErrorReasons)&&d.engineErrorReasons.length){
        diagnostics.push(e('h5',{key:'engine-errors'},'Erreurs moteur · '+reportNum(d.engineErrors,0)));
        for(const [i,x] of d.engineErrorReasons.entries())diagnostics.push(paragraph(x.reason+' · '+reportNum(x.count,0)+' erreur(s) · '+reportDate(x.firstAt)+' → '+reportDate(x.lastAt),'err-'+i));
        if(d.omittedEngineErrors>0)diagnostics.push(paragraph('Autres erreurs non détaillées : '+reportNum(d.omittedEngineErrors,0),'err-others'));
      }
      const reasons=t.selectionReasons?.length?t.selectionReasons:[t.reason].filter(Boolean);
      return e('div',{key:t.id,style:{...card,margin:'8px 0'}},e('strong',{style:{overflowWrap:'anywhere'}},nameFor(t.id)),
        tiles([['Trades clôturés',reportNum(t.n,0),Number.isFinite(minimum)?'Minimum : '+minimum:'Minimum non documenté'],['Résultat net',measured?reportNum(t.rTotal)+' R':'Non mesuré','Après frais'],['Espérance',measured?reportNum(t.expectancyR)+' R':'Non mesuré','Positive requise'],['Profit Factor',measured&&t.sansPerte?'Sans perte observée':measured?reportNum(t.profitFactor):'Non mesuré','Gains / pertes'],['Drawdown',measured?reportNum(t.maxDrawdownR)+' R':'Non mesuré','Baisse maximale']]),
        ...reasons.map((x,i)=>e('p',{key:i},x)),d&&e('div',null,e('h5',null,'Parcours des configurations'),...diagnostics));
    };
    const cycleCards=folds.map((f,i)=>e('details',{key:i,open:(!n&&i===0)||undefined,style:{borderTop:'1px solid var(--border)',padding:'12px 0'}},
      e('summary',{style:{cursor:'pointer',fontWeight:650}},'Cycle '+(i+1)+' · '+(f.selected?'Candidat retenu':'Aucun candidat retenu')),
      paragraph('Entraînement : '+reportDate(f.trainFrom)+' → '+reportDate(f.trainTo)),
      paragraph('Validation : '+reportDate(f.testFrom)+' → '+reportDate(f.testTo)+' · '+(f.selected?'lancée':'non lancée')),
      ...(f.training||[]).map(training),
      f.validation&&e('div',{style:card},e('h5',null,'Résultats de validation de ce cycle'),tiles([['Trades clôturés',reportNum(f.validation.n,0),'Sur cette période'],['Résultat net',f.validation.n>0?reportNum(f.validation.rTotal)+' R':'Non mesuré','Après frais'],['Profit Factor',f.validation.n>0&&f.validation.sansPerte?'Sans perte observée':f.validation.n>0?reportNum(f.validation.profitFactor):'Non mesuré','Gains / pertes'],['Drawdown',f.validation.n>0?reportNum(f.validation.maxDrawdownR)+' R':'Non mesuré','Baisse maximale']])),
      f.diagnostic?.engineErrorReasons?.length>0&&e('div',{style:card},e('h5',null,'Erreurs moteur en validation : '+reportNum(f.diagnostic.engineErrors,0)),...f.diagnostic.engineErrorReasons.map((x,i)=>paragraph(x.reason+' · '+reportNum(x.count,0)+' erreur(s) · '+reportDate(x.firstAt)+' → '+reportDate(x.lastAt),'val-err-'+i))),
      Number.isFinite(f.diagnostic?.qualityBlocked)&&paragraph('Clôtures de validation bloquées par le filtre de volatilité : '+reportNum(f.diagnostic.qualityBlocked,0)),
      paragraph(f.reason||(f.validation?.n!=null?f.validation.n+' trades clôturés en validation.':'Résultat de validation non documenté.'))));
    const persistence=savedProof?.id?{persisted:true,id:savedProof.id}:r.persistence;
    const evidenceId=persistence?.id||r.data?.sha256||r.candidates?.[0]?.sha256||'rapport';
    const evidence=[];
    if(r.preparation)evidence.push(paragraph('Préparation : '+(r.preparation.regle?.libelle||r.preparation.origine||'Non documentée')));
    for(const p of r.candidates||[])evidence.push(e('p',{key:p.id,style:{overflowWrap:'anywhere'}},nameFor(p.id)+' · '+proofVersionLabel(p)+' · '+(p.raisonVersion||'')+' · Empreinte '+(p.sha256||'—')));
    if(persistence)evidence.push(e('p',{style:{overflowWrap:'anywhere'}},persistence.persisted?'Preuve enregistrée dans PostgreSQL · '+persistence.id:'Preuve non enregistrée : '+(persistence.reason||'raison inconnue')));
    for(const [label,v] of [['SHA-256 fiche',r.evidence?.ficheHash],['SHA-256 frais',r.evidence?.feeHash],['SHA-256 données',r.data?.sha256]])if(v)evidence.push(e('p',{key:label,style:{overflowWrap:'anywhere'}},label+' : '+v));
    if(r.evidence?.archiveProof){
      const a=r.evidence.archiveProof;
      evidence.push(paragraph((a.partial?'Recherche partielle : '+reportNum(a.partial.days)+' jours continus sur 90 demandés · '+reportDate(a.partial.start)+' → '+reportDate(a.partial.end)+' · période antérieure exclue, '+a.partial.unattestedPages.length+' segment(s) non attesté(s). Aucune qualification officielle.':'Archive 90 jours figée')+' · 30 j entraînement / 7 j validation · fin '+reportDate(a.end)+' · preuve '+a.manifestHash));
    }
    if(r.evidence?.ohlcvManifest)evidence.push(paragraph('Manifeste des séries de recherche ('+r.evidence.ohlcvManifest.version+') : '+(r.evidence.ohlcvManifest.sha256||'empreinte canonique partielle, non consolidée')+' · fenêtre de rejeu et chauffe distinctes.'));
    if(r.evidence?.ficheId)evidence.push(paragraph('Identifiant de fiche : '+r.evidence.ficheId));
    const exportButton=label=>exportProof&&e('button',{type:'button',className:'btn ghost sm',onClick:()=>exportProof(r,evidenceId)},label);
    const reasons=r.qualificationRecherche?.motifs||[];
    return e('article',{'aria-label':'Rapport de backtest',className:'workspace-backtest-report',style:{display:'grid',gap:14,marginTop:14,minWidth:0}},
      e('header',{className:'workspace-report-verdict',style:{...card,borderLeft:'4px solid '+(qualified?'var(--ok)':'var(--warn)'),padding:16}},
        paragraph('Résultat du backtest · '+(r.mode==='variante_recherche'?'Variante expérimentale':r.mode==='fiche_exacte_recherche'?'Fiche exacte':'Recherche')),
        e('h3',{style:{fontSize:20,margin:'8px 0'}},title),
        r.candidates?.[0]&&e('strong',{style:{overflowWrap:'anywhere'}},nameFor(r.candidates[0].id)),
        paragraph(proofScopeLabel(r)),
        e('p',{style:{lineHeight:1.6}},explanation),paragraph('Aucun signal ni ordre autorisé par ce test. '+(persistence?.persisted===true?'Preuve enregistrée.':persistence?'Enregistrement non confirmé.':'Persistance non documentée.')),exportButton('Exporter les preuves JSON')),
      section('Déroulement du test',tiles(steps),paragraph('Les fenêtres d’entraînement peuvent se chevaucher. Les validations sont distinctes.')),
      section('Performances hors entraînement',tiles(financial),!has&&paragraph('Aucun trade clôturé : la rentabilité est non mesurable, et non égale à zéro.'),paragraph('1 R = le risque initial d’une opération, pas le solde du compte.')),
      section('Couverture des données',tiles(coverage),bar,paragraph('Entraînement : '+reportNum(c.train??r.evidence?.train,0)+' bougies par fenêtre · Validation : '+reportNum(c.test??r.evidence?.test,0)+' · '+folds.length+' cycle(s) planifié(s).'),r.evidence?.windowPlan&&paragraph('Protocole : '+r.evidence.windowPlan.version+' · '+reportNum(r.evidence.windowPlan.trainHours)+' h d’entraînement ('+reportNum(r.evidence.windowPlan.trainH4Equivalent)+' périodes H4), '+reportNum(r.evidence.windowPlan.testHours)+' h de validation. '+(r.evidence.windowPlan.mode==='limited_research'?'Diagnostic limité : pas le protocole de 30 jours.':'Recherche étendue uniquement.')),
        paragraph('Source : '+(r.data?.source||'Non documentée')),HistoryCoverage(e,r)),
      section('Frais et glissement',ResearchFees(e,r)),
      section('Résultats de robustesse',ResearchRobustness(e,r)),
      section('Motifs par cycle',!reasons.length&&paragraph(qualified?'Aucun critère historique non satisfait dans ce verdict.':'Motif de qualification non documenté.'),Number.isFinite(minimum)&&paragraph('Sélection : au moins '+minimum+' trades clôturés en entraînement et une espérance nette positive.'),reasons.length>0&&e('ul',null,...reasons.map((x,i)=>e('li',{key:i},x))),...cycleCards),
      section('Prochaine étape',e('p',{style:{lineHeight:1.6}},next),paragraph(r.limite||'Recherche historique uniquement. Aucun gain futur garanti.')),
      e('details',{style:card},e('summary',{style:{cursor:'pointer',fontWeight:650}},'Détails techniques et preuves du rejeu versionné'),...evidence,exportButton('Exporter JSON complet')));
  }

  function ResearchProofHistoryEntry(e,p,{nameFor=id=>id,exportProof}={}){
    const r=p?.payload;
    if(!r||!['fiche_exacte_recherche','variante_recherche'].includes(r.mode)||r.publicationAutorisee!==false)
      return e('p',{key:p?.id,role:'alert'},'Preuve de recherche illisible ou incompatible ; aucun verdict affiché.');
    const strategy=r.candidates?.map(c=>nameFor(c.id)).filter(Boolean).join(', ')||(r.evidence?.ficheId?nameFor(r.evidence.ficheId):'Stratégie non documentée');
    const versions=(r.candidates||[]).map(proofVersionLabel).join(', ')||'Version inconnue';
    const units=[...new Set(researchCoverageRows(r).map(x=>x.timeframe).filter(Boolean))];
    const requested=r.data?.requested??r.replayCoverage?.requested;
    return e('article',{key:p.id,className:'research-result',style:{overflowWrap:'anywhere'}},
      e('strong',null,proofScopeLabel(r)+' · '+proofCreatedDate(p.created_at)),
      e('p',null,strategy+' · '+(r.mode==='fiche_exacte_recherche'?'Rejeu de la fiche exacte':'Variante de recherche')+' · '+versions),
      e('p',null,'Unités du rejeu : '+(units.length?units.join(', '):'Non documentées')+' · '+reportNum(r.data?.count,0)+' bougies obtenues / '+reportNum(requested,0)+' demandées'),
      e('p',null,reportNum(r.outOfSample?.n,0)+' trades clôturés OOS · '+proofHistoryStatus(r)),
      e('p',{className:'research-muted'},'Publication non autorisée. Ne constitue pas une qualification opérationnelle.'),
      e('details',null,e('summary',null,'Lire le rapport enregistré'),WalkForwardReport(e,r,{nameFor,exportProof,savedProof:p})),
      exportProof&&e('button',{type:'button',className:'btn ghost sm',onClick:()=>exportProof(r,p.id)},'Exporter JSON'));
  }

  function researchPath(p){
    const expected='/backtest/walk-forward'+(p.supplyDemand?'/supply-demand':p.srRetest?'/sr-retest':p.universal?'/universal':'');
    if(p.liaison&&p.liaison.endpoint!==expected)throw Error('Le moteur lié à cette fiche ne correspond pas au rejeu demandé.');
    return expected;
  }
  const researchSnapshot=p=>p.liaison?.ficheSha256?{ficheSha256:p.liaison.ficheSha256}:{};
  function assertResearchSnapshot(p,report){
    if(p.liaison?.ficheSha256&&(report.mode!=='variante_recherche'||report.publicationAutorisee!==false||
      report.evidence?.ficheHash!==p.liaison.ficheSha256))
      throw Error('Preuve incohérente : le rejeu ne correspond pas à la version de recherche sélectionnée.');
  }

  // The server verifies and freezes the 90-day archive. Prefer the MTF
  // protocol for supported specialists; keep short tests explicitly available.
  const specialist90dScope=symbol=>/^R_(10|25|50|75|100|150)$/.test(String(symbol).trim());
  const quantTimeframes=Object.freeze({'1m':60000,'5m':300000,'15m':900000,'30m':1800000,'1h':3600000,'2h':7200000,'4h':14400000,'8h':28800000,'1d':86400000});
  const integratedHistoryCount=(length,tf)=>length==='90d'&&Object.hasOwn(quantTimeframes,tf)?
    Math.min(50000,Math.max(1000,Math.ceil(90*86400000/quantTimeframes[tf]))):Number(length);
  const batchKey=x=>JSON.stringify([x.provider,x.symbol]);
  const batchLimit=8;
  function batchCatalogue(symbols){
    const unique=new Map();
    for(const x of Array.isArray(symbols)?symbols:[]){
      if(x&&typeof x.symbol==='string'&&x.symbol.trim()&&['deriv','binance','yahoo'].includes(x.provider))
        unique.set(batchKey(x),{symbol:x.symbol,provider:x.provider,label:x.label||x.name||x.symbol});
    }
    return [...unique.values()];
  }
  function archiveSyncError(response,d,scope){
    const h=d?.historyQuality;
    const rawId=d?.requestId||response?.headers?.get?.('X-Request-ID');
    const id=typeof rawId==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(rawId)?rawId:null;
    const timeoutMsg=(response.status===524||response.status===504)
      ?`Délai serveur/Cloudflare dépassé (HTTP ${response.status}) : la synchronisation de ${scope?.requested||''} bougies a dépassé 100 s. Essaie avec 1 200 bougies ou réessaie.`
      :null;
    const reason=typeof d?.error==='string'&&d.error.trim()?d.error:(timeoutMsg||`Synchronisation refusée (HTTP ${response.status}) : le serveur n’a pas fourni de diagnostic exploitable.`);
    const details=[...(Array.isArray(h?.trousNonVerifies)?h.trousNonVerifies:[]),...(Array.isArray(h?.trousReels)?h.trousReels:[])].slice(0,3).map(g=>{
      const stamp=n=>Number.isFinite(n)&&Number.isFinite(new Date(n).getTime())?new Date(n).toISOString().replace('T',' ').slice(0,16)+' UTC':'date inconnue';
      return stamp(g.from)+' → '+stamp(g.to)+' : '+(typeof g.reason==='string'?g.reason.slice(0,250):'motif non documenté');
    }).join(' ; ');
    return reason+' · '+[scope.symbol,scope.provider,scope.tf,scope.requested+' bougies'].join(' / ')+(h?' · '+h.timeframe+' : '+h.count+'/'+h.requested+' bougies, '+(h.trousReels?.length??0)+' trous réels, '+(h.trousNonVerifies?.length??0)+' intervalles non vérifiés, '+(h.segmentsRepares?.length??0)+' réparations':'')+(Number.isInteger(d?.vendorStatus)?' · Fournisseur HTTP '+d.vendorStatus:'')+(typeof d?.providerCode==='string'&&/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(d.providerCode)?' · Code fournisseur '+d.providerCode:'')+(details?' · '+details:'')+(id?' · Réf. '+id:'');
  }
  async function batchRequest(api,path,body){
    const r=await api(path,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const d=await r.json().catch(()=>({}));
    if(!r.ok||d.success===false)throw Error(path==='/market/archive/sync'?archiveSyncError(r,d,{...body,requested:body?.nombre}):d.error||('HTTP '+r.status));
    return d;
  }
  async function runInstrumentBatch(api,{instruments,strategyId,tf,source,count,sync},update=()=>{}){
    if(!Array.isArray(instruments)||!instruments.length||instruments.length>batchLimit||batchCatalogue(instruments).length!==instruments.length||!strategyId)
      throw Error('Sélection invalide : 1 à '+batchLimit+' instruments distincts et une fiche requis.');
    const rows=[];
    for(const item of instruments){
      const scope={symbol:item.symbol,provider:item.provider,tf};
      const row={...scope,status:'running'};
      update([...rows,row]);
      try{
        const d=await batchRequest(api,'/backtest/walk-forward/candidates?'+new URLSearchParams(scope));
        const p=d.candidats?.find(x=>x.id===strategyId);
        if(!p?.eligible||d.blocage){
          Object.assign(row,{status:'blocked',reason:d.blocage?.message||p?.motif||'Fiche non admissible sur cet instrument'});
        }else{
          const specialized=p.supplyDemand||p.srRetest;
          if(source==='archive'&&sync)await batchRequest(api,'/market/archive/sync',{...scope,nombre:count,multiTimeframe:!!specialized,...(!specialized?{strategyId}:{})});
          const report=await batchRequest(api,researchPath(p),{
            ...scope,source,bougies:source==='archive'?count:800,pas:1,strategyIds:[strategyId],...((specialized||p.universal)?{strategyId,...researchSnapshot(p)}:{})
          });
          if(report.instrument?.symbol!==scope.symbol||report.instrument?.provider!==scope.provider||report.instrument?.timeframe!==scope.tf)
            throw Error('Identité du résultat différente de la sélection');
          assertResearchSnapshot(p,report);
          Object.assign(row,{status:'done',report});
        }
      }catch(err){Object.assign(row,{status:'error',reason:err.message||'Calcul indisponible'});}
      rows.push({...row});update([...rows]);
    }
    return rows;
  }
  function InstrumentBatchPanel({api,exportProof,onBusy,locked}){
    const {useState,useEffect}=global.React,e=global.React.createElement;
    const [catalog,setCatalog]=useState([]),[keys,setKeys]=useState([]),[filter,setFilter]=useState(''),
      [provider,setProvider]=useState('all'),[tf,setTf]=useState('5m'),[source,setSource]=useState('archive'),
      [count,setCount]=useState('2400'),[sync,setSync]=useState(true),[strategy,setStrategy]=useState(''),
      [choices,setChoices]=useState([]),[rows,setRows]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),
      [loaded,setLoaded]=useState(false);
    useEffect(()=>{
      let current=true;
      batchRequest(api,'/market/symbols').then(d=>{if(current){setCatalog(batchCatalogue(d.symbols));setLoaded(true);}},err=>{if(current){setError(err.message);setLoaded(true);}});
      return ()=>{current=false;};
    },[api]);
    const picked=catalog.filter(x=>keys.includes(batchKey(x)));
    const first=picked[0],scope=first?new URLSearchParams({symbol:first.symbol,provider:first.provider,tf}).toString():'';
    useEffect(()=>{
      let current=true;
      setChoices([]);
      if(scope)batchRequest(api,'/backtest/walk-forward/candidates?'+scope).then(d=>{
        if(current)setChoices(Array.isArray(d.candidats)?d.candidats:[]);
      },err=>{if(current)setError(err.message);});
      return ()=>{current=false;};
    },[api,scope]);
    const visible=catalog.filter(x=>(provider==='all'||x.provider===provider)&&[x.symbol,x.label,x.provider].join(' ').toLowerCase().includes(filter.toLowerCase()));
    const run=async()=>{
      if(busy||locked||!picked.length||!choices.some(x=>x.id===strategy))return;
      setBusy(true);onBusy?.(true);setError('');setRows([]);
      try{await runInstrumentBatch(api,{instruments:picked,strategyId:strategy,tf,source,count:Number(count),sync},setRows);}
      catch(err){setError(err.message);}
      finally{setBusy(false);onBusy?.(false);}
    };
    const select=(value,onChange,options)=>e('select',{className:'inp',disabled:busy,value,onChange:ev=>onChange(ev.target.value)},...options.map(([v,label])=>e('option',{key:v,value:v},label)));
    const labels={running:'Calcul en cours',blocked:'Non admissible',error:'Erreur',done:'Recherche terminée'};
    return e('section',{className:'panel',style:{padding:18},'aria-label':'Qualification multi-instruments'},
      e('h3',null,'Qualification multi-instruments'),
      e('p',{className:'research-muted'},'Choisis jusqu’à '+batchLimit+' instruments du catalogue. Même fiche et unité de déclenchement, frais et résultat vérifiés séparément. Recherche uniquement.'),
      e('div',{style:{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))',gap:8}},
        e('label',null,'Rechercher un instrument',e('input',{className:'inp',disabled:busy,value:filter,placeholder:'XAUUSD, R_75…',onChange:ev=>setFilter(ev.target.value)})),
        e('label',null,'Fournisseur',select(provider,setProvider,[['all','Tous'],['deriv','Deriv'],['binance','Binance'],['yahoo','Yahoo']])),
        e('label',null,'Timeframe',select(tf,setTf,Object.keys(quantTimeframes).map(x=>[x,x]))),
        e('label',null,'Source',select(source,setSource,[['archive','Archive locale'],['live','Fournisseur live']]))
      ),
      e('p',null,keys.length+'/'+batchLimit+' sélectionnés'),
      e('div',{style:{display:'flex',gap:8,flexWrap:'wrap'}},
        e('button',{type:'button',className:'btn ghost',disabled:busy||keys.length>=batchLimit||!visible.length,onClick:()=>setKeys(old=>[...new Set([...old,...visible.map(batchKey)])].slice(0,batchLimit))},'Sélectionner les résultats (max. '+batchLimit+')'),
        e('button',{type:'button',className:'btn ghost',disabled:busy||!keys.length,onClick:()=>setKeys([])},'Tout désélectionner')),
      e('div',{style:{maxHeight:220,overflowY:'auto',display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:8,margin:'12px 0'}},
        ...visible.map(x=>e('label',{key:batchKey(x),style:{display:'flex',gap:8,alignItems:'center'}},e('input',{type:'checkbox',checked:keys.includes(batchKey(x)),disabled:busy||(!keys.includes(batchKey(x))&&keys.length>=batchLimit),onChange:ev=>setKeys(old=>ev.target.checked?[...new Set([...old,batchKey(x)])].slice(0,batchLimit):old.filter(k=>k!==batchKey(x)))}),x.label+' · '+x.symbol+' ('+x.provider+')'))),
      !visible.length&&e('p',{role:'status'},loaded?'Aucun instrument correspondant.':'Chargement du catalogue…'),
      picked.length>0&&e('p',{className:'research-muted'},'Sélection : '+picked.map(x=>x.symbol+' ('+x.provider+')').join(' · ')),
      e('div',{style:{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))',gap:8}},
        e('label',null,'Ma stratégie enregistrée',select(strategy,setStrategy,[['','Choisir une fiche'],...choices.map(x=>[x.id,x.titre||x.id])])),
        source==='archive'&&e('label',null,'Profondeur par instrument',select(count,setCount,[['2400','2 400 bougies'],['5000','5 000 bougies'],['10000','10 000 bougies']])),
        source==='archive'&&e('label',null,e('input',{type:'checkbox',disabled:busy,checked:sync,onChange:ev=>setSync(ev.target.checked)}),' Synchroniser avant le test')),
      e('button',{type:'button',className:'btn primary',disabled:busy||locked||!picked.length||!choices.some(x=>x.id===strategy),onClick:run},busy?'Qualification en cours…':'Lancer les '+picked.length+' backtests'),
      error&&e('p',{role:'alert'},error),
      rows.length>0&&e('div',{className:'research-table-wrap'},e('table',{className:'research-table'},
        e('thead',null,e('tr',null,...['Instrument','Fournisseur','État','Trades en validation','Résultat net (R)','Profit Factor','Drawdown (R)','Preuve'].map(x=>e('th',{key:x},x)))),
        e('tbody',null,...rows.map(x=>{
          const m=x.report?.outOfSample||{},q=x.report?.qualificationRecherche;
          return e('tr',{key:batchKey(x)},e('td',null,x.symbol+' · '+x.tf),e('td',null,x.provider),
            e('td',null,labels[x.status],x.reason&&e('small',null,' · '+x.reason),q&&e('small',null,q.statut==='criteres_atteints'?' · Critères historiques atteints':' · Qualification non établie')),
            e('td',null,m.n??'—'),e('td',null,m.n>0?reportNum(m.rTotal):'Non mesuré'),e('td',null,m.n>0&&m.sansPerte?'Sans perte observée':m.n>0?reportNum(m.profitFactor):'Non mesuré'),e('td',null,m.n>0?reportNum(m.maxDrawdownR):'Non mesuré'),
            e('td',null,x.report&&e('button',{type:'button',className:'btn ghost sm',onClick:()=>exportProof(x.report,x.report.persistence?.id||x.symbol)},'JSON'),x.report&&e('small',null,x.report.persistence?.persisted?' · Enregistrée':' · Non confirmée')));
        })))),
      rows.length>0&&e('p',{className:'research-muted'},rows.filter(x=>x.status==='done').length+' rapport(s) terminé(s) · '+rows.filter(x=>x.report?.qualificationRecherche?.statut==='criteres_atteints').length+' aux critères historiques atteints · '+rows.filter(x=>['blocked','error'].includes(x.status)).length+' bloqué(s) ou en erreur. Aucun signal autorisé.'),
      ...rows.filter(x=>x.report).map(x=>e('details',{key:'report:'+batchKey(x),style:{marginTop:10,border:'1px solid var(--border)',borderRadius:10,padding:12}},e('summary',{style:{cursor:'pointer'}},'Lire le rapport complet · '+x.symbol+' ('+x.provider+')'),WalkForwardReport(e,x.report,{nameFor:id=>choices.find(p=>p.id===id)?.titre||id,exportProof})))
    );
  }

  function QuantLabPage({ api }) {
    const React = global.React;
    const { useState, useEffect, useCallback } = React;
    const e = React.createElement;

    const [quant, setQuant] = useState(null);
    const [simulation, setSimulation] = useState(null);
    const [simulationError, setSimulationError] = useState('');
    const [modele, setModele] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    // Walk-Forward Backtest state
    const [wfSymbol, setWfSymbol] = useState('frxXAUUSD');
    const [wfProvider, setWfProvider] = useState('deriv');
    const [wfTf, setWfTf] = useState('5m');
    const [wfSource, setWfSource] = useState('live');
    const [wfStrategyId, setWfStrategyId] = useState('');
    const [wfRunning, setWfRunning] = useState(false);
    const [sdSettings, setSdSettings] = useState({});
    const [sdManual, setSdManual] = useState(false);
    const sdNumber = k => typeof sdSettings[k]==='string' && sdSettings[k].trim()!=='' ? Number(sdSettings[k].replace(',','.')) : NaN;
    const sdBound = (k, a, b, integer=false) => {
      const n=sdNumber(k);
      return Number.isFinite(n)&&n>=a&&n<=b&&(!integer||Number.isInteger(n));
    };
    const sdExits=['tp1','tp2','tp3'].map(sdNumber);
    const sdReady=sdBound('pivot',1,8,true)&&sdBound('baseAtrMax',.0001,2)&&sdBound('rejetMecheRatio',.0001,5)&&
      ['H4','H1','M15','M5'].includes(sdSettings.atrStopUT)&&['cloture','retest'].includes(sdSettings.modeEntree)&&
      (sdSettings.modeEntree!=='retest'||sdBound('seuilRetestAtr',0,1)&&sdBound('delaiRetestM5',1,12,true))&&
      ['tp1','tp2','tp3'].every(k=>sdBound(k,0,100,true))&&sdExits.reduce((a,b)=>a+b,0)===100&&sdExits[1]+sdExits[2]>0;
    const sdField = (key,label,choices) => {
      const props={className:'inp',disabled:wfRunning,value:sdSettings[key]||'',onChange:ev=>{
        const val=ev.target.value;
        setSdSettings(p=>({...p,[key]:val}));setWfError('');setWfResult(null);
      }};
      return e('label',{key,style:{display:'grid',gap:4}},label,choices
        ?e('select',props,e('option',{value:''},'Choisir'),...choices.map(x=>e('option',{key:x,value:x},x)))
        :e('input',{...props,inputMode:'decimal'}));
    };
    const [wfError, setWfError] = useState('');
    const [wfResult, setWfResult] = useState(null);
    const [wfCandidates, setWfCandidates] = useState(null);
    const [wfRefresh, setWfRefresh] = useState(0);
    const [wfCatalog, setWfCatalog] = useState([]);
    const [wfSyncing, setWfSyncing] = useState(false);
    const [historyLength,setHistoryLength]=useState('2400');
    const [mtfLength,setMtfLength]=useState('2400');
    const [archive90d,setArchive90d]=useState(null);
    const historyCount=integratedHistoryCount(historyLength,wfTf);
    const [wfSyncMsg, setWfSyncMsg] = useState('');
    const [qualifying, setQualifying] = useState(false);
    const [qualResults, setQualResults] = useState(null);
    const [loopRunning, setLoopRunning] = useState(false);
    const [loopResults, setLoopResults] = useState(null);
    const [proofHistory,setProofHistory]=useState(null);
    const [proofRefresh,setProofRefresh]=useState(0);
    const [batchBusy,setBatchBusy]=useState(false);
    const [section,setSection]=useState('qualification');
    const weeklyOnly=wfTf==='1w';
    useEffect(()=>{if(weeklyOnly&&!global.weeklyDataAvailable?.(wfProvider,wfSymbol.trim()))setWfTf('5m');},[wfProvider,wfSymbol,weeklyOnly]);
    const scope = !weeklyOnly&&wfSymbol.trim() ? new URLSearchParams({symbol:wfSymbol.trim(),provider:wfProvider,tf:wfTf}).toString() : '';
    const scoped = scope && wfCandidates?.scope === scope ? wfCandidates : null;
    const fiches = scoped?.list || [];
    const eligible = fiches.filter(p => p.eligible === true);
    const blocked = (scoped?.list || []).filter(p => p.eligible !== true);
    const selected = fiches.find(p => p.id === wfStrategyId);
    const can90d=!!(selected?.eligible&&(selected.supplyDemand||selected.srRetest)&&wfProvider==='deriv'&&wfTf==='5m'&&specialist90dScope(wfSymbol));
    const is90d=mtfLength==='25920',partial90d=is90d&&can90d&&archive90d?.status==='failed'&&!!archive90d.continuousResearch&&archive90d.symbol===wfSymbol.trim()&&wfSource==='archive',ready90d=partial90d||is90d&&can90d&&archive90d?.status==='completed'&&archive90d.symbol===wfSymbol.trim()&&wfSource==='archive';
    useEffect(()=>{if(is90d&&scoped&&(!can90d||wfSource!=='archive'))setMtfLength('2400');},[is90d,can90d,scoped,wfSource]);
    const proofScope=selected?.id||'';
    useEffect(()=>{
      let current=true;
      if(!proofScope){setProofHistory(null);return undefined;}
      setProofHistory({id:proofScope,loading:true});
      (async()=>{
        try{
          const r=await api('/backtest/research-proofs?'+new URLSearchParams({ficheId:proofScope}));
          const d=await r.json();
          if(!r.ok||!Array.isArray(d.proofs))throw Error(d.error||'Historique indisponible');
          if(current)setProofHistory({id:proofScope,rows:d.proofs});
        }catch(err){if(current)setProofHistory({id:proofScope,error:err.message});}
      })();
      return ()=>{current=false;};
    },[api,proofScope,proofRefresh]);
    const exportProof=(report,id)=>{
      const blob=new Blob([JSON.stringify(report,null,2)],{type:'application/json'});
      const url=URL.createObjectURL(blob),a=document.createElement('a');
      a.href=url;a.download='5trade-backtest-'+String(id).slice(0,12)+'.json';a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    };
    useEffect(() => {
      let current = true;
      batchRequest(api, '/market/symbols')
        .then(d => { if (current) setWfCatalog(batchCatalogue(d.symbols)); })
        .catch(() => {});
      return () => { current = false; };
    }, [api]);
    useEffect(() => {
      const ls = global.FiveTradeLiveStream;
      if (!ls || typeof ls.subscribe !== 'function') return undefined;
      return ls.subscribe((ev) => {
        if (['archive.synced', 'strategy.updated'].includes(ev?.type)) setWfRefresh(n => n + 1);
      });
    }, []);
    useEffect(() => {
      let current = true;
      if (!scope) setWfCandidates(null);
      if (!scope) return undefined;
      const timer = setTimeout(async () => {
        try {
          const r = await api('/backtest/walk-forward/candidates?' + scope);
          const d = await r.json();
          if (!r.ok || !Array.isArray(d.candidats)) throw new Error(d.error || 'Stratégies indisponibles.');
          if (current) setWfCandidates({scope,list:d.candidats,blocage:d.blocage || null});
        } catch (err) {
          if (current) setWfCandidates({scope,list:[],error:err.message || 'Stratégies indisponibles.'});
        }
      }, 200);
      return () => { current = false; clearTimeout(timer); };
    }, [api, scope, wfRefresh]);

    useEffect(() => {
      setWfError('');
      setWfResult(null);setQualResults(null);setLoopResults(null);setWfSyncMsg('');
    }, [scope,weeklyOnly]);

    const load = useCallback(async () => {
      setLoading(true);
      setError('');
      try {
        const [qRes, mRes, pRes] = await Promise.all([api('/trades/quant-metrics'), api('/modele'),
          Promise.resolve().then(()=>api('/performance',{cache:'no-store'})).catch(()=>null)]);
        const pData = pRes?.ok ? await pRes.json().catch(()=>null) : null;
        const pOk = pData?.success === true && pData.mode === 'signaux_simules' && pData.ordersExecuted === false;
        setSimulation(pOk?pData:null);
        setSimulationError(pOk?'':'Performance des signaux simulés indisponible.');
        const qData = await qRes.json().catch(() => ({}));
        const mData = await mRes.json().catch(() => ({}));
        if (!qRes.ok || qData.success === false) throw new Error(qData.error || 'Métriques quant indisponibles');
        setQuant(qData);
        setModele(mRes.ok && mData?.success ? mData : null);
      } catch (err) {
        setError(err.message || 'Erreur lors du chargement Quant Lab');
      } finally {
        setLoading(false);
      }
    }, [api]);

    useEffect(() => { load(); }, [load]);

    const runWalkForward = async (ev, regleRechercheId) => {
      ev.preventDefault();
      if (weeklyOnly||wfRunning||batchBusy) return;
      if (!selected) {
        setWfError('Choisissez une stratégie admissible pour ce marché et cette unité.');
        return;
      }
      if(is90d&&!ready90d){setWfError('Finalisez la synchronisation attestée de 90 jours avant le rejeu.');return;}
      if (!selected.eligible || scoped?.blocage || (selected.supplyDemand && !selected.sourceV1 && sdManual && !sdReady)) return;
      setWfRunning(true);
      setWfError('');
      setWfResult(null);
      try {
        const r = await api(researchPath(selected), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbol: wfSymbol.trim(),
            provider: wfProvider,
            tf: wfTf,
            source: wfSource,
            strategyIds: [selected.id],
            ...(regleRechercheId?{regleRechercheId}:{}),
            ...((selected.supplyDemand||selected.srRetest||selected.universal)?{strategyId:selected.id,...researchSnapshot(selected)}:{}),
            ...(selected.supplyDemand&&!selected.sourceV1&&sdManual?{reglages:{
              pivot:sdNumber('pivot'),baseAtrMax:sdNumber('baseAtrMax'),rejetMecheRatio:sdNumber('rejetMecheRatio'),
              atrStopUT:sdSettings.atrStopUT,modeEntree:sdSettings.modeEntree,seuilRetestAtr:sdNumber('seuilRetestAtr'),
              delaiRetestM5:sdNumber('delaiRetestM5'),sorties:sdExits}}:{}),
            bougies: wfSource === 'archive' ? Number(mtfLength) : ((selected.universal||selected.supplyDemand||selected.srRetest)?800:2400),
            ...(ready90d?{archiveJobId:archive90d.id,...(partial90d?{continuousResearch:true}:{})}:{}),
            pas: 1
          })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.success === false) {
          const timeoutMsg = (r.status === 524 || r.status === 504)
            ? `Délai Cloudflare dépassé (HTTP ${r.status}, > 100 s) : le rejeu de ${mtfLength} bougies a pris trop de temps. Essaie 5 000 bougies.`
            : null;
          throw new Error(d.error || timeoutMsg || `Walk-forward refusé (HTTP ${r.status})`);
        }
        assertResearchSnapshot(selected,d);
        setWfResult(d);
        if(d.persistence?.persisted)setProofRefresh(n=>n+1);
      } catch (err) {
        setWfError(err.message || 'Erreur lors du backtest walk-forward');
      } finally {
        setWfRunning(false);
      }
    };

    const syncArchive = async () => {
      if (weeklyOnly||wfSyncing || batchBusy || !wfSymbol.trim()) return;
      setWfSyncing(true);
      setWfSyncMsg('');
      setWfError('');
      try {
        if(is90d){
          if(!can90d)throw Error('90 jours : fiche spécialiste et Volatility Deriv M5 requis.');
          const payload={symbol:wfSymbol.trim(),provider:wfProvider,tf:wfTf,strategyId:selected.id};
          let d=await batchRequest(api,'/market/archive/research-90d',payload);
          if(!d.id)throw Error('Synchronisation 90 jours non confirmée.');
          setArchive90d(d);
          for(let i=0;d.status!=='completed'&&d.status!=='failed'&&d.status!=='cancelled'&&i<144;i++){
            setWfSyncMsg('Synchronisation serveur : '+d.segmentsDone+'/'+d.segmentsTotal+' segments vérifiés. Elle continue si vous fermez cette page.');
            await new Promise(resolve=>setTimeout(resolve,5000));
            d=await batchRequest(api,'/market/archive/research-90d/'+encodeURIComponent(d.id));
            setArchive90d(d);
          }
          if(d.status==='failed'&&d.continuousResearch){
            setWfSource('archive');setWfResult(null);setQualResults(null);setLoopResults(null);
            setWfSyncMsg('90 jours incomplets : '+d.segmentsDone+'/'+d.segmentsTotal+' segments attestés. Rejeu distinct disponible : '+reportNum(d.continuousResearch.days)+' jours continus, '+d.continuousResearch.maxFolds+' cycles de 30 j / 7 j. Recherche uniquement. '+(d.error||''));
            return;
          }
          if(d.status==='failed'||d.status==='cancelled'){setWfSyncMsg('Archive incomplète : '+d.segmentsDone+'/'+d.segmentsTotal+' segments attestés. Aucun rejeu 90 jours.');throw Error(d.error||'Synchronisation incomplète ou annulée.');}
          if(d.status!=='completed')throw Error('Synchronisation serveur toujours en cours. Cliquez à nouveau pour reprendre le suivi.');
          if(d.result?.ok!==true||d.result.obtenues!==25920)throw Error('Archive 90 jours non attestée.');
          setWfSource('archive');setWfResult(null);setQualResults(null);setLoopResults(null);
          setWfSyncMsg('Archive 90 jours attestée · 25 920 M5 + chauffe · '+d.segmentsDone+'/'+d.segmentsTotal+' segments PostgreSQL · fin '+reportDate(d.end)+' · entraînement 30 j / validation 7 j. Recherche uniquement.');
          return;
        }
        const r = await api('/market/archive/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ symbol: wfSymbol.trim(), tf: wfTf, provider: wfProvider, nombre: selected?Number(mtfLength):historyCount, multiTimeframe: !!(selected?.supplyDemand || selected?.srRetest), ...(selected && !selected.supplyDemand && !selected.srRetest ? {strategyId:selected.id,...(selected.universal?{researchEngine:'universal',...researchSnapshot(selected)}:{})}: {}) })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.success === false) throw new Error(archiveSyncError(r,d,{symbol:wfSymbol.trim(),provider:wfProvider,tf:wfTf,requested:selected?Number(mtfLength):historyCount}));
        setWfSource('archive');
        setWfResult(null);setQualResults(null);setLoopResults(null);
        setWfSyncMsg(`Archive synchronisée : ${d.obtenues} bougies (${d.jours} j)${d.pgSynced ? ' · PostgreSQL OK' : ''}${d.coverage ? ' · '+d.coverage.map(x=>x.timeframe+': '+x.count+(Array.isArray(x.fermeturesConfirmees)?' ('+x.fermeturesConfirmees.length+' fermetures, '+(x.segmentsRepares?.length??0)+' segments réparés)':'')).join(' / ') : ''}${d.qualification?.attempted?' · Qualification indépendante : '+(d.qualification.qualified?'critères atteints':(d.qualification.reason||d.qualification.reasons?.join(' ; ')||'non établie')):''}`);
        if (d.qualification?.ok) setQualResults(d.qualification);
        setWfRefresh(n => n + 1);
      } catch (err) {
        setWfError(err.message || 'Erreur lors de la synchronisation archive');
      } finally {
        setWfSyncing(false);
      }
    };

    const runAutoQualify = async () => {
      if (weeklyOnly||qualifying || batchBusy || !wfSymbol.trim()) return;
      setQualifying(true);
      setWfError('');
      try {
        const r = await api('/strategies/qualify-all', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ symbol: wfSymbol.trim(), tf: wfTf, provider: wfProvider, nombre:historyCount, autoSync: true })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.success === false) throw new Error(d.error || `Qualification refusée (HTTP ${r.status})`);
        setQualResults(d);
        setWfRefresh(n => n + 1);
      } catch (err) {
        setWfError(err.message || 'Erreur lors de la qualification OOS');
      } finally {
        setQualifying(false);
      }
    };

    const runOosLoop = async () => {
      if (weeklyOnly||loopRunning || batchBusy || !wfSymbol.trim()) return;
      setLoopRunning(true);
      setWfError('');
      try {
        const r = await api('/backtest/oos-loop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ symbol: wfSymbol.trim(), tf: wfTf, provider: wfProvider, nombre:historyCount, autoSync: true })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.success === false) throw new Error(d.error || `Backtest Loop refusé (HTTP ${r.status})`);
        setLoopResults(d);
      } catch (err) {
        setWfError(err.message || 'Erreur lors du Backtest Loop OOS');
      } finally {
        setLoopRunning(false);
      }
    };

    const fmt = (v, suffix = '') => (v === null || v === undefined ? '— (données insuffisantes)' : `${v}${suffix}`);
    const metrics = quant?.metrics || {};
    const ledgers = quant?.ledgerCounts || {};
    const adherence = quant?.planAdherence || {};
    const overtrading = quant?.overtrading || {};

    const kpis = [
      ['Trades clôturés', `${metrics.tradeCount ?? 0}${metrics.tradeCount > 0 && metrics.sampleReliable === false ? ' (< 30 : échantillon faible)' : ''}`],
      ['Win Rate (tranchés)', metrics.decisiveWinRate != null ? `${metrics.decisiveWinRate} %` : fmt(metrics.winRate, ' %')],
      ['Profit Factor', metrics.sansPerte===true?'Sans perte observée':fmt(metrics.profitFactor)],
      ['Expectancy (devise)', fmt(metrics.expectancy, ' $')],
      ['R moyen (R)', fmt(metrics.averageR, ' R')],
      ['Drawdown max', fmt(metrics.maxDrawdownPct, ' %')],
      ['Sharpe Ratio', metrics.sampleReliable === false && metrics.tradeCount > 0 ? `${fmt(metrics.sharpeRatio)} (n<30)` : fmt(metrics.sharpeRatio)],
      ['Sortino Ratio', metrics.sampleReliable === false && metrics.tradeCount > 0 ? `${fmt(metrics.sortinoRatio)} (n<30)` : fmt(metrics.sortinoRatio)],
      ['Recovery Factor', fmt(metrics.recoveryFactor)],
      ['Série perdante max', metrics.maxLosingStreak ?? 0]
    ];

    const byMarketEntries = Object.entries(metrics.byMarket || {});
    const bySessionEntries = Object.entries(metrics.bySession || {});

    const tabs=[['qualification','Qualification','fa-flask'],['batch','Multi-instruments','fa-layer-group'],['models','Modèles intégrés','fa-chart-simple'],['reports','Performances','fa-chart-line'],['tools','Simulations et outils','fa-toolbox']];
    const pane=(id,...children)=>e('div',{className:'workspace-pane quant-pane',hidden:section!==id},...children);
    return e('div', { className:'workspace-page quant-workspace' },
      e('section', { className: 'panel', style: { padding: 18 } },
        e('div', { className: 'research-head' },
          e('div', null,
            e('h2', null, 'Recherche & validation des stratégies'),
            e('p', null, 'Tester les règles historiques, comparer les résultats après frais et consulter les preuves. Aucun ordre ni activation.')
          ),
          e('button', { type: 'button', className: 'btn ghost sm', disabled: loading, onClick: load },
            loading ? 'Chargement…' : 'Actualiser'
          )
        ),
        error && e('p', { role: 'alert', className: 'research-error', style: { marginTop: 10 } }, error)
      ),
      e('nav',{className:'workspace-tabs','aria-label':'Sections Quant Lab'},...tabs.map(([id,label,icon])=>e('button',{type:'button',key:id,className:section===id?'is-active':'','aria-pressed':section===id,onClick:()=>setSection(id)},e('i',{className:'fas '+icon,'aria-hidden':true}),label))),
      pane('reports',
      loading&&e('p',{role:'status',className:'research-muted'},'Chargement des performances…'),
      !loading&&!quant&&e('p',{className:'research-muted'},'Indicateurs du journal indisponibles.'),
      !loading && quant && e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Journal de trades · indicateurs calculés'),
        e('p', {className:'research-muted'}, 'Drawdown : '+drawdownLabel(metrics.drawdownBasis)+(Number.isFinite(metrics.initialCapital)?' · capital de référence du calcul : '+metrics.initialCapital+' (pas un solde courtier).':'.')),
        e('div', { className: 'research-metrics' },
          kpis.map(([label, val]) => e('div', { key: label },
            e('small', null, label),
            e('strong', null, String(val))
          ))
        )
      ),
      !loading && quant && e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Courbe d\'équité & Drawdown du journal'),
        e('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%,300px), 1fr))', gap: 14 } },
          renderSvgCurve(e, metrics.equityCurve, {
            title: 'Courbe d\'équité (PnL cumulé)',
            color: 'var(--ok)',
            fill: 'rgba(16,185,129,0.12)',
            emptyText: 'Enregistrez au moins 2 trades clôturés pour tracer la courbe d\'équité.'
          }),
          renderSvgCurve(e, metrics.drawdownCurve, {
            title: 'Courbe de drawdown (%)',
            color: 'var(--bad)',
            fill: 'rgba(239,68,68,0.12)',
            unit: ' %',
            emptyText: 'Enregistrez au moins 2 trades clôturés pour tracer le drawdown.'
          })
        )
      ),
      !loading && SimulatedPerformance(e, simulation, simulationError)),
      pane('batch',e(InstrumentBatchPanel,{api,exportProof,onBusy:v=>{setBatchBusy(v);if(!v)setProofRefresh(n=>n+1);},locked:wfRunning||wfSyncing||qualifying||loopRunning})),
      pane('qualification',e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Qualification d’une stratégie enregistrée'),
        e('p', { className: 'research-muted', style: { marginTop: 0, marginBottom: 12, fontSize: 12 } },
          'Sélectionne une fiche de ta bibliothèque. Le Walk-Forward rejoue ses règles après frais sur des périodes distinctes. Les modèles intégrés sont testés à part. Aucun ordre ni activation.'
        ),
        e('form', { onSubmit: runWalkForward, style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, alignItems: 'end' } },
          e('label', { htmlFor: 'wf-symbol', style: { display: 'grid', gap: 4, fontSize: 12 } },
            'Instrument (liste ou saisie)',
            e('select', { id: 'wf-symbol-list', 'aria-label': 'Choisir une paire ou un instrument', disabled: wfRunning || wfSyncing, className: 'inp',
              value: wfCatalog.some(x => x.symbol === wfSymbol && x.provider === wfProvider) ? `${wfProvider}|${wfSymbol}` : '',
              onChange: (ev) => {
                const v = ev.target.value;
                if (!v) return;
                const sep = v.indexOf('|');
                const prov = v.slice(0, sep), sym = v.slice(sep + 1);
                if (prov) setWfProvider(prov);
                if (sym) setWfSymbol(sym);
                setWfError(''); setWfResult(null);
              } },
              e('option', { value: '' }, wfCatalog.length ? 'Choisir dans la liste…' : 'Chargement des paires…'),
              ...wfCatalog
                .filter(x => !wfProvider || x.provider === wfProvider)
                .map(x => e('option', { key: `${x.provider}|${x.symbol}`, value: `${x.provider}|${x.symbol}` }, `${x.label} (${x.symbol})`)),
              ...wfCatalog
                .filter(x => wfProvider && x.provider !== wfProvider)
                .map(x => e('option', { key: `${x.provider}|${x.symbol}`, value: `${x.provider}|${x.symbol}` }, `${x.label} (${x.symbol} · ${x.provider})`))
            ),
            e('input', { id: 'wf-symbol', name: 'wfSymbol', list: 'wf-symbols-datalist', placeholder: 'ex. frxEURUSD, frxXAUUSD, R_75, BTCUSDT', disabled: wfRunning || wfSyncing, className: 'inp', value: wfSymbol,
              onChange: (ev) => {
                const val = ev.target.value;
                setWfSymbol(val);
                const hit = wfCatalog.find(x => x.symbol.toUpperCase() === val.trim().toUpperCase());
                if (hit && hit.provider !== wfProvider) setWfProvider(hit.provider);
              } }),
            e('datalist', { id: 'wf-symbols-datalist' },
              ...wfCatalog.map(x => e('option', { key: `dl-${x.provider}|${x.symbol}`, value: x.symbol }, `${x.label} (${x.provider})`))
            )
          ),
          e('label', { htmlFor: 'wf-provider', style: { display: 'grid', gap: 4, fontSize: 12 } },
            'Fournisseur',
            e('select', { id: 'wf-provider', name: 'wfProvider', disabled: wfRunning || wfSyncing, className: 'inp', value: wfProvider, onChange: (ev) => setWfProvider(ev.target.value) },
              e('option', { value: 'deriv' }, 'deriv'),
              e('option', { value: 'yahoo' }, 'yahoo'),
              e('option', { value: 'binance' }, 'binance')
            )
          ),
          e('label', { htmlFor: 'wf-tf', style: { display: 'grid', gap: 4, fontSize: 12 } },
            'Timeframe',
            e('select', { id: 'wf-tf', name: 'wfTf', disabled: wfRunning || wfSyncing, className: 'inp', value: wfTf, onChange: (ev) => setWfTf(ev.target.value) },
              [...Object.keys(quantTimeframes),...(global.weeklyDataAvailable?.(wfProvider,wfSymbol.trim())?['1w']:[])].map((t) => e('option', { key: t, value: t }, t==='1w'?(wfProvider==='deriv'?'W1 · dérivé D1 Deriv':'W1 · données Binance'):t))
            )
          ),
          weeklyOnly&&typeof global.WeeklyNativePanel==='function'&&e('div',{style:{gridColumn:'1 / -1',minWidth:0}},e(global.WeeklyNativePanel,{key:wfProvider+'|'+wfSymbol,api,symbol:wfSymbol.trim(),provider:wfProvider})),
          !weeklyOnly&&e(React.Fragment,null,
          e('label', { htmlFor: 'wf-source', style: { display: 'grid', gap: 4, fontSize: 12 } },
            'Source historique',
            e('select', { id: 'wf-source', name: 'wfSource', disabled: wfRunning || wfSyncing, className: 'inp', value: wfSource, onChange: (ev) => { setWfSource(ev.target.value); setWfError(''); setWfResult(null); } },
              e('option', { value: 'archive' }, 'Archive locale'),
              e('option', { value: 'live' }, 'Fournisseur live')
            )
          ),
          e('label', { htmlFor: 'wf-strategy', style: { display: 'grid', gap: 4, fontSize: 12 } },
            'Ma stratégie enregistrée',
            e('select', { id: 'wf-strategy', name: 'wfStrategyId', className: 'inp', disabled: wfRunning || wfSyncing || !fiches.length,
              value: selected?.id || '', onChange: (ev) => {
                const id=ev.target.value, choice=fiches.find(p=>p.id===id);
                setWfStrategyId(id); setWfError(''); setWfResult(null); setSdManual(false); setSdSettings({});setWfSyncMsg('');
                const specialist=choice?.supplyDemand||choice?.srRetest;
                const switchScope=specialist&&choice.instrument&&(!choice.eligible||scoped?.blocage);
                if(switchScope){
                  setWfProvider('deriv');setWfTf('5m');setWfSymbol(choice.instrument);
                }
                if(!specialist&&!choice?.eligible&&Object.hasOwn(quantTimeframes,choice?.suggestedTriggerTf||''))setWfTf(choice.suggestedTriggerTf);
                if(specialist&&(choice.eligible||switchScope)){
                  const long=specialist90dScope(switchScope?choice.instrument:wfSymbol);
                  setWfSource('archive');setMtfLength(long?'25920':'10000');
                }else if(is90d)setMtfLength('2400');
              } },
              e('option', { value: '' }, !scope?'Choisir un instrument':!scoped?'Chargement des fiches…':scoped.error?'Chargement impossible':fiches.length?'Choisir une stratégie':'Aucune stratégie enregistrée'),
              ...fiches.map(p => e('option', { key: p.id, value: p.id }, (p.titre || p.id) + (p.eligible ? '' : (p.supplyDemand||p.srRetest)&&p.instrument?' · test sur '+p.instrument+' M5':p.suggestedTriggerTf?' · test en '+p.suggestedTriggerTf:' · non admissible')))
            )
          ),
          selected?.liaison && e('details',{className:'research-panel',style:{gridColumn:'1 / -1'},open:true},
            e('summary',null,'Fiche liée au rejeu · Qualification exacte non disponible'),
            e('p',null,'Le rejeu vérifie le titre et le texte sélectionnés, mais n’exécute que la variante de recherche. Il ne déclenche ni surveillance, ni publication, ni ordre.'),
            e('ul',null,...(selected.liaison.manquantsExact||[]).map(m=>e('li',{key:m},m)))),
          selected?.srRetest && e('div',{className:'research-muted',style:{gridColumn:'1 / -1'}},
            e('strong',null,'Préparation automatique S/R Retest'),
            e('p',null,selected.preparation?.resume),
            e('p',null,'Rebond et cassure-retest en recherche. N’altère pas la fiche et ne déclenche ni alerte ni ordre. Step Index et Range Break ne sont pas encore couverts.')),
          selected && e('label',{style:{display:'grid',gap:4}},
            'Profondeur de l’archive de la fiche',e('select',{className:'inp',value:mtfLength,disabled:wfSyncing||wfRunning,onChange:ev=>{setMtfLength(ev.target.value);if(ev.target.value==='25920')setWfSource('archive');setWfResult(null);setWfSyncMsg('');setWfError('');}},
              e('option',{value:'2400'},'2 400 bougies'+(selected.supplyDemand||selected.srRetest?' · diagnostic court':'')),
              e('option',{value:'5000'},'5 000 bougies'),
              e('option',{value:'10000'},'10 000 bougies'),
              can90d&&e('option',{value:'25920'},'90 jours (25 920 M5) · recherche')),
            e('small',null,wfSource==='archive'?'Synchroniser les unités déclarées avant le rejeu étendu.':'Flux fournisseur : jusqu’à '+(selected?.universal||selected?.supplyDemand||selected?.srRetest?'800':'2 400')+' bougies de rejeu selon disponibilité ; synchroniser pour utiliser la profondeur choisie.')),
          selected&&(selected.supplyDemand||selected.srRetest)&&e('div',{className:'research-muted',role:'status',style:{gridColumn:'1 / -1'}},
            e('strong',null,is90d?'Protocole MTF recommandé · 30 jours / 7 jours':'Diagnostic historique limité'),
            e('p',null,is90d?'Synchronisation préalable requise pour les 90 jours. Si une interruption non réparable existe, le moteur peut proposer un suffixe continu attesté, sans inventer de bougies.':'Les fenêtres courtes peuvent manquer de configurations H4/H1. Un diagnostic sur 2 400 M5 utilise 2 fenêtres de 1 200 / 600 bougies, non un protocole de 30 jours. Le seuil de 20 trades reste inchangé.'),
            can90d&&!is90d&&e('button',{type:'button',className:'btn ghost',disabled:wfRunning||wfSyncing,onClick:()=>{setWfSource('archive');setMtfLength('25920');setWfResult(null);setWfSyncMsg('');setWfError('');}},'Préparer le protocole MTF 90 jours')),
          selected?.sourceV1&&e('fieldset',{style:{gridColumn:'1 / -1',padding:10}},e('legend',null,'Contrat source V1.0 · recherche'),e('p',null,selected.preparation?.resume),e('ul',null,(selected.preparation?.assumptions||[]).map((a,i)=>e('li',{key:i},a))),e('p',null,'Utiliser l’archive attestée de 90 jours pour le protocole 30 jours / 7 jours. Un historique court ne constitue qu’un diagnostic. La qualification opérationnelle n’est pas autorisée par ce rejeu.')),
          selected?.supplyDemand && !selected.sourceV1 && e('fieldset',{style:{gridColumn:'1 / -1',padding:10}},
            e('legend',null,'Préparation automatique Supply/Demand'),
            e('p',{className:'research-muted'},'Le système prépare une variante de recherche. Les hypothèses ci-dessous ne sont pas écrites dans ta fiche et ne s’appliquent ni aux alertes ni aux ordres.'),
            !sdManual&&e('p',null,selected.preparation?.resume),
            e('p',{className:'research-muted'},'TP3 est facultatif : 0 % par défaut. Un TP3 indisponible ne bloque pas un TP2 valide (potentiel minimum 2R). Si une part est explicitement attribuée au TP3 indisponible, cette entrée est refusée, sans réallocation automatique.'),
            selected.rechercheExecutable && !sdManual && e('div',{className:'research-result'},
              e('strong',null,selected.rechercheExecutable.libelle),
              e('p',null,selected.rechercheExecutable.source.citation,' · ',
                e('a',{href:selected.rechercheExecutable.source.url,target:'_blank',rel:'noopener noreferrer'},'Voir la source')),
              e('button',{type:'button',className:'btn ghost',disabled:wfRunning||wfSyncing||(is90d&&!ready90d)||!selected.eligible||!!scoped?.blocage,
                onClick:ev=>runWalkForward(ev,selected.rechercheExecutable.id)},'Tester ce complément dans le Walk-Forward')),
            !selected.rechercheExecutable&&!sdManual&&e('p',{className:'research-muted'},
              selected.rechercheDiagnostic==='objectifs_contradictoires'
                ?'Deux compléments sourcés se contredisent : l’un indique une sortie intégrale au TP2, l’autre au TP3. Aucun n’est appliqué. Le rejeu standard reste disponible.'
                :selected.rechercheDiagnostic==='aucun_objectif_source'
                  ?'Aucune proposition d’objectif sourcée n’est enregistrée pour cette fiche. Le rejeu standard reste disponible.'
                  :'Aucun complément sourcé compatible. Seules les sorties intégrales au TP2 ou TP3, confirmées par la citation, sont reliées au rejeu de cette famille.'),
            e('button',{type:'button',className:'btn ghost',disabled:wfRunning,onClick:()=>{setSdManual(v=>!v);setWfResult(null);setWfError('');}},
              sdManual?'Revenir à la préparation automatique':'Personnaliser (facultatif)'),
            sdManual&&e('div',{style:{display:'grid',gap:8,gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))'}},
              sdField('pivot','Bougies par côté du pivot (1–8)'),
              sdField('baseAtrMax','Taille de base (ATR, 0–2)'),
              sdField('rejetMecheRatio','Ratio mèche/corps (0–5)'),
              sdField('atrStopUT','Unité ATR du stop',['H4','H1','M15','M5']),
              sdField('modeEntree','Déclenchement',['cloture','retest']),
              sdSettings.modeEntree==='retest'&&sdField('seuilRetestAtr','Tolérance du retest (0–1 ATR)'),
              sdSettings.modeEntree==='retest'&&sdField('delaiRetestM5','Délai du retest (1–12 M5)'),
              sdField('tp1','Part au TP1 (%)'),sdField('tp2','Part au TP2 (%)'),sdField('tp3','Part au TP3 (%)')),
            sdManual&&!sdReady&&e('p',{role:'status'},'Complète les champs applicables. Les trois parts doivent totaliser 100 %, avec une part au TP2 ou TP3.')),
          e('button', { type: 'submit', className: 'btn primary', disabled: batchBusy || wfRunning || wfSyncing || (is90d&&!ready90d) || selected?.eligible !== true || !!scoped?.blocage || (selected?.supplyDemand && !selected.sourceV1 && sdManual && !sdReady) },
            wfRunning ? 'Calcul walk-forward…' : partial90d?'Lancer le rejeu continu partiel (recherche)': (selected?.universal||selected?.srRetest||selected?.sourceV1||selected?.supplyDemand&&!sdManual)?'Lancer le rejeu de recherche':'Qualifier ma stratégie (Walk-Forward)'
          ),
          e('label',{style:{display:'grid',gap:4}},'Historique modèles intégrés',e('select',{className:'inp',value:historyLength,disabled:wfSyncing||wfRunning||qualifying||loopRunning,onChange:ev=>{setHistoryLength(ev.target.value);setQualResults(null);setLoopResults(null);setWfSyncMsg('');}},e('option',{value:'2400'},'2 400 bougies'),e('option',{value:'90d'},'90 jours continus cibles (1 000–50 000 bougies)'),e('option',{value:'50000'},'50 000 bougies maximum'))),
          e('button', { type: 'button', className: 'btn ghost', disabled: batchBusy || wfSyncing || wfRunning || !wfSymbol.trim() || (!!selected && !selected.eligible), onClick: syncArchive },
            wfSyncing ? 'Synchronisation…' : (selected?.supplyDemand||selected?.srRetest)?'Synchroniser M5/M15/H1/H4 ('+Number(mtfLength).toLocaleString('fr-FR')+')':(selected?'Synchroniser les unités de la fiche (':'Synchroniser l’archive (')+(selected?Number(mtfLength):historyCount).toLocaleString('fr-FR')+')'
          ),
          e('button', { type: 'button', className: 'btn ghost', disabled: batchBusy || qualifying || wfSyncing || !wfSymbol.trim(), onClick: runAutoQualify },
            qualifying ? 'Qualification OOS…' : 'Comparer les modèles intégrés (OOS)'
          ),
          e('button', { type: 'button', className: 'btn ghost', disabled: batchBusy || loopRunning || wfSyncing || !wfSymbol.trim(), onClick: runOosLoop },
            loopRunning ? 'Backtest Loop…' : 'Backtest Loop OOS (Vela)'
          ))
        ),
        !weeklyOnly&&wfSyncMsg && e('p', { role: 'status', className: 'research-muted', style: { marginTop: 8, color: 'var(--green)' } }, wfSyncMsg),
        !weeklyOnly&&loopResults?.leaderboard?.length > 0 && e('div', { style: { marginTop: 12, padding: 12, borderRadius: 8, background: 'var(--panel2)', border: '1px solid var(--border)' } },
          e('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, fontSize: 12.5 } },
            e('strong', null, `Backtest Loop OOS · ${loopResults.testedVariants} variantes de modèles intégrés`),
            e('span', { style: { color: loopResults.qualifiedCount > 0 ? 'var(--green)' : 'var(--dim)' } }, `${loopResults.qualifiedCount} variante(s) aux critères historiques atteints`)
          ),
          e('p',{className:'research-muted'},'Comment lire ce classement : Profit Factor = gains / pertes ; Net R = résultat après frais ; DD = plus forte baisse cumulée. Un modèle sans trade ne permet pas de mesurer sa performance. Aucune variante n’est autorisée à publier automatiquement.'),
          e('p',{className:'research-muted'},'Historique obtenu : '+(loopResults.totalCandles??'inconnu')+' / '+(loopResults.requestedCandles??'inconnu')+' bougies · '+(Number.isFinite(loopResults.coverageDays)?loopResults.coverageDays.toFixed(1)+' jours calendaires':'durée inconnue')+' · sélection exploratoire, aucune publication.'),
          e('div', { className: 'research-table-wrap' },
            e('table', { className: 'research-table' },
              e('thead', null, e('tr', null, e('th', null, 'Modèle intégré'), e('th', null, 'Sortie'), e('th', null, 'Verdict'), e('th', null, 'Trades'), e('th', null, 'Net R'), e('th', null, 'PF'), e('th', null, 'DD'))),
              e('tbody', null, loopResults.leaderboard.map((r, idx) => e('tr', { key: `${r.strategyId}-${r.modeSortie}-${idx}` },
                e('td', null, e('strong', null, r.strategyId)),
                e('td', null, r.modeSortie),
                e('td', null, e('span', { style: { color: r.verdict === 'QUALIFIED' ? 'var(--green)' : '#f87171', fontWeight: 700 } }, r.verdict==='QUALIFIED'?'Critères atteints':'Critères non atteints')),
                e('td', null, r.trades),
                e('td', null, r.trades>0?reportNum(r.netR):'Non mesuré'),
                e('td', null, r.trades>0?reportNum(r.profitFactor):'Non mesuré'),
                e('td', null, r.trades>0&&Number.isFinite(r.drawdownR)?reportNum(r.drawdownR)+' R':'Non mesuré')
              )))
            )
          )
        ),
        !weeklyOnly&&loopResults?.leaderboard?.some(r=>r.robustness) && e('section',{className:'research-panel'},
          e('h4',null,'Robustesse des variantes (recherche uniquement)'),
          e('p',{className:'research-muted'},'Monte Carlo par permutation : total historique inchangé. Bootstrap par blocs : scénarios conditionnels, pas une prévision. Stress : rejeu intégral avec coûts majorés.'),
          ...loopResults.leaderboard.filter(r=>r.robustness).map(r=>e('details',{key:r.strategyId+'-'+r.modeSortie},
            e('summary',null,r.strategyId+' · '+r.modeSortie),
            r.chronological && e('div',null,
              e('p',null,'Stabilité chronologique : '+r.chronological.positiveWindows+'/'+r.chronological.windows.length+' fenêtres positives · '+(r.chronological.sufficient?'échantillons minimaux atteints':'échantillons ou intégrité insuffisants')),
              e('p',{className:'research-muted'},r.chronological.caveat),
              ...r.chronological.windows.map((w,i)=>e('p',{key:w.sha256},'Fenêtre '+(i+1)+' · '+new Date(w.from).toISOString().slice(0,10)+' → '+new Date(w.to).toISOString().slice(0,10)+' · '+w.trades+' trades · Net R '+(Number.isFinite(w.netR)?w.netR.toFixed(3):'—')+' · interruptions '+w.interrupted+' · suspens '+w.unresolved))),
            e('p',null,r.robustness.monteCarlo.ok?'Monte Carlo DD P95 : '+r.robustness.monteCarlo.drawdown95+' R · '+r.robustness.monteCarlo.iterations+' permutations':r.robustness.monteCarlo.raison),
            e('p',null,r.robustness.bootstrap.ok?'Bootstrap : '+r.robustness.bootstrap.negativePathsPct+' % de trajectoires historiques rééchantillonnées négatives':r.robustness.bootstrap.reason),
            r.robustness.sensitivity && e('div',null,
              e('p',{className:'research-muted'},'Sensibilité du stop ATR autour de '+r.robustness.sensitivity.baseline+' ; aucune optimisation automatique.'),
              ...r.robustness.sensitivity.variants.map(s=>e('p',{key:s.stopAtr},'ATR ×'+s.stopAtr+' · '+s.trades+' trades · Net R '+(s.netR?.toFixed(3)??'—')+' · PF '+(s.profitFactor?.toFixed(3)??'—')))),
            e('div',{className:'research-table-wrap'},e('table',{className:'research-table'},
              e('thead',null,e('tr',null,...['Coût','Trades','Net R','PF','DD','Interrompus'].map(x=>e('th',{key:x},x)))),
              e('tbody',null,...r.robustness.stress.map(s=>e('tr',{key:s.factor},
                e('td',null,'×'+s.factor),e('td',null,s.trades),e('td',null,Number.isFinite(s.netR)?s.netR.toFixed(3):'—'),
                e('td',null,Number.isFinite(s.profitFactor)?s.profitFactor.toFixed(3):'—'),e('td',null,Number.isFinite(s.drawdownR)?s.drawdownR.toFixed(3)+' R':'—'),
                e('td',null,s.gapPositions+s.gapEntrees+s.suspens))))))))),
        !weeklyOnly&&loopResults?.quality && e('p',{className:'research-muted'},
          'Couverture : '+(loopResults.quality.requestedComplete?'nombre demandé atteint':loopResults.quality.missingRequested+' bougies manquantes par rapport à la demande')+
          ' · interruptions OOS : '+loopResults.quality.oosGapCount+' · coûts estimés avant OOS.'),
        !weeklyOnly&&loopResults?.robustnessRanking?.length>0 && e('section',{className:'research-panel'},
          e('h4',null,'Classement par robustesse historique'),
          e('p',{className:'research-muted'},'Ordre : contrôles historiques, critères OOS, fenêtres positives, stress réussis, drawdown P95 puis Net R. Aucune autorisation de publication.'),
          ...loopResults.robustnessRanking.map((r,i)=>e('details',{key:r.strategyId+'-'+r.modeSortie},
            e('summary',null,(i+1)+'. '+r.strategyId+' · '+r.modeSortie+' · '+(r.status==='HISTORICAL_CHECKS_PASSED'?'Contrôles historiques atteints':'Robustesse non établie')),
            e('p',null,'Stress réussis : '+r.stressPassed+'/3'),
            ...r.reasons.map((reason,j)=>e('p',{key:j,className:'research-muted'},reason))))),
        !weeklyOnly&&loopResults?.rolling?.length>0 && e('section',{className:'research-panel'},
          e('h4',null,'Walk-Forward : sélection sur entraînement'),
          e('p',{className:'research-muted'},'Sélection du mode de sortie par modèle, sur données antérieures uniquement. Aucun ordre ni validation prospective.'),
          ...loopResults.rolling.map(r=>e('details',{key:r.strategyId},
            e('summary',null,r.strategyId+' · '+r.folds.filter(f=>f.selected).length+'/'+r.folds.length+' fenêtres sélectionnées'),
            ...r.folds.map((f,i)=>e('p',{key:f.testHash},'Fenêtre '+(i+1)+' · '+new Date(f.testFrom).toISOString().slice(0,10)+' → '+new Date(f.testTo).toISOString().slice(0,10)+' · '+(f.selected??'aucun candidat admissible')+' · '+(f.validation?f.validation.trades+' trades, Net R '+(f.validation.netR?.toFixed(3)??'—'):'validation non exécutée')))))),
        !weeklyOnly&&qualResults?.results?.length > 0 && e('div', { style: { marginTop: 12, padding: 12, borderRadius: 8, background: 'var(--panel2)', border: '1px solid var(--border)' } },
          e('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, fontSize: 12.5 } },
            e('strong', null, `Modèles intégrés (OOS), pas tes fiches · ${qualResults.results[0]?.symbol} ${qualResults.results[0]?.tf}`),
            e('span', { style: { color: 'var(--dim)' } }, `${qualResults.results.filter(r => r.verdict === 'QUALIFIED').length} / ${qualResults.results.length} aux critères historiques atteints`)
          ),
          e('div', { style: { display: 'grid', gap: 6 } },
            qualResults.results.map((r) => e('div', {
              key: r.strategyId,
              style: { display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, padding: '6px 8px', borderRadius: 6, background: 'rgba(15,23,42,.45)', fontSize: 12 }
            },
              e('span', null, e('strong', null, r.strategyId), ' · ',
                e('span', { style: { color: r.verdict === 'QUALIFIED' ? 'var(--green)' : '#f87171', fontWeight: 700 } }, r.verdict==='QUALIFIED'?'Critères atteints':'Critères non atteints')
              ),
              e('span', { style: { color: 'var(--muted)' } },
                `Trades: ${r.trades} · Win: ${r.winRate != null ? (r.winRate * 100).toFixed(1) + '%' : '—'} · NetR: ${r.netR ?? '—'} · PF: ${r.profitFactor ?? '—'} · DD: ${r.drawdownR ?? '—'}R`
              )
            ))
          )
        ),
        !weeklyOnly&&!scope && e('p', {className:'research-muted'}, 'Saisissez un instrument.'),
        scope && !scoped && e('p', {role:'status',className:'research-muted'}, 'Vérification des stratégies pour ce marché…'),
        !weeklyOnly&&scoped?.error && e('div', {role:'alert',className:'research-error'}, scoped.error,' ',
          e('button',{type:'button',className:'btn ghost sm',onClick:()=>{setWfCandidates(null);setWfRefresh(n=>n+1);}},'Recharger les fiches')),
        !weeklyOnly&&scoped?.blocage && e('div',{role:'status',className:'research-muted'},scoped.blocage.message,' ',
          e('button',{type:'button',className:'btn ghost sm',onClick:()=>setWfRefresh(n=>n+1)},'Revérifier les coûts')),
        scoped && !scoped.error && !eligible.length && e('p',{className:'research-muted'}, fiches.some(p=>((p.supplyDemand||p.srRetest)&&p.instrument)||p.suggestedTriggerTf)
          ?'Aucune fiche testable dans ce périmètre. Sélectionne une fiche proposant un test pour passer à son unité de déclenchement déclarée.'
          :'Aucune stratégie testable sur cet instrument, ce fournisseur et cette unité.'),
        !weeklyOnly&&selected && !selected.eligible && e('div',{role:'status',className:'research-error'},
          e('p',{style:{margin:0}},(selected.titre||selected.id)+' ne peut pas être testée sur ce marché : '+(selected.motif||'contrat incomplet')),
          ...[...new Set([...(selected.conditionsNonImplementees||[]),...(selected.reviewBlockers||[]),...(selected.blocages||[])])]
            .filter(x=>x&&x!==selected.motif)
            .map((x,i)=>e('div',{key:i,className:'research-muted',style:{marginTop:4}},x))),
        !weeklyOnly&&blocked.length>0 && e('details', {style:{marginTop:12},open:!eligible.length || undefined},
          e('summary', null, 'Fiches non admissibles (' + blocked.length + ')'),
          e('ul', null, ...blocked.map(p=>e('li',{key:p.id},e('strong',null,p.titre||p.id), ' : ' + (p.motif || 'contrat incomplet'), ...[...new Set([...(p.conditionsNonImplementees||[]),...(p.reviewBlockers||[]),...(p.blocages||[])])].filter(x=>x&&x!==p.motif).map((x,i)=>e('div',{key:i,className:'research-muted'},x)))))),
        !weeklyOnly&&wfError && e('p', { role: 'alert', className: 'research-error', style: { marginTop: 10 } }, wfError),
        !weeklyOnly&&wfResult && WalkForwardReport(e,wfResult,{nameFor:id=>fiches.find(p=>p.id===id)?.titre||id,exportProof}),
        !weeklyOnly&&proofScope && proofHistory?.id===proofScope && e('details',{style:{marginTop:12}},
          e('summary',null,'Historique des preuves de recherche'),
          e('p',{className:'research-muted'},'Les 20 dernières preuves enregistrées pour cette fiche, tous instruments confondus. Registre de recherche exploratoire distinct de la qualification opérationnelle : aucune autorisation de publication.'),
          e('button',{type:'button',className:'btn ghost sm',disabled:proofHistory.loading,onClick:()=>setProofRefresh(n=>n+1)},'Actualiser les preuves'),
          proofHistory.loading&&e('p',{role:'status'},'Chargement…'),
          proofHistory.error&&e('p',{role:'alert'},proofHistory.error),
          proofHistory.rows?.length===0&&e('p',null,'Aucune preuve enregistrée.'),
          ...(proofHistory.rows||[]).map(p=>ResearchProofHistoryEntry(e,p,{nameFor:id=>fiches.find(f=>f.id===id)?.titre||id,exportProof})))
      )),
      pane('models',
        e('div',{className:'workspace-scope'},e('span',null,'Périmètre sélectionné : '+[wfSymbol,wfProvider,wfTf].filter(Boolean).join(' · ')),e('button',{type:'button',className:'btn ghost sm',onClick:()=>setSection('qualification')},'Modifier le périmètre')),
        !weeklyOnly&&typeof global.StrategyResearchPanel==='function'&&e(global.StrategyResearchPanel,{
        key:'strategy-research:'+scope,api,symbol:wfSymbol.trim(),provider:wfProvider,tf:wfTf})),
      pane('tools',
        typeof global.MarketSessionsPanel==='function'&&e(global.MarketSessionsPanel,{api,exportProof}),
        e('div',{className:'workspace-scope'},e('span',null,'Périmètre sélectionné : '+[wfSymbol,wfProvider,wfTf].filter(Boolean).join(' · ')),e('button',{type:'button',className:'btn ghost sm',onClick:()=>setSection('qualification')},'Modifier le périmètre')),
      !weeklyOnly&&typeof global.PaperTicketPanel==='function'&&e(global.PaperTicketPanel,{
        key:'paper-ticket:'+scope,api,symbol:wfSymbol.trim(),provider:wfProvider,tf:wfTf}),
      !weeklyOnly&&typeof global.SupplyDemandResearchPanel==='function'&&e(global.SupplyDemandResearchPanel,{
        key:'supply-demand:'+scope,api,symbol:wfSymbol.trim(),provider:wfProvider}),
      !weeklyOnly&&typeof global.ObFiveReplayPanel==='function'&&e(global.ObFiveReplayPanel,{
        key:JSON.stringify([wfSymbol.trim(),wfProvider]),api,symbol:wfSymbol.trim(),provider:wfProvider})),
      pane('reports',!loading && quant && e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Séparation stricte des registres & discipline'),
        e('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 } },
          Object.entries(ledgers).map(([k, count]) => e('span', {
            key: k,
            className: 'badge',
            style: { background: 'var(--panel2)', color: 'var(--txt)', border: '1px solid var(--border)' }
          }, `${k} : ${count}`))
        ),
        e('div', { style: { display: 'grid', gap: 6, fontSize: 13, color: 'var(--txt)' } },
          e('div', null, `Respect du plan : ${adherence.adherencePct !== null && adherence.adherencePct !== undefined ? `${adherence.adherencePct} % (${adherence.evaluated} évalués)` : 'Non évalué (0 trade tagué)'}`),
          e('div', { style: { color: overtrading.overtradingDetected ? 'var(--bad)' : 'var(--ok)' } },
            overtrading.overtradingDetected
              ? `Alerte surtrading (${(overtrading.warnings || []).length} avertissement(s))`
              : 'Aucun signal de surtrading détecté sur les données enregistrées.'
          )
        )
      ),
      !loading && (byMarketEntries.length > 0 || bySessionEntries.length > 0) && e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Ventilation par marché et par session'),
        e('div', { className: 'research-table-wrap' },
          e('table', { className: 'research-table' },
            e('thead', null, e('tr', null, e('th', null, 'Segment'), e('th', null, 'Trades'), e('th', null, 'Gagnants'), e('th', null, 'PnL net'))),
            e('tbody', null, [
              ...byMarketEntries.map(([m, s]) => [`Marché · ${m}`, s]),
              ...bySessionEntries.map(([ses, s]) => [`Session · ${ses}`, s])
            ].map(([label, s]) => e('tr', { key: label },
              e('td', null, label),
              e('td', null, String(s.trades)),
              e('td', null, String(s.wins)),
              e('td', { style: { color: s.pnl >= 0 ? 'var(--ok)' : 'var(--bad)' } }, String(s.pnl))
            )))
          )
        )
      ),
      modele?.modele && e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, `Modèle statistique R attendu (v${modele.modele.version || '?'})`),
        e('p', { className: 'research-muted', style: { margin: 0 } },
          `Arbres : ${modele.modele.arbres ?? '—'} · Features mesurées : ${modele.modele.features ?? '—'}`
        )
      ))
    );
  }

  global.QuantLabPage = QuantLabPage;
})(typeof window !== 'undefined' ? window : globalThis);
