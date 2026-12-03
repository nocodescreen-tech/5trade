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

  function QuantLabPage({ api }) {
    const React = global.React;
    const { useState, useEffect, useCallback } = React;
    const e = React.createElement;

    const [quant, setQuant] = useState(null);
    const [modele, setModele] = useState(null);
    const [profils, setProfils] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    // Walk-Forward Backtest state
    const [wfSymbol, setWfSymbol] = useState('frxXAUUSD');
    const [wfProvider, setWfProvider] = useState('deriv');
    const [wfTf, setWfTf] = useState('5m');
    const [wfSource, setWfSource] = useState('archive');
    const [wfStrategyId, setWfStrategyId] = useState('');
    const [wfRunning, setWfRunning] = useState(false);
    const [wfError, setWfError] = useState('');
    const [wfResult, setWfResult] = useState(null);

    const load = useCallback(async () => {
      setLoading(true);
      setError('');
      try {
        const [qRes, mRes, pRes] = await Promise.all([
          api('/trades/quant-metrics'),
          api('/modele'),
          api('/strategies/profiles').catch(() => null)
        ]);
        const qData = await qRes.json().catch(() => ({}));
        const mData = await mRes.json().catch(() => ({}));
        const pData = pRes ? await pRes.json().catch(() => ({})) : {};
        if (!qRes.ok || qData.success === false) throw new Error(qData.error || 'Métriques quant indisponibles');
        setQuant(qData);
        setModele(mRes.ok && mData?.success ? mData : null);
        const list = Array.isArray(pData?.profils) ? pData.profils : [];
        setProfils(list);
        if (list.length > 0 && !wfStrategyId) setWfStrategyId(list[0].id || '');
      } catch (err) {
        setError(err.message || 'Erreur lors du chargement Quant Lab');
      } finally {
        setLoading(false);
      }
    }, [api, wfStrategyId]);

    useEffect(() => { load(); }, [load]);

    const runWalkForward = async (ev) => {
      ev.preventDefault();
      if (!wfStrategyId) {
        setWfError('Sélectionnez au moins une stratégie active.');
        return;
      }
      setWfRunning(true);
      setWfError('');
      setWfResult(null);
      try {
        const r = await api('/backtest/walk-forward', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbol: wfSymbol,
            provider: wfProvider,
            tf: wfTf,
            source: wfSource,
            strategyIds: [wfStrategyId],
            bougies: wfSource === 'archive' ? 1000 : 600,
            train: 400,
            test: 200,
            pas: wfSource === 'archive' ? 10 : 5
          })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.success === false) throw new Error(d.error || `Walk-forward refusé (HTTP ${r.status})`);
        setWfResult(d);
      } catch (err) {
        setWfError(err.message || 'Erreur lors du backtest walk-forward');
      } finally {
        setWfRunning(false);
      }
    };

    const fmt = (v, suffix = '') => (v === null || v === undefined ? '— (données insuffisantes)' : `${v}${suffix}`);
    const metrics = quant?.metrics || {};
    const ledgers = quant?.ledgerCounts || {};
    const adherence = quant?.planAdherence || {};
    const overtrading = quant?.overtrading || {};

    const kpis = [
      ['Trades clôturés', metrics.tradeCount ?? 0],
      ['Win Rate', fmt(metrics.winRate, ' %')],
      ['Profit Factor', fmt(metrics.profitFactor)],
      ['Expectancy', fmt(metrics.expectancy)],
      ['R moyen', fmt(metrics.averageR, ' R')],
      ['Drawdown max', fmt(metrics.maxDrawdownPct, ' %')],
      ['Sharpe Ratio', fmt(metrics.sharpeRatio)],
      ['Sortino Ratio', fmt(metrics.sortinoRatio)],
      ['Recovery Factor', fmt(metrics.recoveryFactor)],
      ['Série perdante max', metrics.maxLosingStreak ?? 0]
    ];

    const byMarketEntries = Object.entries(metrics.byMarket || {});
    const bySessionEntries = Object.entries(metrics.bySession || {});

    return e('div', { style: { display: 'grid', gap: 16 } },
      e('section', { className: 'panel', style: { padding: 18 } },
        e('div', { className: 'research-head' },
          e('div', null,
            e('div', { className: 'research-eyebrow' }, 'QUANT LAB V2 · BACKTEST & ANALYTICS'),
            e('h2', null, 'Métriques quantitatives & séparation des registres'),
            e('p', null, 'Aucune métrique n\'est fabriquée : tout ratio sans échantillon minimal ou sans perte réalisée reste explicitement null.')
          ),
          e('button', { type: 'button', className: 'btn ghost sm', disabled: loading, onClick: load },
            loading ? 'Chargement…' : 'Actualiser'
          )
        ),
        error && e('p', { role: 'alert', className: 'research-error', style: { marginTop: 10 } }, error)
      ),
      !loading && quant && e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Indicateurs de performance mesurés'),
        e('div', { className: 'research-metrics' },
          kpis.map(([label, val]) => e('div', { key: label },
            e('small', null, label),
            e('strong', null, String(val))
          ))
        )
      ),
      !loading && quant && e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Courbe d\'équité & Drawdown mesurés'),
        e('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14 } },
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
      e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Backtest Walk-Forward (frais, spread & slippage réels)'),
        e('p', { className: 'research-muted', style: { marginTop: 0, marginBottom: 12, fontSize: 12 } },
          'Exécute POST /api/backtest/walk-forward sur fenêtres chronologiques train/test strictes sans promotion live.'
        ),
        e('form', { onSubmit: runWalkForward, style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, alignItems: 'end' } },
          e('label', { htmlFor: 'wf-symbol', style: { display: 'grid', gap: 4, fontSize: 12 } },
            'Instrument',
            e('input', { id: 'wf-symbol', name: 'wfSymbol', className: 'inp', value: wfSymbol, onChange: (ev) => setWfSymbol(ev.target.value) })
          ),
          e('label', { htmlFor: 'wf-provider', style: { display: 'grid', gap: 4, fontSize: 12 } },
            'Fournisseur',
            e('select', { id: 'wf-provider', name: 'wfProvider', className: 'inp', value: wfProvider, onChange: (ev) => setWfProvider(ev.target.value) },
              e('option', { value: 'deriv' }, 'deriv'),
              e('option', { value: 'yahoo' }, 'yahoo'),
              e('option', { value: 'binance' }, 'binance')
            )
          ),
          e('label', { htmlFor: 'wf-tf', style: { display: 'grid', gap: 4, fontSize: 12 } },
            'Timeframe',
            e('select', { id: 'wf-tf', name: 'wfTf', className: 'inp', value: wfTf, onChange: (ev) => setWfTf(ev.target.value) },
              ['5m', '15m', '1h', '4h'].map((t) => e('option', { key: t, value: t }, t))
            )
          ),
          e('label', { htmlFor: 'wf-source', style: { display: 'grid', gap: 4, fontSize: 12 } },
            'Source historique',
            e('select', { id: 'wf-source', name: 'wfSource', className: 'inp', value: wfSource, onChange: (ev) => setWfSource(ev.target.value) },
              e('option', { value: 'archive' }, 'Archive locale'),
              e('option', { value: 'live' }, 'Fournisseur live')
            )
          ),
          e('label', { htmlFor: 'wf-strategy', style: { display: 'grid', gap: 4, fontSize: 12 } },
            'Stratégie candidate',
            e('select', { id: 'wf-strategy', name: 'wfStrategyId', className: 'inp', value: wfStrategyId, onChange: (ev) => setWfStrategyId(ev.target.value) },
              profils.length === 0
                ? e('option', { value: '' }, 'Aucune stratégie chargée')
                : profils.map((p) => e('option', { key: p.id, value: p.id }, p.nom || p.id))
            )
          ),
          e('button', { type: 'submit', className: 'btn primary', disabled: wfRunning || !wfStrategyId },
            wfRunning ? 'Calcul walk-forward…' : 'Lancer Walk-Forward'
          )
        ),
        wfError && e('p', { role: 'alert', className: 'research-error', style: { marginTop: 10 } }, wfError),
        wfResult && e('div', { style: { marginTop: 12, padding: 12, borderRadius: 8, background: 'var(--panel2)', border: '1px solid var(--border)', fontSize: 12 } },
          e('div', { style: { fontWeight: 700, marginBottom: 6, color: 'var(--ok)' } },
            `Walk-Forward terminé · ${wfResult.instrument?.symbol || wfSymbol} (${wfResult.instrument?.timeframe || wfTf}) · ${wfResult.data?.count || 0} bougies`
          ),
          e('div', { style: { color: 'var(--dim)' } }, wfResult.limite || 'Validation chronologique hors échantillon.')
        )
      ),
      !loading && quant && e('section', { className: 'panel', style: { padding: 18 } },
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
      )
    );
  }

  global.QuantLabPage = QuantLabPage;
})(typeof window !== 'undefined' ? window : globalThis);
