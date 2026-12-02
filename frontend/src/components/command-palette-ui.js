'use strict';
/**
 * 5TRADE PRO V2.0 — Composant UI Command Palette (Lot 17 & Lot 21).
 * Extrait hors de frontend/src/app.jsx pour alléger le monolithe frontend.
 */
(function (global) {
  function CommandPaletteOverlay({ open, onClose }) {
    const React = global.React;
    const [query, setQuery] = React.useState('');
    if (!open) return null;
    const results = typeof global.searchCommands === 'function' ? global.searchCommands(query) : [];
    const e = React.createElement;
    return e(
      'div',
      {
        onClick: onClose,
        style: {
          position: 'fixed', inset: 0, zIndex: 9999,
          background: 'rgba(0,0,0,0.55)',
          display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: '12vh'
        }
      },
      e(
        'div',
        {
          onClick: ev => ev.stopPropagation(),
          style: {
            width: 'min(560px, 92vw)', background: 'var(--panel)',
            border: '1px solid var(--border2)', borderRadius: 12,
            boxShadow: 'var(--shadow-lg)', overflow: 'hidden'
          }
        },
        e(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', borderBottom: '1px solid var(--border)' } },
          e('input', {
            autoFocus: true,
            value: query,
            onChange: ev => setQuery(ev.target.value),
            onKeyDown: ev => { if (ev.key === 'Escape') onClose(); },
            placeholder: 'Rechercher un écran, instrument (XAUUSD) ou action… (Échap pour fermer)',
            style: { width: '100%', background: 'transparent', border: 'none', outline: 'none', color: 'var(--txt)', fontSize: 14 }
          })
        ),
        e(
          'div',
          { style: { maxHeight: 320, overflowY: 'auto', padding: 6 } },
          results.length === 0
            ? e('div', { style: { padding: 16, textAlign: 'center', color: 'var(--txt-muted)', fontSize: 13 } }, 'Aucun résultat')
            : results.map(cmd =>
                e(
                  'button',
                  {
                    key: cmd.id,
                    type: 'button',
                    onClick: () => {
                      global.dispatchEvent(new CustomEvent('5trade:command', { detail: cmd }));
                      onClose();
                    },
                    style: {
                      width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      padding: '9px 12px', background: 'transparent', border: 'none', borderRadius: 8,
                      color: 'var(--txt)', cursor: 'pointer', textAlign: 'left', fontSize: 13
                    }
                  },
                  e('span', null, cmd.label),
                  cmd.shortcut ? e('kbd', { style: { fontSize: 11, color: 'var(--txt-muted)', background: 'var(--panel2)', padding: '2px 6px', borderRadius: 4, border: '1px solid var(--border)' } }, cmd.shortcut) : null
                )
              )
        )
      )
    );
  }

  global.CommandPaletteOverlay = CommandPaletteOverlay;
})(typeof window !== 'undefined' ? window : globalThis);
