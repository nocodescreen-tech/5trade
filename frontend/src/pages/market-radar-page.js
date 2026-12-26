'use strict';
/**
 * 5TRADE PRO V2.0 — Market Radar Page (Lot 13).
 * Consomme les données réelles : GET /api/instruments/actifs, GET/POST /api/scan et POST /api/radar/rank.
 */
(function (global) {
  const normalizeSymbol=sym=>String(sym||'').replace(/^frx/i,'').trim().toUpperCase();
  const validTf=['5m','15m','30m','1h','2h','4h','8h'];
  const maxAge={'5m':300000,'15m':900000,'30m':1800000,'1h':3600000,'2h':7200000,'4h':14400000,'8h':28800000};
  const researchLabels=Object.freeze({
    detection_haussiere:'Motif haussier', detection_baissiere:'Motif baissier', aucun_motif:'Aucun motif'
  });
  function readResearchRows(scanData, instruments) {
    const data=scanData?.recherche, cycleAt=Date.parse(scanData?.at);
    if(data?.mode!=='observation_recherche'||data.publication!==false||data.ordres!==false||
      !Number.isFinite(cycleAt)||!Array.isArray(data.lectures))return [];
    const out=[];
    const seen=new Set();
    for(const row of data.lectures){
      if(!row||!Number.isSafeInteger(row.clotureAt)||row.clotureAt<=0||row.clotureAt>cycleAt||
       !Number.isSafeInteger(row.observeAt)||row.observeAt<row.clotureAt||row.observeAt>cycleAt||
       !maxAge[row.tf]||row.observeAt-row.clotureAt>=maxAge[row.tf]||
       !instruments.some(i=>i.actif!==false&&i.symbol===row.symbole&&i.provider===row.provider)||
       !Array.isArray(row.methodes)||!row.methodes.length||
       row.methodes.some(m=>!m||typeof m.id!=='string'||typeof m.titre!=='string'||!Object.hasOwn(researchLabels,m.lecture))||
       new Set(row.methodes.map(m=>m.id)).size!==row.methodes.length)continue;
      const key=JSON.stringify([row.symbole,row.provider,row.tf]);
      if(!seen.has(key)){seen.add(key);out.push(row);}
    }
    return out;
  }
  const SCAN_TYPES=[['fermeture_confirmee','Fermetures attestées'],['strategie_incompatible','Stratégies incompatibles'],['refus_moteur','Refus du moteur'],['configuration','Blocages de configuration'],['non_fiable','Données non fiables'],['erreur','Erreurs techniques']];
  function scannerDiagnostics(value){
    if(value?.version!=='scanner-diagnostics-v1'||value.publicationAutorisee!==false||value.ordres!==false||
       !Number.isSafeInteger(value.total)||value.total<0||!SCAN_TYPES.every(([k])=>Number.isSafeInteger(value.parType?.[k])&&value.parType[k]>=0)||
       SCAN_TYPES.reduce((sum,[k])=>sum+value.parType[k],0)!==value.total||
       value.incidentsTechniques!==value.parType.non_fiable+value.parType.erreur||value.blocagesStrategie!==value.parType.strategie_incompatible+value.parType.configuration||
       !Number.isSafeInteger(value.echantillonLegacy)||value.echantillonLegacy<0||value.echantillonLegacy>20||value.omisLegacy!==value.total-value.echantillonLegacy||value.omisLegacy<0||
       !SCAN_TYPES.every(([k])=>Array.isArray(value.echantillons?.[k])&&value.echantillons[k].length<=4&&value.echantillons[k].every(x=>typeof x?.code==='string'&&typeof x?.detail==='string')&&
        value.omis?.[k]===value.parType[k]-value.echantillons[k].length&&value.omis[k]>=0))return null;
    return {...value,groups:SCAN_TYPES.map(([key,label])=>({key,label,count:value.parType[key],samples:value.echantillons[key],omitted:value.omis[key]}))};
  }
  // GET /scan?source=automatique is a scheduler snapshot; POST /scan returns the cycle itself.
  function readScanSnapshot(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    const wrapped=Object.hasOwn(payload,'dernier');
    const cycle=wrapped?payload.dernier:payload;
    const record=cycle&&typeof cycle==='object'&&!Array.isArray(cycle)?cycle:null;
    const reasons=items=>Array.isArray(items)?items.filter(item=>typeof item==='string'&&item.trim()):[];
    const errors=reasons(wrapped?payload.erreurs:undefined);
    const erreurs=errors.length?errors:reasons(record?.erreurs);
    const grouped=scannerDiagnostics(wrapped&&Object.hasOwn(payload,'diagnosticsScan')?payload.diagnosticsScan:record?.diagnosticsScan);
    if(!record&&!erreurs.length&&!grouped?.total)return null;
    const {diagnosticsScan:unused,...plain}=record||{};
    return {...plain,erreurs,...(grouped?{diagnosticsScan:grouped}:{}),...(wrapped&&payload.source==='planificateur'?{source:'planificateur'}:{})};
  }
  function emptyRadarMessage(scanData, tf) {
    if (!scanData?.at) return 'Aucun cycle terminé disponible.';
    if ((scanData.tfs || []).length && !scanData.tfs.includes(tf)) return 'Le dernier cycle ne couvre pas cette unité de temps.';
    const coverage = scanData.couverture?.[tf];
    if (scanData.profilsDemandes > 0 && scanData.profilsAdmissibles === 0) {
      return 'Aucune fiche évaluée pour le classement : aucun des profils sélectionnés n’est exécutable.';
    }
    if (coverage?.demandes > 0 && coverage.cotationsValides === 0) {
      return 'Aucune cotation utilisable sur cette unité. Voir les motifs ci-dessous.';
    }
    if (coverage?.demandes > 0 && coverage.evaluations === 0) {
      return 'Cotation contrôlée, mais aucune stratégie n’a pu être évaluée sur cette unité.';
    }
    return 'Aucune opportunité fraîche classée dans ce cycle.';
  }
  function ficheCoverage(scanData,now=Date.now()){
    const at=Date.parse(scanData?.at),s=scanData?.surveillanceFiches;
    if(!s||s.publication!==false||s.ordres!==false||!Number.isFinite(at)||at>now||
      ![s.demandees,s.admissiblesClassement,s.suiviesSurClotures].every(x=>Number.isSafeInteger(x)&&x>=0&&x<=s.demandees))return null;
    return {total:s.demandees,classement:s.admissiblesClassement,technique:s.suiviesSurClotures,recent:now-at<1800000};
  }
  function scanCandidates(activeList,scanPayload,tf) {
    const raw=Array.isArray(scanPayload?.resultats)?scanPayload.resultats:[];
    return raw.filter(s=>s&&(s.tf||s.timeframe)===tf&&Number.isSafeInteger(s.clotureAt)&&s.clotureAt>0&&
      ['BUY','SELL'].includes(s.direction)&&typeof s.provider==='string'&&(activeList||[]).some(a=>a.actif!==false&&a.provider===s.provider&&a.symbol===(s.symbole||s.symbol)))
      .map(s=>({instrument:normalizeSymbol(s.symbole||s.symbol),provider:s.provider,timeframe:tf,
        strategyId:s.strategieId||s.strategie||null,regime:s.regime||'UNKNOWN',
        nearestZone:s.zone||null,liquidityLevel:s.liquidite||null,
        mtfAligned:s.mtfAligned===true||s.confluenceStrategie?.aligne===true,
        nearZone:s.nearZone===true||s.dansZone===true,
        liquiditySwept:s.liquiditySwept===true||s.sweep===true,
        regimeCompatible:s.regimeCompatible===true,
        timestamp:s.clotureAt}));
  }
  function MarketRadarPage({ api, onOpenTerminal }) {
    const React = global.React;
    const { useState, useEffect, useCallback } = React;
    const e = React.createElement;

    const [section,setSection]=useState('rank');
    const [tf, setTf] = useState('15m');
    const [instruments, setInstruments] = useState([]);
    const [scanData, setScanData] = useState(null);
    const [ranked, setRanked] = useState([]);
    const [loading, setLoading] = useState(true);
    const [scanning, setScanning] = useState(false);
    const [error, setError] = useState('');

    const rankFromScan = useCallback(async (activeList, scanPayload, currentTf) => {
      const allowedInstruments=(activeList||[]).map(it=>normalizeSymbol(it.symbol)).filter(Boolean);
      const candidates=scanCandidates(activeList,scanPayload,currentTf);

      if (!allowedInstruments.length || !candidates.length) {
        setRanked([]);
        return;
      }

      const r = await api('/radar/rank', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          allowedInstruments,
          allowedTimeframes: [currentTf],
          maxAgeMs: maxAge[currentTf],
          candidates
        })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.success === false) throw new Error(d.error || 'Classement radar indisponible');
      setRanked(Array.isArray(d.ranked) ? d.ranked : []);
    }, [api]);

    const loadAll = useCallback(async () => {
      setLoading(true);
      setError('');
      try {
        const [instRes, scanRes] = await Promise.all([api('/instruments/actifs'), api('/scan?source=automatique')]);
        const instData = await instRes.json().catch(() => ({}));
        const sData = await scanRes.json().catch(() => ({}));
        if (!scanRes.ok) throw Error(sData.error || 'Dernier scan indisponible');
        if (!instRes.ok) throw new Error(instData.error || 'Instruments actifs indisponibles');
        const list = Array.isArray(instData.instruments) ? instData.instruments : [];
        setInstruments(list);
        const snapshot=readScanSnapshot(sData);
        setScanData(snapshot);
        await rankFromScan(list, snapshot, tf);
      } catch (err) {
        setError(err.message || 'Erreur lors du chargement du radar');
      } finally {
        setLoading(false);
      }
    }, [api, rankFromScan, tf]);

    useEffect(() => { loadAll(); }, [loadAll]);
    useEffect(() => {
      const ls = global.FiveTradeLiveStream;
      if (!ls || typeof ls.subscribe !== 'function') return undefined;
      return ls.subscribe((ev) => {
        if (['scanner.cycle', 'signal.published'].includes(ev?.type)) void loadAll();
      });
    }, [loadAll]);

    const lancerScan = async () => {
      setScanning(true);
      setError('');
      setRanked([]);
      setScanData(null);
      try {
        const r = await api('/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tf })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.success === false) throw new Error(d.error || 'Échec du scan multi-marchés');
        const snapshot=readScanSnapshot(d);
        setScanData(snapshot?{...snapshot,source:'manuel'}:snapshot);
        await rankFromScan(instruments, snapshot, tf);
      } catch (err) {
        setError(err.message || 'Échec du scan multi-marchés');
      } finally {
        setScanning(false);
      }
    };

    const formatAge = (ms) => {
      if (!Number.isFinite(ms)) return '—';
      const sec = Math.round(ms / 1000);
      return sec < 60 ? `${sec}s` : `${Math.round(sec / 60)} min`;
    };
    const fiches=ficheCoverage(scanData);
    const researchRows=readResearchRows(scanData,instruments);
    const researchForTf=researchRows.filter(row=>row.tf===tf);
    const pilots=(Array.isArray(scanData?.recherche?.pilotesSynthetiques)?scanData.recherche.pilotesSynthetiques:[])
      .filter(p=>p?.diagnostic==='fractal'&&p.mode==='hypothese_recherche'&&p.publication===false&&p.ordres===false&&
        p.provider==='deriv'&&p.symbole==='R_75'&&p.tf===tf&&
        instruments.some(i=>i.actif!==false&&i.symbol===p.symbole&&i.provider===p.provider));
    const pilotRecent=p=>p.statut==='evalue'&&Number.isSafeInteger(p.clotureAt)&&Number.isSafeInteger(p.observeAt)&&
      p.observeAt>=p.clotureAt&&p.observeAt-p.clotureAt<maxAge[p.tf]&&Date.now()>=p.observeAt&&Date.now()-p.observeAt<1800000;

    return e('div', { className:'workspace-page radar-workspace' },
      e('section', { className: 'panel', style: { padding: 18 } },
        e('div', { className: 'research-head' },
          e('div', null,
            e('h2', null, 'Market Radar & Classement'),
            e('p', null, 'Scanne uniquement les instruments autorisés et explique chaque composante du score sans inventer d\'opportunité.')
          ),
          e('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
            e('select', {
              className: 'fld',
              'aria-label': 'Unité de temps du radar',
              value: tf,
              onChange: ev => setTf(ev.target.value),
              style: { width: 'auto', margin: 0 },
              disabled: scanning
            },
              validTf.map(u => e('option', { key: u, value: u }, u))
            ),
            e('button', { type: 'button', className: 'btn ghost sm', disabled: loading || scanning, onClick: loadAll },
              loading ? 'Chargement…' : 'Actualiser'
            ),
            e('button', { type: 'button', className: 'btn sm', disabled: scanning, onClick: lancerScan },
              scanning ? 'Scan en cours…' : 'Lancer le scan multi-marchés'
            )
          )
        ),
        error && e('p', { role: 'alert', className: 'research-error', style: { marginTop: 10 } }, error),
        e('div', { style: { marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
          e('span', { style: { fontSize: 12, color: 'var(--muted)' } }, `Instruments actifs (${instruments.length}) :`),
          instruments.length
            ? instruments.map((it, idx) => e('span', {
                key: idx,
                className: 'badge',
                style: { background: 'var(--panel2)', color: 'var(--txt)', border: '1px solid var(--border)' }
              }, normalizeSymbol(it.symbol || it)))
            : e('span', { className: 'research-muted' }, 'Aucun instrument actif configuré.')
        )
      ),
      e('nav',{className:'workspace-tabs','aria-label':'Sections du Radar'},...[['rank','Opportunités','fa-compass'],['diagnostic','Stratégies surveillées','fa-list-check'],['research','Méthodes de recherche','fa-flask']].map(([id,label,icon])=>e('button',{key:id,type:'button','aria-pressed':section===id,className:section===id?'is-active':'',onClick:()=>setSection(id)},e('i',{className:'fas '+icon,'aria-hidden':true}),label))),
      e('section', { className: 'panel workspace-section', hidden:section!=='rank', style: { padding: 18 } },
        e('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 10, flexWrap: 'wrap' } },
          e('h3', { style: { margin: 0, fontSize: 15, color: 'var(--txt)' } }, `Opportunités classées (${ranked.length})`),
          scanData?.at && e('small', { style: { color: 'var(--muted)' } }, `Dernier scan ${scanData.source==='planificateur'?'automatique':scanData.source==='manuel'?'manuel':'(source non attestée)'} (${(scanData.tfs||[]).join(', ')||scanData.tf||'UT non indiquée'}) : ${new Date(scanData.at).toLocaleString()}`)
        ),
        loading
          ? e('p', { className: 'research-muted' }, 'Chargement des opportunités…')
          : ranked.length
            ? e('div', { className: 'research-table-wrap' },
                e('table', { className: 'research-table' },
                  e('thead', null,
                    e('tr', null,
                      e('th', null, 'Instrument'),
                      e('th', null, 'Fournisseur · UT'),
                      e('th', null, 'Régime / Biais'),
                      e('th', null, 'Score'),
                      e('th', null, 'Décomposition'),
                      e('th', null, 'Fraîcheur'),
                      e('th', null, 'Action')
                    )
                  ),
                  e('tbody', null,
                    ranked.map((row, idx) => e('tr', { key: `${row.instrument}-${row.timeframe}-${idx}` },
                      e('td', null, e('strong', null, row.instrument)),
                      e('td', null, [row.provider,row.timeframe].filter(Boolean).join(' · ')),
                      e('td', null, row.regime || 'UNKNOWN'),
                      e('td', null, e('strong', { style: { color: row.isStale ? 'var(--bad)' : 'var(--brand)' } }, String(row.score))),
                      e('td', null, Array.isArray(row.breakdown) && row.breakdown.length ? row.breakdown.join(' · ') : 'Aucun critère validé'),
                      e('td', null, row.isStale ? `Périmé (${formatAge(row.ageMs)})` : `Frais (${formatAge(row.ageMs)})`),
                      e('td', null,
                        e('button', { type: 'button', className: 'btn ghost sm', onClick: () => onOpenTerminal && onOpenTerminal(row) }, 'Ouvrir sur Terminal')
                      )
                    ))
                  )
                )
              )
            : e('div', { style: { padding: '14px 16px', borderRadius: 10, background: 'var(--panel2)', border: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 } },
                e('p', { className: 'research-muted', style: { margin: 0 } }, emptyRadarMessage(scanData, tf)),
                e('button', { type: 'button', className: 'btn sm', disabled: scanning, onClick: lancerScan },
                  scanning ? 'Scan en cours…' : 'Lancer un scan maintenant'
                )
              ),
        !loading && scanData?.couverture?.[tf] && e('p', { className: 'research-muted', style: { marginTop: 10 } },
          `${tf} · Cotations utilisables : ${scanData.couverture[tf].cotationsValides}/${scanData.couverture[tf].demandes} · Évaluations pour le classement : ${scanData.couverture[tf].evaluations}`
        ),
        !loading&&fiches&&fiches.total>0&&e('p',{className:'research-muted'},
          fiches.recent
            ? `Toutes unités · Surveillance spécialisée sur clôtures : ${fiches.technique}/${fiches.total} fiches · Admissibles au classement : ${fiches.classement}/${fiches.total}`
            : 'Dernier bilan des fiches ancien. Aucun suivi récent confirmé.'),
        !loading&&scanData?.diagnosticsScan?.total>0&&e('details',{style:{marginTop:10}},
          e('summary',null,'Diagnostics scanner ('+scanData.diagnosticsScan.total+' au total)'),
          e('p',{className:'research-muted'},(scanData.source==='planificateur'?'Cycle automatique':'Lecture manuelle')+' · '+scanData.diagnosticsScan.incidentsTechniques+' incident(s) techniques · '+scanData.diagnosticsScan.blocagesStrategie+' blocage(s) de stratégie/configuration. Aucune publication ni ordre.'),
          ...scanData.diagnosticsScan.groups.filter(g=>g.count>0).map(g=>e('div',{key:g.key},
            e('strong',null,g.label+' : '+g.count),
            e('ul',null,...g.samples.map((s,i)=>e('li',{key:i},[s.code,s.symbol,s.provider,s.tf].filter(Boolean).join(' · ')+' : '+s.detail+(s.calendar?.source==='trading_times'?' · calendrier exact '+s.calendar.day+' UTC · '+s.calendar.symbol:'')))),
            g.omitted>0&&e('small',null,g.omitted+' autre(s) motif(s) non détaillé(s).')))),
        !loading&&!scanData?.diagnosticsScan&&!!scanData?.erreurs?.length&&e('details',{style:{marginTop:10}},
          e('summary',null,'Échantillon de refus ('+scanData.erreurs.length+' affichés, total non établi)'),
          e('ul',null,...scanData.erreurs.map((motif,i)=>e('li',{key:i},motif)))),
        e('p', { className: 'research-muted', style: { marginTop: 10, fontSize: 12 } },
          'Règle V2 : un score radar mesure uniquement les critères techniques détectés ; il ne constitue ni une probabilité de gain ni un ordre.'
        )
      ),
      section==='diagnostic'&&!loading&&!scanData?.diagnosticsStrategies?.length&&e('section',{className:'panel',style:{padding:18}},e('h3',null,'Stratégies surveillées'),e('p',{className:'research-muted'},'Aucun diagnostic de stratégie disponible pour le dernier cycle.')),
      !loading && Array.isArray(scanData?.diagnosticsStrategies) && scanData.diagnosticsStrategies.length > 0 && e('section', {
        className: 'panel workspace-section',hidden:section!=='diagnostic', style: { padding: 18 }, 'aria-label': 'Diagnostics des stratégies surveillées'
      },
        e('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 } },
          e('h3', { style: { margin: 0, fontSize: 15, color: 'var(--txt)' } }, `Stratégies analysées lors du cycle (${scanData.diagnosticsStrategies.length})`),
          e('small', { style: { color: 'var(--muted)' } }, `${scanData.profilsAdmissibles ?? 0} admissible(s) / ${scanData.profilsDemandes ?? scanData.diagnosticsStrategies.length}`)
        ),
        e('div', { className: 'research-table-wrap' },
          e('table', { className: 'research-table' },
            e('thead', null,
              e('tr', null,
                e('th', null, 'Stratégie'),
                e('th', null, 'État'),
                e('th', null, 'Détail / Motif')
              )
            ),
            e('tbody', null,
              scanData.diagnosticsStrategies.map((d, idx) => e('tr', { key: d.id || idx },
                e('td', null, e('strong', null, d.titre || d.id || 'Stratégie')),
                e('td', null, e('span', {
                  className: 'badge',
                  style: {
                    background: d.admissible || d.statut === 'evaluee' ? 'rgba(16,185,129,.15)' : 'rgba(245,158,11,.15)',
                    color: d.admissible || d.statut === 'evaluee' ? 'var(--green)' : '#fbbf24'
                  }
                }, d.statut || (d.admissible ? 'Admissible' : 'Non évaluée'))),
                e('td', null, d.motif || d.raison || (d.admissible ? 'Surveillée sur clôtures' : '—'))
              ))
            )
          )
        )
      ),
      section==='research'&&!loading&&scanData?.recherche?.mode!=='observation_recherche'&&e('section',{className:'panel',style:{padding:18}},e('h3',null,'Méthodes de recherche'),e('p',{className:'research-muted'},'Aucun résultat de recherche disponible pour le dernier cycle.')),
      !loading && scanData?.recherche?.mode==='observation_recherche' && e('section', {
        className:'panel workspace-section',hidden:section!=='research', style:{padding:18}, 'aria-label':'Surveillance des méthodes de recherche'
      },
        e('h3',null,'Surveillance des méthodes de recherche'),
        ...pilots.map(pilot=>e('div',{key:pilot.id,className:'panel',style:{padding:10,marginBottom:10}},
          e('strong',null,pilot.titre+' · R_75 M5'),
          e('p',{style:pilotRecent(pilot)?{color:'var(--green,#15803d)'}:undefined},pilotRecent(pilot)?'● Évaluée par le moteur · recherche uniquement':
            pilot.statut==='evalue'?'Dernière évaluation : lecture ancienne':'Non évaluée'),
          e('p',null,pilot.raison+' '+pilot.retenues+' clôtures consécutives (minimum '+pilot.minimum+').'),
          pilot.clotureAt&&e('p',null,'Clôture Deriv : '+new Date(pilot.clotureAt).toLocaleString('fr-FR',{timeZone:'Africa/Kinshasa'})+' (Matadi)'),
          e('small',null,(pilot.unites?'Unités : '+pilot.unites.join(' / ')+'. ':'')+'Aucune diffusion de signal ni ordre.'))),
        e('p',{className:'research-muted'},'Lecture du dernier cycle sur bougies clôturées. Ces motifs ne sont ni des opportunités classées, ni des alertes, ni des ordres.'),
        e('p',null,researchForTf.length
          ? `${researchForTf.length} marché(s) évalué(s) en ${tf} · ${researchForTf.reduce((n,row)=>n+row.methodes.length,0)} lectures`
          : `Aucune donnée exploitable en ${tf} pour ces méthodes pendant ce cycle.`),
        !researchForTf.length && researchRows.length>0 && e('p',null,
          'Lectures disponibles en : '+[...new Set(researchRows.map(row=>row.tf))].join(', ')+'.'),
        e('div',{style:{display:'grid',gap:8}},...researchForTf.map(row=>e('details',{
          key:JSON.stringify([row.symbole,row.provider,row.tf])
        },e('summary',null,`${normalizeSymbol(row.symbole)} · ${row.provider} · clôture ${new Date(row.clotureAt).toLocaleString('fr-CD',{timeZone:'Africa/Kinshasa'})} (Matadi)`),
        e('ul',null,...row.methodes.map(m=>e('li',{key:m.id},m.titre+' : '+researchLabels[m.lecture])))))),
        Array.isArray(scanData.recherche.refus) && scanData.recherche.refus.some(row=>row?.tf===tf) && e('details',null,
          e('summary',null,'Autres refus des méthodes de recherche'),
          e('ul',null,...scanData.recherche.refus.filter(row=>row?.tf===tf).map((row,i)=>
            e('li',{key:i},[row.symbole,row.provider,row.raison].filter(x=>typeof x==='string').join(' · ')))))
      )
    );
  }

  global.ScanDiagnosticPresentation={normalize:scannerDiagnostics};
  global.readTradeScanSnapshot = readScanSnapshot;
  global.MarketRadarPage = MarketRadarPage;
  if(typeof module!=='undefined'&&module.exports)module.exports={scanCandidates,readScanSnapshot,emptyRadarMessage,readResearchRows,ficheCoverage,scannerDiagnostics};
})(typeof window !== 'undefined' ? window : globalThis);
