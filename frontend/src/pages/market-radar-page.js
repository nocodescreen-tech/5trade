'use strict';
/**
 * 5TRADE PRO V2.0 — Market Radar Page (Lot 13).
 * Consomme les données réelles : GET /api/instruments/actifs, GET/POST /api/scan et POST /api/radar/rank.
 */
(function (global) {
  const normalizeSymbol=sym=>String(sym||'').replace(/^frx/i,'').trim().toUpperCase();
  const validTf=['5m','15m','30m','1h','4h'];
  const maxAge={'5m':300000,'15m':900000,'30m':1800000,'1h':3600000,'4h':14400000};
  // GET /scan is a scheduler snapshot; POST /scan returns the cycle itself.
  function readScanSnapshot(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    const wrapped=Object.hasOwn(payload,'dernier');
    const cycle=wrapped?payload.dernier:payload;
    const record=cycle&&typeof cycle==='object'&&!Array.isArray(cycle)?cycle:null;
    const reasons=items=>Array.isArray(items)?items.filter(item=>typeof item==='string'&&item.trim()):[];
    const errors=reasons(wrapped?payload.erreurs:undefined);
    const erreurs=errors.length?errors:reasons(record?.erreurs);
    if(!record&&!erreurs.length)return null;
    return {...record,erreurs};
  }
  function emptyRadarMessage(scanData, tf) {
    if (!scanData?.at) return 'Aucun cycle terminé disponible.';
    if ((scanData.tfs || []).length && !scanData.tfs.includes(tf)) return 'Le dernier cycle ne couvre pas cette unité de temps.';
    const coverage = scanData.couverture?.[tf];
    if (scanData.profilsDemandes > 0 && scanData.profilsAdmissibles === 0) {
      return 'Aucune stratégie évaluée : aucun des profils sélectionnés n’est exécutable.';
    }
    if (coverage?.demandes > 0 && coverage.cotationsValides === 0) {
      return 'Aucune cotation utilisable sur cette unité. Voir les motifs ci-dessous.';
    }
    if (coverage?.demandes > 0 && coverage.evaluations === 0) {
      return 'Cotation contrôlée, mais aucune stratégie n’a pu être évaluée sur cette unité.';
    }
    return 'Aucune opportunité fraîche classée dans ce cycle.';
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
        const [instRes, scanRes] = await Promise.all([api('/instruments/actifs'), api('/scan')]);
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
        setScanData(snapshot);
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

    return e('div', { style: { display: 'grid', gap: 16 } },
      e('section', { className: 'panel', style: { padding: 18 } },
        e('div', { className: 'research-head' },
          e('div', null,
            e('div', { className: 'research-eyebrow' }, 'SCANNER MULTI-MARCHÉS V2'),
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
      e('section', { className: 'panel', style: { padding: 18 } },
        e('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 10, flexWrap: 'wrap' } },
          e('h3', { style: { margin: 0, fontSize: 15, color: 'var(--txt)' } }, `Opportunités classées (${ranked.length})`),
          scanData?.at && e('small', { style: { color: 'var(--muted)' } }, `Dernier scan (${(scanData.tfs||[]).join(', ')||scanData.tf||'UT non indiquée'}) : ${new Date(scanData.at).toLocaleString()}`)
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
            : e('p', { className: 'research-muted' },
                emptyRadarMessage(scanData, tf)
              ),
        !loading && scanData?.couverture?.[tf] && e('p', { className: 'research-muted' },
          `${tf} · Cotations utilisables : ${scanData.couverture[tf].cotationsValides}/${scanData.couverture[tf].demandes} · Évaluations par le moteur : ${scanData.couverture[tf].evaluations}`
        ),
        !loading && !!scanData?.erreurs?.length &&
          e('details', { style: { marginTop: 10 } },
            e('summary', null, `Refus et données indisponibles (${scanData.erreurs.length})`),
            e('ul', null, scanData.erreurs.map((motif,i)=>e('li',{key:i},motif)))),
        e('p', { className: 'research-muted', style: { marginTop: 10, fontSize: 12 } },
          'Règle V2 : un score radar mesure uniquement les critères techniques détectés ; il ne constitue ni une probabilité de gain ni un ordre.'
        )
      )
    );
  }

  global.readTradeScanSnapshot = readScanSnapshot;
  global.MarketRadarPage = MarketRadarPage;
  if(typeof module!=='undefined'&&module.exports)module.exports={scanCandidates,readScanSnapshot,emptyRadarMessage};
})(typeof window !== 'undefined' ? window : globalThis);
