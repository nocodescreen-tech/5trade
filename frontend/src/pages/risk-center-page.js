'use strict';
/**
 * 5TRADE PRO V2.0 — Risk Center Page (Lot 08).
 * Consomme GET /api/risque, GET /api/dynamic-risk, GET /api/accounts et GET /api/deriv/status.
 */
(function (global) {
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
        e('div', {
          style: {
            marginTop: 12,
            padding: '10px 14px',
            borderRadius: 8,
            background: 'rgba(239, 68, 68, 0.12)',
            border: '1px solid rgba(239, 68, 68, 0.35)',
            color: 'var(--bad)',
            fontSize: 13
          }
        }, `Ordres réels Deriv désactivés (HTTP 403 / Mode Observation & Recherche) — Statut broker : ${derivStatus?.connecte ? `Connecté (${derivStatus.account?.loginid || 'démo'})` : 'Déconnecté'}`),
        error && e('p', { role: 'alert', className: 'research-error', style: { marginTop: 10 } }, error)
      ),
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
