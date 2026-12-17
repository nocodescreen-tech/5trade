'use strict';
/**
 * 5TRADE PRO V2.0 — Macro Center (Kinshasa) Page (Lot 14).
 * Consomme GET /api/macro/policy?instrument=<inst> et GET /api/cot.
 */
(function (global) {
  function MacroCenterPage({ api, onOpenNews, renderNews, initialSubTab = 'calendar' }) {
    const React = global.React;
    const { useState, useEffect, useCallback } = React;
    const e = React.createElement;
    const Tabs = global.DesignBook?.Tabs;

    const [subTab, setSubTab] = useState(initialSubTab);
    const [instrument, setInstrument] = useState('XAUUSD');
    const [policy, setPolicy] = useState(null);
    const [cot, setCot] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [kinshasaNow, setKinshasaNow] = useState('');

    const refreshClock = useCallback(() => {
      try {
        setKinshasaNow(new Intl.DateTimeFormat('fr-FR', {
          timeZone: 'Africa/Kinshasa',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false
        }).format(new Date()) + ' (Africa/Kinshasa)');
      } catch {
        setKinshasaNow(new Date().toISOString());
      }
    }, []);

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
          api('/cot')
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
              e('thead', null, e('tr', null, e('th', null, 'Heure Kinshasa'), e('th', null, 'Événement'), e('th', null, 'Devise'), e('th', null, 'Impact'), e('th', null, 'Délai'), e('th', null, 'Source'))),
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

    return e('div', { style: { display: 'grid', gap: 16 } },
      e('section', { className: 'panel', style: { padding: 18 } },
        e('div', { className: 'research-head' },
          e('div', null,
            e('div', { className: 'research-eyebrow' }, 'MACRO ENGINE · AFRICA/KINSHASA'),
            e('h2', null, 'Macro Kinshasa'),
            e('p', null, `Horloge locale : ${kinshasaNow}. Événements selon le dernier calendrier fournisseur vérifiable.`)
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
            e('button', { type: 'button', className: 'btn db-primary-cta', disabled: loading, onClick: load }, loading ? 'Chargement…' : 'Actualiser')
          )
        ),
        Tabs && e('div', { style: { marginTop: 12 } },
          e(Tabs, {
            ariaLabel: 'Sous-vues Macro Kinshasa',
            active: subTab,
            onChange: setSubTab,
            items: [
              { id: 'calendar', label: 'Calendrier' },
              { id: 'cot', label: 'Positionnement COT' },
              { id: 'news', label: 'News économiques' }
            ]
          })
        ),
        e('div', { style: { marginTop: 8, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' } },
          e('span', { className: 'badge', style: { color: st.color, border: `1px solid ${st.color}`, background: 'var(--panel2)' } }, st.label),
          policy?.reason && e('span', { style: { fontSize: 13, color: 'var(--muted)' } }, policy.reason)
        ),
        error && e('p', { role: 'alert', className: 'research-error', style: { marginTop: 10 } }, error)
      ),
      subTab === 'news'
        ? (typeof renderNews === 'function' ? renderNews() : (onOpenNews ? e('button', { type: 'button', className: 'btn sm', onClick: onOpenNews }, 'Voir le fil News complet') : null))
        : subTab === 'cot'
          ? (cot ? e('section', { className: 'panel', style: { padding: 18 } },
              e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Positionnement COT (/api/cot)'),
              e('p', { className: 'research-muted', style: { margin: 0 } },
                cot.analyse?.resume || cot.message || `Données COT chargées (${Object.keys(cot).length} champs).`
              )
            ) : e('p', { className: 'research-muted' }, 'Données COT non disponibles pour le moment.'))
          : e(React.Fragment, null,
              !loading && policy?.dataAvailable && renderEvents('Événements actifs dans la fenêtre de restriction', policy.activeEvents || []),
              !loading && policy?.dataAvailable && renderEvents('Prochains événements vérifiables', policy.upcomingEvents || []),
              !loading && policy && !policy.dataAvailable && e('p',{className:'research-muted'},'Impossible de vérifier les annonces pour le moment. Ce statut ne confirme pas une fenêtre macro libre.')
            )
    );
  }

  global.MacroCenterPage = MacroCenterPage;
})(typeof window !== 'undefined' ? window : globalThis);
