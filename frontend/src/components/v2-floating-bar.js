'use strict';
/**
 * 5TRADE PRO V2.0 — Barre d'accès rapide V2 (Command Palette Ctrl+K + Thème Dark/Light).
 */
(function (global) {
  function V2FloatingBar({ onOpenPalette, themeMode, onToggleTheme, lang = 'fr', onToggleLang }) {
    const React = global.React;
    const e = React.createElement;
    const [streamStatus, setStreamStatus] = React.useState('offline');
    React.useEffect(() => {
      const ls = global.FiveTradeLiveStream;
      if (!ls) return undefined;
      ls.connect();
      return ls.onStatus(setStreamStatus);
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
      { style: { position: 'fixed', right: 14, bottom: 14, zIndex: 900, display: 'flex', gap: 6, alignItems: 'center' } },
      e(
        'span',
        {
          title: 'Flux temps réel SSE',
          style: {
            ...btnStyle,
            cursor: 'default',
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
        'Ctrl+K'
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
