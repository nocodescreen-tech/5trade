'use strict';
/**
 * 5TRADE PRO V2.0 — Barre d'accès rapide V2 (Command Palette Ctrl+K + Thème Dark/Light).
 */
(function (global) {
  function V2FloatingBar({ onOpenPalette, themeMode, onToggleTheme, lang = 'fr', onToggleLang }) {
    const React = global.React;
    const e = React.createElement;
    const [streamStatus, setStreamStatus] = React.useState('offline');
    const [eventsOpen, setEventsOpen] = React.useState(false);
    const [liveEvents, setLiveEvents] = React.useState([]);
    React.useEffect(() => {
      const ls = global.FiveTradeLiveStream;
      if (!ls) return undefined;
      ls.connect();
      const unsubStatus = ls.onStatus(setStreamStatus);
      const unsubEv = ls.subscribe((ev) => {
        if (ev?.type === 'connected' && Array.isArray(ev?.payload?.recent)) {
          setLiveEvents(ev.payload.recent.slice(-8).reverse());
          return;
        }
        if (ev?.type) {
          setLiveEvents((prev) => [{ type: ev.type, ts: ev?.payload?.ts || new Date().toISOString(), payload: ev?.payload?.payload || ev?.payload }, ...prev].slice(0, 8));
        }
      });
      return () => { unsubStatus(); unsubEv(); };
    }, []);
    const btnStyle = {
      background: 'var(--panel)',
      color: 'var(--txt)',
      border: '1px solid var(--border2)',
      borderRadius: 8,
      padding: '6px 10px',
      fontSize: 12,
      cursor: 'pointer',
      boxShadow: 'var(--shadow)'
    };
    return e(
      'div',
      { className: 'workspace-quick-bar', 'aria-label': 'Accès rapides', role:'group' },
      eventsOpen && e(
        'div',
        {
          className: 'workspace-quick-events',
          style: {
            position: 'absolute',
            right: 0,
            bottom: 42,
            width: 300,
            maxHeight: 240,
            overflow: 'auto',
            background: 'var(--panel)',
            border: '1px solid var(--border2)',
            borderRadius: 10,
            padding: 10,
            boxShadow: 'var(--shadow)',
            fontSize: 11.5
          }
        },
        e('div', { style: { fontWeight: 700, marginBottom: 6, display: 'flex', justifyContent: 'space-between' } },
          e('span', null, 'Flux temps réel SSE'),
          e('span', { style: { color: streamStatus === 'connected' ? 'var(--green)' : 'var(--dim)' } }, streamStatus)
        ),
        liveEvents.length === 0
          ? e('div', { style: { color: 'var(--dim)' } }, 'Aucun événement récent.')
          : liveEvents.map((ev, i) => e('div', { key: i, style: { padding: '4px 0', borderTop: '1px solid var(--border)' } },
              e('strong', { style: { color: 'var(--txt)' } }, ev.type),
              ' · ',
              e('span', { style: { color: 'var(--dim)' } }, String(ev.ts || '').slice(11, 19))
            ))
      ),
      e(
        'button',
        {
          type: 'button',
          onClick: () => setEventsOpen((v) => !v),
          title: 'Flux temps réel SSE (cliquer pour voir les événements)',
          'aria-expanded':eventsOpen,
          style: {
            ...btnStyle,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            color: streamStatus === 'connected' ? 'var(--green)' : 'var(--dim)'
          }
        },
        streamStatus === 'connected' ? '● Live' : '○ SSE'
      ),
      e(
        'button',
        {
          type: 'button',
          onClick: onOpenPalette,
          title: 'Command Palette (Ctrl+K)',
          style: btnStyle
        },
        lang==='en'?'Search':'Recherche'
      ),
      typeof onToggleLang === 'function' && e(
        'button',
        {
          type: 'button',
          onClick: onToggleLang,
          title: lang === 'en' ? 'Switch language (FR / EN)' : 'Changer de langue (FR / EN)',
          style: btnStyle
        },
        lang === 'en' ? 'EN' : 'FR'
      ),
      e(
        'button',
        {
          type: 'button',
          onClick: onToggleTheme,
          title: lang === 'en' ? 'Toggle theme (Light / Dark)' : 'Changer de thème (Clair / Sombre)',
          style: btnStyle
        },
        themeMode === 'light' ? (lang === 'en' ? 'Dark' : 'Sombre') : (lang === 'en' ? 'Light' : 'Clair')
      )
    );
  }

  global.V2FloatingBar = V2FloatingBar;
})(typeof window !== 'undefined' ? window : globalThis);
