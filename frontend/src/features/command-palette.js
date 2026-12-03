'use strict';
/**
 * 5TRADE PRO V2.0 — Command Palette & Recherche Globale (Lot 21).
 */

const DEFAULT_COMMANDS = Object.freeze([
  { id: 'nav.dashboard', category: 'navigation', label: 'Tableau de bord', shortcut: 'G D', route: '/dashboard' },
  { id: 'nav.terminal', category: 'navigation', label: 'Trading Terminal', shortcut: 'G T', route: '/terminal' },
  { id: 'nav.radar', category: 'navigation', label: 'Market Radar', shortcut: 'G R', route: '/radar' },
  { id: 'nav.signals', category: 'navigation', label: 'Centre des signaux', shortcut: 'G S', route: '/signals' },
  { id: 'nav.strategies', category: 'navigation', label: 'Strategy Studio', shortcut: 'G K', route: '/strategies' },
  { id: 'nav.quant', category: 'navigation', label: 'Quant Lab & Backtest', shortcut: 'G Q', route: '/quant' },
  { id: 'nav.journal', category: 'navigation', label: 'Journal de trading', shortcut: 'G J', route: '/journal' },
  { id: 'nav.risk', category: 'navigation', label: 'Risk Center', shortcut: 'G X', route: '/risk' },
  { id: 'nav.macro', category: 'navigation', label: 'Macro Center (Kinshasa)', shortcut: 'G M', route: '/macro' },
  { id: 'nav.ai', category: 'navigation', label: 'Chat IA Pilote', shortcut: 'G A', route: '/ai' },
  { id: 'nav.news', category: 'navigation', label: 'News économiques', shortcut: 'G N', route: '/news' },
  { id: 'nav.alerts', category: 'navigation', label: 'Alertes & Notifications', shortcut: 'G L', route: '/alerts' },
  { id: 'nav.tools', category: 'navigation', label: 'Outils', shortcut: 'G O', route: '/tools' },
  { id: 'nav.system', category: 'navigation', label: 'Système & Télémétrie V2', shortcut: 'G Y', route: '/system' },
  { id: 'nav.patterns', category: 'navigation', label: 'Motifs & Patterns', shortcut: 'G P', route: '/patterns' },
  { id: 'inst.xauusd', category: 'instrument', label: 'XAUUSD (Or Spot)', shortcut: '1', symbol: 'XAUUSD' }
]);

function searchCommands(query = '', commands = DEFAULT_COMMANDS) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return commands.slice(0, 20);
  return commands.filter(cmd =>
    String(cmd.label || '').toLowerCase().includes(q) ||
    String(cmd.id || '').toLowerCase().includes(q) ||
    String(cmd.category || '').toLowerCase().includes(q) ||
    String(cmd.symbol || '').toLowerCase().includes(q)
  );
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { DEFAULT_COMMANDS, searchCommands };
}
