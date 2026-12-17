'use strict';
/**
 * 5TRADE — Design Book Reusable UI Primitives (Frontend Only)
 * Conforme au UI/UX Design Book (5DEV Graphite-Green #0C1419 / #142127 / #FF824C).
 */
(function (global) {
  const React = global.React;
  if (!React) return;
  const h = React.createElement;

  const STATE_TONES = {
    loading: { color: 'var(--info)', bg: 'var(--info-bg)', badge: 'ÉTAT', defaultTitle: 'Chargement' },
    empty: { color: 'var(--ok)', bg: 'var(--ok-bg)', badge: 'ÉTAT', defaultTitle: 'Aucune opportunité' },
    stale: { color: 'var(--warn)', bg: 'var(--warn-bg)', badge: 'ÉTAT', defaultTitle: 'Données en retard' },
    error: { color: 'var(--bad)', bg: 'var(--bad-bg)', badge: 'ÉTAT', defaultTitle: 'Erreur réseau' },
    confirm: { color: 'var(--warn)', bg: 'var(--warn-bg)', badge: 'ÉTAT', defaultTitle: 'Confirmation requise' },
    blocked: { color: 'var(--bad)', bg: 'var(--bad-bg)', badge: 'ÉTAT', defaultTitle: 'Non admissible' }
  };

  function Tabs({ items = [], active, onChange, ariaLabel = 'Onglets' }) {
    return h('div', { className: 'db-tabs', role: 'tablist', 'aria-label': ariaLabel },
      items.map((it) => {
        const id = typeof it === 'string' ? it : it.id;
        const label = typeof it === 'string' ? it : it.label;
        const isActive = active === id;
        return h('button', {
          key: id,
          type: 'button',
          role: 'tab',
          'aria-selected': isActive,
          className: 'db-tab' + (isActive ? ' is-active' : ''),
          onClick: () => onChange && onChange(id)
        }, label);
      })
    );
  }

  function PageHeader({ title, subtitle, actionLabel, onAction, actionDisabled = false, children }) {
    return h('header', { className: 'db-page-header' },
      h('div', { className: 'db-page-header-top' },
        h('div', null,
          h('h1', { className: 'db-page-title' }, title),
          subtitle ? h('p', { className: 'db-page-subtitle' }, subtitle) : null
        ),
        actionLabel && typeof onAction === 'function'
          ? h('button', {
              type: 'button',
              className: 'btn db-primary-cta',
              disabled: actionDisabled,
              onClick: onAction
            }, actionLabel)
          : null
      ),
      children ? h('div', { className: 'db-page-header-controls' }, children) : null
    );
  }

  function StatusRow({ label, value, tone = 'neutral', detail }) {
    const toneClass = ['ok', 'warn', 'bad', 'info'].includes(tone) ? `is-${tone}` : 'is-neutral';
    return h('div', { className: `db-status-row ${toneClass}` },
      h('div', { className: 'db-status-row-main' },
        h('span', { className: 'db-status-row-label' }, label),
        detail ? h('small', { className: 'db-status-row-detail' }, detail) : null
      ),
      h('span', { className: 'db-status-row-value' }, value)
    );
  }

  function StateCard({ kind = 'empty', title, description, actionLabel, onAction }) {
    const cfg = STATE_TONES[kind] || STATE_TONES.empty;
    return h('div', { className: 'db-state-card', role: kind === 'error' ? 'alert' : 'status' },
      h('span', { className: 'db-state-badge' }, cfg.badge),
      h('h3', { className: 'db-state-title', style: { color: cfg.color } }, title || cfg.defaultTitle),
      description ? h('p', { className: 'db-state-desc' }, description) : null,
      actionLabel && typeof onAction === 'function'
        ? h('button', { type: 'button', className: 'btn ghost sm db-state-btn', onClick: onAction }, actionLabel)
        : null
    );
  }

  function MobileSheet({ open, title = 'Navigation', id, onClose, children }) {
    const sheet = React.useRef(null);
    React.useEffect(() => {
      if (!open) return undefined;
      const previous = document.activeElement;
      sheet.current?.querySelector('button')?.focus();
      const onKey = (ev) => {
        if (ev.key === 'Escape' && onClose) onClose();
        if (ev.key === 'Tab' && sheet.current) {
          const controls = Array.from(sheet.current.querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled])'));
          if (!controls.length) return;
          if (ev.shiftKey && document.activeElement === controls[0]) {ev.preventDefault();controls[controls.length-1].focus();}
          else if (!ev.shiftKey && document.activeElement === controls[controls.length-1]) {ev.preventDefault();controls[0].focus();}
        }
      };
      window.addEventListener('keydown', onKey);
      return () => {window.removeEventListener('keydown',onKey);if(previous?.isConnected)previous.focus();};
    }, [open]);

    if (!open) return null;
    return h('div', { className: 'db-mobile-sheet-backdrop', onClick: (e) => { if (e.target === e.currentTarget && onClose) onClose(); } },
      h('div', { className: 'db-mobile-sheet', id, ref:sheet, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('div', { className: 'db-mobile-sheet-head' },
          h('strong', null, title),
          h('button', { type: 'button', className: 'btn ghost sm', 'aria-label': 'Fermer', onClick: onClose },
            h('i', { className: 'fas fa-xmark', 'aria-hidden': true })
          )
        ),
        h('div', { className: 'db-mobile-sheet-body' }, children)
      )
    );
  }

  function AuthChartPreview() {
    const bars = [
      [18, 58, 46, 64, 42, true],
      [34, 52, 44, 58, 40, false],
      [50, 48, 36, 52, 34, true],
      [66, 38, 28, 42, 24, true],
      [82, 30, 22, 34, 18, true],
      [98, 24, 34, 38, 20, false],
      [114, 34, 44, 48, 30, false],
      [130, 44, 56, 62, 40, false],
      [146, 54, 46, 58, 42, true],
      [162, 46, 38, 50, 34, true],
      [178, 38, 44, 48, 35, false],
      [194, 44, 52, 56, 40, false]
    ];
    return h('div', { className: 'db-auth-chart', 'aria-hidden': 'true' },
      h('svg', { viewBox: '0 0 230 96', width: '100%', height: '140', role: 'img', 'aria-label': 'Exemple de graphique' },
        h('line', { x1: 8, y1: 16, x2: 222, y2: 16, stroke: '#FF8C8F', strokeDasharray: '3 3', strokeWidth: 1 }),
        h('text', { x: 10, y: 12, fill: '#FF8C8F', fontSize: 7, fontWeight: 600 }, 'RÉSISTANCE M15'),
        h('rect', { x: 8, y: 50, width: 214, height: 18, fill: 'rgba(86,212,170,0.12)', stroke: '#56D4AA', strokeDasharray: '2 2', strokeWidth: 0.7 }),
        h('text', { x: 10, y: 61, fill: '#56D4AA', fontSize: 7, fontWeight: 600 }, 'DEMANDE M15'),
        bars.map(([x, o, c, hi, lo, bull], idx) => {
          const color = bull ? '#56D4AA' : '#FF8C8F';
          const top = Math.min(o, c);
          const height = Math.max(3, Math.abs(c - o));
          return h('g', { key: idx },
            h('line', { x1: x + 3, y1: lo, x2: x + 3, y2: hi, stroke: color, strokeWidth: 1.2 }),
            h('rect', { x, y: top, width: 6, height, rx: 1, fill: color })
          );
        }),
        h('circle', { cx: 149, cy: 52, r: 2.5, fill: '#FF824C' }),
        h('text', { x: 112, y: 46, fill: '#F2C36F', fontSize: 6.5, fontWeight: 600 }, 'Rejet potentiel')
      ),
      h('div', { className: 'db-auth-chart-caption' }, 'Exemple de graphique, aucune cotation réelle.')
    );
  }

  global.DesignBook = {
    Tabs,
    PageHeader,
    StatusRow,
    StateCard,
    MobileSheet,
    AuthChartPreview
  };
})(typeof window !== 'undefined' ? window : globalThis);
