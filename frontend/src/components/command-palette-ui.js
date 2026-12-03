'use strict';
/**
 * 5TRADE PRO V2.0 — Composant UI Command Palette (Lot 17 & Lot 21).
 * Extrait hors de frontend/src/app.jsx pour alléger le monolithe frontend.
 */
(function (global) {
  function CommandPaletteOverlay({ open, onClose, onSelect }) {
    const React = global.React;
    const [query, setQuery] = React.useState('');
    const [activeIndex, setActiveIndex] = React.useState(0);

    React.useEffect(() => {
      if (open) {
        setActiveIndex(0);
      } else {
        setQuery('');
      }
    }, [open]);

    React.useEffect(() => {
      setActiveIndex(0);
    }, [query]);

    if (!open) return null;

    const results = typeof global.searchCommands === 'function' ? global.searchCommands(query) : [];
    const e = React.createElement;

    const execute = (cmd) => {
      if (!cmd) return;
      if (typeof onSelect === 'function') onSelect(cmd);
      global.dispatchEvent(new CustomEvent('5trade:command', { detail: cmd }));
      setQuery('');
      onClose();
    };

    const onInputKeyDown = (ev) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onClose();
      } else if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        setActiveIndex(i => (results.length ? (i + 1) % results.length : 0));
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        setActiveIndex(i => (results.length ? (i - 1 + results.length) % results.length : 0));
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        const target = results[activeIndex] || results[0];
        if (target) execute(target);
      }
    };

    return e(
      'div',
      {
        onClick: onClose,
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': 'Command Palette',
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
            onKeyDown: onInputKeyDown,
            placeholder: 'Rechercher un écran, instrument (XAUUSD) ou action… (Entrée pour ouvrir)',
            style: { width: '100%', background: 'transparent', border: 'none', outline: 'none', color: 'var(--txt)', fontSize: 14 }
          })
        ),
        e(
          'div',
          { style: { maxHeight: 340, overflowY: 'auto', padding: 6 } },
          results.length === 0
            ? e('div', { style: { padding: 16, textAlign: 'center', color: 'var(--muted)', fontSize: 13 } }, 'Aucun résultat')
            : results.map((cmd, idx) =>
                e(
                  'button',
                  {
                    key: cmd.id,
                    type: 'button',
                    onMouseEnter: () => setActiveIndex(idx),
                    onClick: () => execute(cmd),
                    style: {
                      width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                      padding: '9px 12px',
                      background: idx === activeIndex ? 'var(--brand-bg, rgba(249,115,22,0.14))' : 'transparent',
                      border: 'none', borderRadius: 8,
                      color: 'var(--txt)', cursor: 'pointer', textAlign: 'left', fontSize: 13
                    }
                  },
                  e(
                    'span',
                    { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                    e('span', null, cmd.label),
                    (cmd.route || cmd.symbol) && e('small', { style: { color: 'var(--muted)', fontSize: 11 } }, cmd.route || cmd.symbol)
                  ),
                  cmd.shortcut ? e('kbd', { style: { fontSize: 11, color: 'var(--muted)', background: 'var(--panel2)', padding: '2px 6px', borderRadius: 4, border: '1px solid var(--border)' } }, cmd.shortcut) : null
                )
              )
        )
      )
    );
  }

  global.CommandPaletteOverlay = CommandPaletteOverlay;
})(typeof window !== 'undefined' ? window : globalThis);
