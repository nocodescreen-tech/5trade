'use strict';
/**
 * 5TRADE PRO V2.0 — Quant Lab & Analytics Page (Lots 11 & 16).
 * Consomme GET /api/trades/quant-metrics et GET /api/modele.
 */
(function (global) {
  function QuantLabPage({ api }) {
    const React = global.React;
    const { useState, useEffect, useCallback } = React;
    const e = React.createElement;

    const [quant, setQuant] = useState(null);
    const [modele, setModele] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    const load = useCallback(async () => {
      setLoading(true);
      setError('');
      try {
        const [qRes, mRes] = await Promise.all([api('/trades/quant-metrics'), api('/modele')]);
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
