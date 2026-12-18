'use strict';
/**
 * 5TRADE Commercial SaaS — Abonnement, Tarifs, Légal & RGPD.
 * Consomme GET /api/billing/plans, GET /api/billing/status, POST /api/billing/checkout,
 * POST /api/billing/portal, GET /api/legal/documents, GET /api/account/export, DELETE /api/account.
 */
(function (global) {
  function BillingAccountPage({ api }) {
    const React = global.React;
    const { useState, useEffect, useCallback } = React;
    const e = React.createElement;

    const [plans, setPlans] = useState([]);
    const [status, setStatus] = useState(null);
    const [legal, setLegal] = useState(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [deletePassword, setDeletePassword] = useState('');

    const load = useCallback(async () => {
      setLoading(true);
      setError('');
      try {
        const [pRes, sRes, lRes] = await Promise.all([
          api('/billing/plans'),
          api('/billing/status'),
          api('/legal/documents')
        ]);
        const pData = await pRes.json().catch(() => ({}));
        const sData = await sRes.json().catch(() => ({}));
        const lData = await lRes.json().catch(() => ({}));
        if (pRes.ok && Array.isArray(pData.plans)) setPlans(pData.plans);
        if (sRes.ok && sData.success) setStatus(sData);
        if (lRes.ok && lData.success) setLegal(lData);
      } catch (err) {
        setError(err.message || 'Impossible de charger les informations de facturation.');
      } finally {
        setLoading(false);
      }
    }, [api]);

    useEffect(() => { load(); }, [load]);

    const startCheckout = async (planId) => {
      setBusy(planId);
      setError('');
      setNotice('');
      try {
        const r = await api('/billing/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ plan: planId })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.url) throw new Error(d.error || 'Paiement Stripe indisponible.');
        window.location.assign(d.url);
      } catch (err) {
        setError(err.message);
      } finally {
        setBusy('');
      }
    };

    const openPortal = async () => {
      setBusy('portal');
      setError('');
      try {
        const r = await api('/billing/portal', { method: 'POST' });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.url) throw new Error(d.error || 'Portail client indisponible.');
        window.location.assign(d.url);
      } catch (err) {
        setError(err.message);
      } finally {
        setBusy('');
      }
    };

    const exportRgpd = async () => {
      setBusy('export');
      setError('');
      setNotice('');
      try {
        const r = await api('/account/export');
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.success) throw new Error(d.error || 'Export RGPD impossible.');
        const blob = new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `5trade-rgpd-export-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        setNotice('Export RGPD téléchargé avec succès.');
      } catch (err) {
        setError(err.message);
      } finally {
        setBusy('');
      }
    };

    const deleteAccount = async (ev) => {
      ev.preventDefault();
      if (!deletePassword) { setError('Saisissez votre mot de passe pour confirmer la suppression.'); return; }
      if (!window.confirm('Supprimer définitivement votre compte et toutes vos données ? Cette action est irréversible.')) return;
      setBusy('delete');
      setError('');
      try {
        const r = await api('/account', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: deletePassword })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.success) throw new Error(d.error || 'Suppression refusée.');
        setNotice('Compte supprimé. Déconnexion en cours…');
        setTimeout(() => window.location.reload(), 1200);
      } catch (err) {
        setError(err.message);
      } finally {
        setBusy('');
      }
    };

    const currentPlan = status?.plan || 'free';
    const aiUsed = status?.usage?.aiCalls ?? 0;
    const aiLimit = status?.usage?.aiQuota?.unlimited ? 'Illimité' : (status?.limits?.maxAiCallsPerMonth ?? '—');

    return e('div', { className: 'workspace-page', style: { display: 'grid', gap: 16 } },
      e('section', { className: 'panel', style: { padding: 18 } },
        e('div', { className: 'research-head' },
          e('div', null,
            e('div', { className: 'research-eyebrow' }, 'ABONNEMENT · QUOTAS · RGPD'),
            e('h2', null, 'Mon compte & Offre commerciale'),
            e('p', null, 'Gérez votre plan, suivez vos quotas IA mensuels et exercez vos droits RGPD.')
          ),
          e('button', { type: 'button', className: 'btn ghost sm', disabled: loading, onClick: load }, loading ? 'Chargement…' : 'Actualiser')
        ),
        error && e('p', { role: 'alert', className: 'research-error', style: { marginTop: 10 } }, error),
        notice && e('p', { role: 'status', style: { marginTop: 10, color: 'var(--ok)', fontSize: 13 } }, notice)
      ),
      status && e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Statut actuel'),
        e('div', { className: 'research-metrics' },
          e('div', null, e('small', null, 'Plan actif'), e('strong', null, status.planName || currentPlan)),
          e('div', null, e('small', null, 'Statut abonnement'), e('strong', null, status.subscriptionStatus || '—')),
          e('div', null, e('small', null, `Analyses IA (${status.usage?.month || ''})`), e('strong', null, `${aiUsed} / ${aiLimit}`)),
          e('div', null, e('small', null, 'Stratégies actives max'), e('strong', null, String(status.limits?.maxActiveStrategies ?? '—')))
        ),
        e('div', { style: { marginTop: 12, display: 'flex', gap: 10, flexWrap: 'wrap' } },
          e('button', { type: 'button', className: 'btn ghost sm', disabled: busy === 'portal', onClick: openPortal },
            busy === 'portal' ? 'Ouverture…' : 'Gérer mon abonnement & factures (Stripe)'
          )
        )
      ),
      plans.length > 0 && e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Offres disponibles'),
        e('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 } },
          plans.map((p) => e('div', {
            key: p.id,
            style: {
              padding: 16,
              borderRadius: 10,
              background: 'var(--panel2)',
              border: p.id === currentPlan ? '1px solid var(--ok)' : '1px solid var(--border)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10
            }
          },
            e('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
              e('strong', { style: { fontSize: 16 } }, p.name),
              e('span', { className: 'badge' }, p.priceEurMonth === 0 ? 'Gratuit' : `${p.priceEurMonth} € / mois`)
            ),
            e('ul', { style: { margin: 0, paddingLeft: 18, fontSize: 12.5, color: 'var(--muted)', display: 'grid', gap: 5, flex: 1 } },
              (p.features || []).map((f, i) => e('li', { key: i }, f))
            ),
            p.id !== 'free' && p.id !== currentPlan
              ? e('button', { type: 'button', className: 'btn sm', disabled: busy === p.id, onClick: () => startCheckout(p.id) },
                  busy === p.id ? 'Redirection Stripe…' : `Passer au plan ${p.name}`
                )
              : e('span', { style: { fontSize: 12, color: p.id === currentPlan ? 'var(--ok)' : 'var(--dim)' } },
                  p.id === currentPlan ? 'Plan actuel' : 'Inclus par défaut'
                )
          ))
        )
      ),
      e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Mes données & Droits RGPD'),
        e('div', { style: { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 } },
          e('button', { type: 'button', className: 'btn ghost sm', disabled: busy === 'export', onClick: exportRgpd },
            busy === 'export' ? 'Préparation…' : 'Télécharger toutes mes données (JSON)'
          )
        ),
        e('form', { onSubmit: deleteAccount, style: { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' } },
          e('input', {
            type: 'password',
            className: 'fld',
            style: { maxWidth: 260, margin: 0 },
            placeholder: 'Mot de passe pour confirmer la suppression',
            value: deletePassword,
            onChange: (ev) => setDeletePassword(ev.target.value)
          }),
          e('button', { type: 'submit', className: 'btn ghost sm', style: { color: 'var(--bad)' }, disabled: busy === 'delete' },
            busy === 'delete' ? 'Suppression…' : 'Supprimer mon compte (RGPD)'
          )
        )
      ),
      legal && e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, `${legal.financialDisclaimer?.title || 'Mentions légales'} (v${legal.version})`),
        e('p', { style: { fontSize: 13, color: 'var(--warn)', lineHeight: 1.6, marginTop: 0 } }, legal.financialDisclaimer?.summary),
        e('p', { className: 'research-muted', style: { fontSize: 12, lineHeight: 1.6, marginBottom: 0 } }, legal.financialDisclaimer?.details)
      )
    );
  }

  global.BillingAccountPage = BillingAccountPage;
})(typeof window !== 'undefined' ? window : globalThis);
