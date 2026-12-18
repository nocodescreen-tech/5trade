'use strict';
/**
 * 5TRADE PRO V2.0 — Risk Center Page (Lot 08).
 * Consomme GET /api/risque, GET /api/dynamic-risk, GET /api/accounts et GET /api/deriv/status.
 */
(function (global) {
  function DerivDemoTicket({ api, onSubmitting, canCheckAgain }) {
    const { createElement: e, useState, useRef, useEffect } = global.React;
    const [form, setForm] = useState({ symbol: '', side: '', minutes: '', stake: '' });
    const [view, setView] = useState({});
    const [outcome, setOutcome] = useState(null);
    const [expired, setExpired] = useState(false);
    const busy = useRef(false);
    const quote = view.result;
    useEffect(() => {
      setExpired(false);
      if (!quote?.confirmationId) return;
      const timer = setTimeout(() => setExpired(true), Math.max(0, quote.validForMs - 1000));
      return () => clearTimeout(timer);
    }, [quote]);
    const amount = form.stake.trim().replace(',', '.');
    const canQuote = form.symbol && form.side && form.minutes && /^\d{1,3}(?:\.\d{1,2})?$/.test(amount) && Number(amount) >= 0.01 && Number(amount) <= 100;
    const change = name => event => {
      setForm(prev => ({ ...prev, [name]: event.target.value }));
      setView({});
    };
    const getQuote = async ex => {
      ex.preventDefault();
      if (!canQuote || busy.current || (outcome?.status === 'unknown' && !canCheckAgain(outcome.at))) return;
      setOutcome(null);
      busy.current = true;
      setView({ busy: true });
      const ticket = { symbol: form.symbol, side: form.side, minutes: Number(form.minutes), stake: amount };
      try {
        const response = await api('/deriv/demo-preview', { method: 'POST',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ticket) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.success) throw new Error(result.error || 'Cotation Démo indisponible.');
        if (result.mode !== 'demo' || result.ordersEnabled !== false || result.symbol !== ticket.symbol ||
            result.side !== ticket.side || result.minutes !== ticket.minutes || result.amount !== Number(ticket.stake) ||
            !Number.isFinite(result.price) || result.price <= 0 || !Number.isFinite(result.payout) ||
            result.payout < result.price || !/^[A-Z0-9]{2,12}$/.test(result.currency) ||
            !Number.isFinite(Date.parse(result.quotedAt))) throw new Error('Cotation Démo incohérente.');
        if (result.confirmationId && (typeof result.confirmationId !== 'string' ||
            !/^[a-f0-9]{32}$/.test(result.confirmationId) || !Number.isInteger(result.validForMs) ||
            result.validForMs < 1000 || result.validForMs > 25000)) throw new Error('Confirmation Démo incohérente.');
        setView({ result });
      } catch (error) {
        setView({ error: error.message });
      } finally {
        busy.current = false;
      }
    };
    const confirm = async () => {
      if (!quote?.confirmationId || expired || busy.current) return;
      busy.current = true;
      onSubmitting(true);
      setOutcome({ status: 'sending' });
      setView({});
      try {
        const response = await api('/deriv/demo-confirm', { method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirmationId: quote.confirmationId, maxPrice: quote.price }) });
        const data = await response.json();
        if (response.ok && data.success === true && data.mode === 'demo' && data.status === 'confirmed' &&
            Number.isSafeInteger(data.contract) && data.contract > 0 && data.currency === quote.currency &&
            Number.isFinite(data.amount) && data.amount > 0 && data.amount <= quote.price) setOutcome(data);
        else if (data.mode === 'demo' && data.status === 'not_sent') setOutcome({ status: 'not_sent' });
        else setOutcome({ status: 'unknown', at: Date.now() });
      } catch {
        setOutcome({ status: 'unknown', at: Date.now() });
      } finally {
        onSubmitting(false);
        busy.current = false;
      }
    };
    const select = (label, name, options) => e('label', null, label,
      e('select', { className: 'fld', required: true, value: form[name], onChange: change(name) },
        e('option', { value: '' }, 'Choisir…'), ...options.map(([value, text]) => e('option', { key: value, value }, text))));
    const money = (n, currency) => n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 8 }) + ' ' + currency;
    return e('section', { 'aria-label': 'Ticket Deriv Démo', style: { marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--line)' } },
      e('h4', null, 'Ticket Deriv Démo'),
      e('p', { className: 'research-muted' }, 'Contrat Hausse/Baisse sur indices synthétiques. Seul le bouton de confirmation peut passer un ordre, avec des fonds virtuels.'),
      e('form', { onSubmit: getQuote },
        e('fieldset', { disabled: !!view.busy || outcome?.status === 'sending', style: { padding: 0, border: 0, minWidth: 0 } },
          e('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: 10 } },
            select('Marché Démo', 'symbol', [10,25,50,75,100].map(n => ['R_' + n, 'Volatilité ' + n])),
            select('Sens du contrat', 'side', [['CALL','Hausse'],['PUT','Baisse']]),
            select('Durée du contrat', 'minutes', [5,15,30].map(n => [String(n), n + ' min'])),
            e('label', null, 'Mise virtuelle', e('input', { className: 'fld', type: 'text', inputMode: 'decimal',
              maxLength: 6, placeholder: '0,01 à 100', required: true, value: form.stake, onChange: change('stake') }))),
          e('button', { className: 'btn sm', type: 'submit', disabled: !canQuote || view.busy || (outcome?.status === 'unknown' && !canCheckAgain(outcome.at)), style: { marginTop: 10 } },
            view.busy ? 'Lecture du prix…' : 'Obtenir le prix Démo'))),
      view.error && e('p', { role: 'alert', className: 'research-error' }, view.error),
      outcome?.status === 'sending' && e('p', { role: 'status' }, 'Envoi Démo en cours…'),
      outcome?.status === 'confirmed' && e('p', { role: 'status' }, 'Ordre Démo confirmé par Deriv · contrat n° ' +
        outcome.contract + ' · coût virtuel : ' + money(outcome.amount, outcome.currency)),
      outcome?.status === 'not_sent' && e('p', { role: 'alert' }, 'Aucun ordre envoyé. Redemandez un prix pour continuer.'),
      outcome?.status === 'unknown' && e('p', { role: 'alert' },
        'Résultat inconnu. Consultez les positions Démo avant de demander un nouveau prix. Aucun renvoi automatique.'),
      quote && e('div', { role: 'status' },
        e('p', null, 'Démo · ' + quote.symbol + ' · ' + (quote.side === 'CALL' ? 'Hausse' : 'Baisse') + ' · ' + quote.minutes + ' min'),
        e('p', null, 'Coût et perte maximale : ' + money(quote.price, quote.currency) +
          ' · Paiement total si gagnant : ' + money(quote.payout, quote.currency)),
        e('small', null, 'Prix indicatif lu à ' + new Date(quote.quotedAt).toLocaleTimeString('fr-FR') +
          ' (' + ((typeof Intl !== 'undefined' && Intl.DateTimeFormat) ? (Intl.DateTimeFormat().resolvedOptions().timeZone || 'heure locale') : 'heure locale') + '). Le prix peut expirer.'),
        e('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 } },
          quote.confirmationId && e('button', { className: 'btn sm', type: 'button', onClick: confirm, disabled: expired },
            expired ? 'Prix expiré' : 'Confirmer l’ordre Démo (' + money(quote.price, quote.currency) + ' virtuels)'),
          e('a', { className: 'btn ghost sm', href: 'https://home.deriv.com/',
          target: '_blank', rel: 'noopener noreferrer' }, 'Ouvrir Deriv pour saisir le ticket'))));
  }

  function DerivOrdersPanel({ api, connected }) {
    const { createElement: e, useState, useRef } = global.React;
    const [mode, setMode] = useState('demo');
    const [ticketSubmitting, setTicketSubmitting] = useState(false);
    const [lastDemoRead, setLastDemoRead] = useState(0);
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
        if (id === request.current) {
          setView({ result });
          if (mode === 'demo') setLastDemoRead(Date.now());
        }
      } catch (error) {
        if (id === request.current) setView({ error: error.message });
      }
    };
    const result = connected ? view.result : null;
    const money = (amount, currency) => Number.isFinite(amount) ? amount.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 8 }) + ' ' + currency : '—';
    return e('section', { className: 'panel', style: { padding: 18 } },
      e('h3', { style: { marginTop: 0 } }, 'Ordres et positions Deriv'),
      e('label', { style: { display: 'grid', gap: 6, maxWidth: 320 } }, 'Compte Deriv',
        e('select', { className: 'fld', value: mode, disabled: !!view.busy || ticketSubmitting, onChange: event => { ++request.current; setView({}); setMode(event.target.value); } },
          e('option', { value: 'demo' }, 'Démo'),
          e('option', { value: 'real' }, 'Réel'))),
      e('p', { className: 'research-muted' }, mode === 'demo'
        ? 'Fonds virtuels. Vous pouvez consulter les positions et confirmer manuellement un ordre Démo.'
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
          : e('p', null, 'Aucune position ouverte.')),
      mode === 'demo' && connected && e(DerivDemoTicket, { api, onSubmitting: setTicketSubmitting, canCheckAgain: at => lastDemoRead > at })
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

    return e('div', { className:'workspace-page risk-workspace' },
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
      !loading && e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Plafonds et état du moteur de risque (/api/risque)'),
        e('div', { className: 'research-metrics' },
          e('div', null, e('small', null, 'Perte max / jour'), e('strong', null, plafonds.maxPerteJourPct !== undefined ? `${plafonds.maxPerteJourPct} %` : '—')),
          e('div', null, e('small', null, 'Risque max / trade'), e('strong', null, (plafonds.maxRisqueTradePct ?? plafonds.risquePct) !== undefined ? `${plafonds.maxRisqueTradePct ?? plafonds.risquePct} %` : '—')),
          e('div', null, e('small', null, 'Risque total max'), e('strong', null, plafonds.maxRisqueTotalPct !== undefined ? `${plafonds.maxRisqueTotalPct} %` : '—')),
          e('div', null, e('small', null, 'Positions simultanées max'), e('strong', null, plafonds.maxSimultanes !== undefined ? String(plafonds.maxSimultanes) : '—'))
        ),
        dynamicRisk && e('p', { className: 'research-muted', style: { marginTop: 10, marginBottom: 0 } },
          `Risque dynamique XAUUSD (1h) : ${dynamicRisk.ajustement?.detail || (dynamicRisk.conditions?.score !== undefined ? `Score conditions ${dynamicRisk.conditions.score}` : 'Disponible')}`
        )
      ),
      e(DerivOrdersPanel, { api, connected: derivStatus?.connecte === true }),
      e('div',{className:'workspace-peer-grid'},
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
      ))
    );
  }

  global.RiskCenterPage = RiskCenterPage;
})(typeof window !== 'undefined' ? window : globalThis);
