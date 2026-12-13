'use strict';
/**
 * 5TRADE PRO V2.0 — Risk Center Page (Lot 08).
 * Consomme GET /api/risque, GET /api/dynamic-risk, GET /api/accounts et GET /api/deriv/status.
 */
(function (global) {
  function DerivOrdersPanel({ api, connected }) {
    const { createElement: e, useState, useRef } = global.React;
    const [mode, setMode] = useState('demo');
    const [view, setView] = useState({});
    const request = useRef(0);
    const label = mode === 'demo' ? 'Démo' : 'Réel';
    const read = async () => {
      const id = ++request.current;
      setView({ busy: true });
      try {
        const response = await api('/deriv/portfolio?mode=' + mode);
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.success) throw new Error(result.error || 'Portefeuille Deriv indisponible.');
        if (result.account?.isVirtual !== (mode === 'demo') || !Array.isArray(result.contracts) ||
            result.ordersEnabled !== false || !Number.isFinite(result.account.balance)) throw new Error('Compte retourné incohérent.');
        if (id === request.current) setView({ result });
      } catch (error) {
        if (id === request.current) setView({ error: error.message });
      }
    };
    const result = connected ? view.result : null;
    const money = (amount, currency) => Number.isFinite(amount) ? amount.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 8 }) + ' ' + currency : '—';
    return e('section', { className: 'panel', style: { padding: 18 } },
      e('h3', { style: { marginTop: 0 } }, 'Ordres et positions Deriv'),
      e('label', { style: { display: 'grid', gap: 6, maxWidth: 320 } }, 'Compte Deriv',
        e('select', { className: 'fld', value: mode, disabled: !!view.busy, onChange: event => { ++request.current; setView({}); setMode(event.target.value); } },
          e('option', { value: 'demo' }, 'Démo'),
          e('option', { value: 'real' }, 'Réel'))),
      e('p', { className: 'research-muted' }, mode === 'demo'
        ? 'Fonds virtuels. Les positions sont consultées dans 5Trade, les ordres se passent sur Deriv.'
        : 'Argent réel. Vérifiez le compte Réel sur Deriv avant tout ordre. 5Trade ne transmet aucun ordre.'),
      e('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
        e('button', { type: 'button', className: 'btn sm', disabled: !connected || view.busy, onClick: read },
          view.busy ? 'Vérification…' : 'Lire les positions ' + label),
        e('a', { className: 'btn sm ghost', href: 'https://home.deriv.com/', target: '_blank', rel: 'noopener noreferrer' }, 'Ouvrir Deriv')),
      e('p', { className: 'research-muted' }, connected
        ? 'Le choix fait ici ne change pas automatiquement le compte ouvert sur Deriv.'
        : 'Connectez votre compte dans Broker Deriv pour afficher le solde et les positions.'),
      view.error && e('p', { role: 'alert', className: 'research-error' }, view.error),
      result && e('div', { role: 'status' },
        e('p', null, label + ' · ' + result.account.loginid + ' · Solde : ' + money(result.account.balance, result.account.currency)),
        result.contracts.length ? e('div', { className: 'research-table-wrap' },
          e('table', { className: 'research-table', 'aria-label': 'Positions ouvertes ' + label },
            e('thead', null, e('tr', null, ...['Instrument', 'Contrat', 'Prix d’achat', 'Paiement potentiel'].map(t => e('th', { key: t, scope: 'col' }, t)))),
            e('tbody', null, result.contracts.map(c => e('tr', { key: c.id }, e('td', null, c.symbol), e('td', null, c.type),
              e('td', null, money(c.buyPrice, c.currency)), e('td', null, money(c.payout, c.currency)))))))
          : e('p', null, 'Aucune position ouverte.'))
    );
  }

  function RiskCenterPage({ api }) {
    const React = global.React;
    const { useState, useEffect, useCallback } = React;
    const e = React.createElement;

    const [risque, setRisque] = useState(null);
    const [dynamicRisk, setDynamicRisk] = useState(null);
    const [accounts, setAccounts] = useState([]);
    const [derivStatus, setDerivStatus] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    const [calc, setCalc] = useState({ capital: '10000', riskPct: '1', entry: '3640', stopLoss: '3630' });

    const load = useCallback(async () => {
      setLoading(true);
      setError('');
      try {
        const [rRes, dRes, aRes, drvRes] = await Promise.all([
          api('/risque'),
          api('/dynamic-risk?symbol=frxXAUUSD&tf=1h'),
          api('/accounts'),
          api('/deriv/status')
        ]);
        const rData = await rRes.json().catch(() => ({}));
        const dData = await dRes.json().catch(() => ({}));
        const aData = await aRes.json().catch(() => ({}));
        const drvData = await drvRes.json().catch(() => ({}));
        setRisque(rRes.ok && rData?.success !== false ? rData : null);
        setDynamicRisk(dRes.ok && dData?.success !== false ? dData : null);
        setAccounts(Array.isArray(aData?.comptes) ? aData.comptes : []);
        setDerivStatus(drvRes.ok ? drvData : null);
      } catch (err) {
        setError(err.message || 'Erreur lors du chargement du Risk Center');
      } finally {
        setLoading(false);
      }
    }, [api]);

    useEffect(() => { load(); }, [load]);

    const capitalNum = Number(calc.capital);
    const riskPctNum = Number(calc.riskPct);
    const entryNum = Number(calc.entry);
    const slNum = Number(calc.stopLoss);
    const stopDistance = Number.isFinite(entryNum) && Number.isFinite(slNum) ? Math.abs(entryNum - slNum) : 0;
    const riskAmount = Number.isFinite(capitalNum) && Number.isFinite(riskPctNum) && capitalNum > 0 && riskPctNum > 0
      ? (capitalNum * riskPctNum) / 100
      : null;
    const maxUnits = riskAmount !== null && stopDistance > 0 ? riskAmount / stopDistance : null;

    const etat = risque?.etat || {};
    const plafonds = etat.plafonds || {};

    return e('div', { style: { display: 'grid', gap: 16 } },
      e('section', { className: 'panel', style: { padding: 18 } },
        e('div', { className: 'research-head' },
          e('div', null,
            e('div', { className: 'research-eyebrow' }, 'RISK GUARD INDÉPENDANT DE L\'IA'),
            e('h2', null, 'Risk Center & Garde-fous'),
            e('p', null, 'Supervise les plafonds de perte, l\'état du kill switch, la volatilité ATR et les comptes de suivi.')
          ),
          e('button', { type: 'button', className: 'btn ghost sm', disabled: loading, onClick: load },
            loading ? 'Chargement…' : 'Actualiser'
          )
        ),
        error && e('p', { role: 'alert', className: 'research-error', style: { marginTop: 10 } }, error)
      ),
      e(DerivOrdersPanel, { api, connected: derivStatus?.connecte === true }),
      !loading && e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Plafonds et état du moteur de risque (/api/risque)'),
        e('div', { className: 'research-metrics' },
          e('div', null, e('small', null, 'Mode'), e('strong', null, String(etat.mode || 'Observation'))),
          e('div', null, e('small', null, 'Plafond journalier'), e('strong', null, plafonds.perteJourMax !== undefined ? String(plafonds.perteJourMax) : '—')),
          e('div', null, e('small', null, 'Plafond hebdomadaire'), e('strong', null, plafonds.perteSemaineMax !== undefined ? String(plafonds.perteSemaineMax) : '—')),
          e('div', null, e('small', null, 'Positions max'), e('strong', null, plafonds.positionsMax !== undefined ? String(plafonds.positionsMax) : '—'))
        ),
        dynamicRisk && e('p', { className: 'research-muted', style: { marginTop: 10, marginBottom: 0 } },
          `Risque dynamique XAUUSD (1h) : ${dynamicRisk.ajustement?.detail || (dynamicRisk.conditions?.score !== undefined ? `Score conditions ${dynamicRisk.conditions.score}` : 'Disponible')}`
        )
      ),
      e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Calculateur déterministe de taille de position'),
        e('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 } },
          e('label', { style: { fontSize: 12, color: 'var(--muted)' } }, 'Capital ($)',
            e('input', { className: 'fld', type: 'number', step: 'any', value: calc.capital, onChange: ev => setCalc(c => ({ ...c, capital: ev.target.value })) })
          ),
          e('label', { style: { fontSize: 12, color: 'var(--muted)' } }, 'Risque (%)',
            e('input', { className: 'fld', type: 'number', step: '0.1', value: calc.riskPct, onChange: ev => setCalc(c => ({ ...c, riskPct: ev.target.value })) })
          ),
          e('label', { style: { fontSize: 12, color: 'var(--muted)' } }, 'Prix d\'entrée',
            e('input', { className: 'fld', type: 'number', step: 'any', value: calc.entry, onChange: ev => setCalc(c => ({ ...c, entry: ev.target.value })) })
          ),
          e('label', { style: { fontSize: 12, color: 'var(--muted)' } }, 'Stop Loss',
            e('input', { className: 'fld', type: 'number', step: 'any', value: calc.stopLoss, onChange: ev => setCalc(c => ({ ...c, stopLoss: ev.target.value })) })
          )
        ),
        e('div', { style: { marginTop: 10, display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13, color: 'var(--txt)' } },
          e('span', null, `Risque maximal : ${riskAmount !== null ? `$${riskAmount.toFixed(2)}` : '—'}`),
          e('span', null, `Distance SL : ${stopDistance > 0 ? stopDistance.toFixed(4) : '—'}`),
          e('strong', { style: { color: 'var(--brand)' } }, `Taille théorique max : ${maxUnits !== null ? `${maxUnits.toFixed(4)} unités` : '—'}`)
        )
      ),
      e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, `Comptes suivis (${accounts.length})`),
        accounts.length
          ? e('div', { className: 'research-table-wrap' },
              e('table', { className: 'research-table' },
                e('thead', null, e('tr', null, e('th', null, 'ID / Nom'), e('th', null, 'Capital'), e('th', null, 'Devise'))),
                e('tbody', null, accounts.map((acc, i) => e('tr', { key: acc.id || i },
                  e('td', null, acc.nom || acc.name || acc.id || '—'),
                  e('td', null, acc.capital !== undefined ? String(acc.capital) : '—'),
                  e('td', null, acc.devise || acc.currency || 'USD')
                )))
              )
            )
          : e('p', { className: 'research-muted' }, 'Aucun compte configuré dans /api/accounts.')
      )
    );
  }

  global.RiskCenterPage = RiskCenterPage;
})(typeof window !== 'undefined' ? window : globalThis);
