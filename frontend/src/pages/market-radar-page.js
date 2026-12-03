'use strict';
/**
 * 5TRADE PRO V2.0 — Market Radar Page (Lot 13).
 * Consomme les données réelles : GET /api/instruments/actifs, GET/POST /api/scan et POST /api/radar/rank.
 */
(function (global) {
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

    const normalizeSymbol = (sym) => String(sym || '').replace(/^frx/i, '').trim().toUpperCase();

    const rankFromScan = useCallback(async (activeList, scanPayload, currentTf) => {
      const allowedInstruments = (activeList || [])
        .map(it => normalizeSymbol(it.symbol || it))
        .filter(Boolean);
      const rawSignals = Array.isArray(scanPayload?.signaux) ? scanPayload.signaux : [];
      const candidates = rawSignals.map(s => {
        const etat = String(s.statut || s.etat || '').toUpperCase();
        const details = s.details || s.raison || {};
        return {
          instrument: normalizeSymbol(s.symbole || s.symbol || s.instrument),
          timeframe: String(s.timeframe || currentTf || '15m').toLowerCase(),
          strategyId: s.strategieId || s.strategie || null,
          regime: s.direction || s.biais || 'UNKNOWN',
          nearestZone: s.zone || details.zone || null,
          liquidityLevel: s.liquidite || details.liquidite || null,
          mtfAligned: Boolean(s.mtfAligned || s.mtfOk || etat === 'VALID'),
          nearZone: Boolean(s.nearZone || s.dansZone || s.zone),
          liquiditySwept: Boolean(s.liquiditySwept || s.sweep),
          regimeCompatible: etat !== 'BLOCKED' && etat !== 'INVALID',
          timestamp: Number.isFinite(Number(s.at)) ? Number(s.at) : (Number(scanPayload?.at) || Date.now())
        };
      });

      if (!allowedInstruments.length || !candidates.length) {
        setRanked([]);
        return;
      }

      const r = await api('/radar/rank', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          allowedInstruments,
          allowedTimeframes: ['5m', '15m', '30m', '1h', '4h'],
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
        if (!instRes.ok) throw new Error(instData.error || 'Instruments actifs indisponibles');
        const list = Array.isArray(instData.instruments) ? instData.instruments : [];
        setInstruments(list);
        setScanData(sData && typeof sData === 'object' ? sData : null);
        await rankFromScan(list, sData, tf);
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
      try {
        const r = await api('/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tf })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.success === false) throw new Error(d.error || 'Échec du scan multi-marchés');
        setScanData(d);
        await rankFromScan(instruments, d, tf);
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
              style: { width: 'auto', margin: 0 }
            },
              ['5m', '15m', '30m', '1h', '4h'].map(u => e('option', { key: u, value: u }, u))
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
          scanData?.at && e('small', { style: { color: 'var(--muted)' } }, `Dernier scan : ${new Date(scanData.at).toLocaleString()}`)
        ),
        loading
          ? e('p', { className: 'research-muted' }, 'Chargement des opportunités…')
          : ranked.length
            ? e('div', { className: 'research-table-wrap' },
                e('table', { className: 'research-table' },
                  e('thead', null,
                    e('tr', null,
                      e('th', null, 'Instrument'),
                      e('th', null, 'UT'),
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
                      e('td', null, row.timeframe),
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
                Array.isArray(scanData?.erreurs) && scanData.erreurs.length
                  ? scanData.erreurs.join(' · ')
                  : 'Aucune opportunité fraîche classée pour le moment. Lancez un scan ou vérifiez les instruments actifs.'
              ),
        e('p', { className: 'research-muted', style: { marginTop: 10, fontSize: 12 } },
          'Règle V2 : un score radar mesure uniquement les critères techniques détectés ; il ne constitue ni une probabilité de gain ni un ordre.'
        )
      )
    );
  }

  global.MarketRadarPage = MarketRadarPage;
})(typeof window !== 'undefined' ? window : globalThis);
