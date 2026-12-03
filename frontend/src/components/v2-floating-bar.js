'use strict';
/**
 * 5TRADE PRO V2.0 — Barre d'accès rapide V2 (Command Palette Ctrl+K + Thème Dark/Light).
 */
(function (global) {
  function V2FloatingBar({ onOpenPalette, themeMode, onToggleTheme }) {
    const React = global.React;
    const e = React.createElement;
    return e(
      'div',
      { style: { position: 'fixed', right: 14, bottom: 14, zIndex: 900, display: 'flex', gap: 6 } },
      e(
        'button',
        {
          type: 'button',
          onClick: onOpenPalette,
          title: 'Command Palette (Ctrl+K)',
          style: {
            background: 'var(--panel)',
            color: 'var(--txt)',
            border: '1px solid var(--border2)',
            borderRadius: 8,
            padding: '6px 10px',
            fontSize: 12,
            cursor: 'pointer',
            boxShadow: 'var(--shadow)'
          }
        },
        'Ctrl+K'
      ),
      e(
        'button',
        {
          type: 'button',
          onClick: onToggleTheme,
          title: 'Changer de thème (Clair / Sombre)',
          style: {
            background: 'var(--panel)',
            color: 'var(--txt)',
            border: '1px solid var(--border2)',
            borderRadius: 8,
            padding: '6px 10px',
            fontSize: 12,
            cursor: 'pointer',
            boxShadow: 'var(--shadow)'
          }
        },
        themeMode === 'light' ? 'Sombre' : 'Clair'
      )
    );
  }

  global.V2FloatingBar = V2FloatingBar;
})(typeof window !== 'undefined' ? window : globalThis);
