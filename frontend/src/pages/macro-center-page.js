'use strict';
/**
 * 5TRADE PRO V2.0 — Macro Center (Kinshasa) Page (Lot 14).
 * Consomme GET /api/macro/policy?instrument=<inst> et GET /api/cot.
 */
(function (global) {
  function MacroCenterPage({ api, onOpenNews, view = 'calendar' }) {
    const React = global.React;
    const { useState, useEffect, useCallback } = React;
    const e = React.createElement;

    const [instrument, setInstrument] = useState('XAUUSD');
    const [policy, setPolicy] = useState(null);
    const [cot, setCot] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const userTz = (() => {
      try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
    })();
    const [localNow, setLocalNow] = useState('');

    const refreshClock = useCallback(() => {
      try {
        setLocalNow(new Intl.DateTimeFormat('fr-FR', {
          timeZone: userTz,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false
        }).format(new Date()) + ` (${userTz})`);
      } catch {
        setLocalNow(new Date().toISOString());
      }
    }, [userTz]);

    useEffect(() => {
      refreshClock();
      const id = setInterval(refreshClock, 1000);
      return () => clearInterval(id);
    }, [refreshClock]);

    const load = useCallback(async () => {
      setLoading(true);
      setError('');
      try {
        const [pRes, cRes] = await Promise.all([
          api(`/macro/policy?instrument=${encodeURIComponent(instrument)}`),
          api(`/cot?symbol=${encodeURIComponent(instrument)}`)
        ]);
        const pData = await pRes.json().catch(() => ({}));
        const cData = await cRes.json().catch(() => ({}));
        if (!pRes.ok || pData.success === false) throw new Error(pData.error || 'Politique macro indisponible');
        setPolicy(pData.policy || null);
        setCot(cRes.ok && cData?.success !== false ? cData : null);
      } catch (err) {
        setError(err.message || 'Erreur lors du chargement macro');
      } finally {
        setLoading(false);
      }
    }, [api, instrument]);

    useEffect(() => { load(); }, [load]);

    const statusBadge = () => {
      if (!policy) return { label: 'CHARGEMENT', color: 'var(--muted)' };
      if (!policy.dataAvailable) return { label: 'CALENDRIER INDISPONIBLE', color: 'var(--warn)' };
      if (policy.blocked) return { label: 'RESTRICTION MACRO ACTIVE', color: 'var(--bad)' };
      return { label: 'FENÊTRE MACRO LIBRE', color: 'var(--ok)' };
    };
    const st = statusBadge();

    const renderEvents = (title, items) => e('section', { className: 'panel', style: { padding: 18 } },
      e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, `${title} (${items.length})`),
      items.length
        ? e('div', { className: 'research-table-wrap' },
            e('table', { className: 'research-table' },
              e('thead', null, e('tr', null, e('th', null, 'Heure locale'), e('th', null, 'Événement'), e('th', null, 'Devise'), e('th', null, 'Impact'), e('th', null, 'Délai'), e('th', null, 'Source'))),
              e('tbody', null, items.map((ev, i) => e('tr', { key: i },
                e('td', null, ev.kinshasaTime || ev.scheduled_at || '—'),
                e('td', null, ev.title || '—'),
                e('td', null, ev.currency || '—'),
                e('td', null, ev.impact || '—'),
                e('td', null, Number.isFinite(ev.minutesUntil) ? `${ev.minutesUntil} min` : '—'),
                e('td', null, ev.source || '—')
              )))
            )
          )
        : e('p', { className: 'research-muted' }, 'Aucun événement vérifiable dans cette catégorie.')
    );

    return e('div', { className:'workspace-page macro-workspace' },
      e('section', { className: 'panel', style: { padding: 18 } },
        e('div', { className: 'research-head' },
          e('div', null,
            e('h2', null, view==='cot'?'Positionnement COT':'Calendrier Macro'),
            e('p', null, `Horloge locale : ${localNow}. Événements selon le dernier calendrier fournisseur vérifiable.`)
          ),
          e('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
            e('select', {
              className: 'fld',
              'aria-label': 'Instrument macro',
              value: instrument,
              onChange: ev => setInstrument(ev.target.value),
              style: { width: 'auto', margin: 0 }
            },
              ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'BTCUSD', 'US100'].map(sym => e('option', { key: sym, value: sym }, sym))
            ),
            e('button', { type: 'button', className: 'btn ghost sm', disabled: loading, onClick: load }, loading ? 'Chargement…' : 'Actualiser'),
            onOpenNews && e('button', { type: 'button', className: 'btn sm', onClick: onOpenNews }, 'Voir le fil News complet')
          )
        ),
        e('div', { style: { marginTop: 12, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' } },
          e('span', { className: 'badge', style: { color: st.color, border: `1px solid ${st.color}`, background: 'var(--panel2)' } }, st.label),
          policy?.reason && e('span', { style: { fontSize: 13, color: 'var(--muted)' } }, policy.reason)
        ),
        error && e('p', { role: 'alert', className: 'research-error', style: { marginTop: 10 } }, error)
      ),
      view==='calendar' && !loading && policy?.dataAvailable && e('div',{className:'workspace-peer-grid'},
        renderEvents('Événements actifs dans la fenêtre de restriction', policy.activeEvents || []),
        renderEvents('Prochains événements vérifiables', policy.upcomingEvents || [])),
      view==='calendar' && !loading && policy && !policy.dataAvailable && e('p',{className:'research-muted'},'Impossible de vérifier les annonces pour le moment. Ce statut ne confirme pas une fenêtre macro libre.'),
      view==='cot' && cot && e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Positionnement COT (/api/cot)'),
        e('p', { className: 'research-muted', style: { margin: 0 } },
          cot.analyse?.detail || cot.analyse?.resume || cot.message || `Données COT chargées (${Object.keys(cot).length} champs).`
        )
      ),
      view==='cot' && !cot && (global.DesignBook?.StateCard
        ? e(global.DesignBook.StateCard,{kind:loading?'loading':'stale',title:loading?'Chargement du positionnement COT':'Positionnement COT indisponible',description:'Aucune donnée COT vérifiable ne peut être affichée pour le moment.',actionLabel:loading?null:'Actualiser',onAction:load})
        : e('section',{className:'panel',style:{padding:18}},loading?'Chargement du positionnement COT…':'Positionnement COT indisponible.'))
    );
  }

  global.MacroCenterPage = MacroCenterPage;
})(typeof window !== 'undefined' ? window : globalThis);
