/**
 * 5trade — thème (clair / sombre / système) + raccourcis clavier.
 *
 * Persiste le choix utilisateur dans localStorage ('5trade-theme') sans jamais
 * écraser une préférence explicite au rechargement, et écoute prefers-color-scheme
 * lorsque le mode 'system' est sélectionné.
 *
 * Raccourcis restants :
 *   1..5  → onglets principaux
 *   r     → rafraîchir les données
 *   ?     → aide
 *   Échap → fermer / annuler
 */
(function () {
  const CLE = '5trade-theme';

  function normaliser(valeur) {
    if (valeur === 'light' || valeur === 'clair') return 'light';
    if (valeur === 'system' || valeur === 'systeme') return 'system';
    if (valeur === 'dark' || valeur === 'sombre') return 'dark';
    return 'dark';
  }

  function effectif(mode) {
    const m = normaliser(mode);
    if (m === 'system') {
      try {
        return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
      } catch {
        return 'dark';
      }
    }
    return m;
  }

  const ThemeManager = {
    /** Mode configuré ('light' | 'dark' | 'system'). */
    mode() {
      try {
        const saved = localStorage.getItem(CLE);
        return saved ? normaliser(saved) : 'dark';
      } catch {
        return 'dark';
      }
    },

    /** Thème effectif actuellement appliqué ('light' | 'dark'). */
    actuel() {
      return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    },

    /** Applique le thème ('light' | 'dark' | 'system') et le persiste par défaut. */
    appliquer(valeur, options = {}) {
      const persist = options.persist !== false;
      const m = normaliser(valeur);
      const eff = effectif(m);
      if (eff === 'light') {
        document.documentElement.setAttribute('data-theme', 'light');
      } else {
        document.documentElement.removeAttribute('data-theme');
      }
      if (persist) {
        try { localStorage.setItem(CLE, m); } catch {}
      }
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', eff === 'light' ? '#F5F6F4' : '#0C1419');
      window.dispatchEvent(new CustomEvent('5trade-theme', { detail: { mode: m, effective: eff } }));
      return eff;
    },

    /** Bascule entre clair et sombre et persiste le choix. */
    basculer() {
      const next = ThemeManager.actuel() === 'light' ? 'dark' : 'light';
      return ThemeManager.appliquer(next, { persist: true });
    },

    /** Applique le thème sauvegardé au démarrage avant le premier rendu React. */
    init() {
      ThemeManager.appliquer(ThemeManager.mode(), { persist: false });
      try {
        const mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)');
        if (mq && typeof mq.addEventListener === 'function') {
          mq.addEventListener('change', () => {
            if (ThemeManager.mode() === 'system') {
              ThemeManager.appliquer('system', { persist: false });
            }
          });
        }
      } catch {}
    }
  };

  // Applique avant le premier rendu React pour éviter un clignotement.
  ThemeManager.init();

  // ─── Raccourcis clavier ────────────────────────────────────────
  const Raccourcis = (() => {
    const actions = new Map();
    let actif = true;

    const dansUnChamp = () =>
      ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(document.activeElement && document.activeElement.tagName) || !!document.activeElement?.isContentEditable;

    function enregistrer(combo, action, description) {
      actions.set(combo.toLowerCase(), { action, description });
    }

    function gerer(e) {
      if (!actif || e.defaultPrevented || e.isComposing || (e.key!=='Escape' && dansUnChamp())) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;   // on laisse le navigateur
      const combo = e.key.toLowerCase();
      const r = actions.get(combo);
      if (!r) return;
      e.preventDefault();
      r.action(e);
    }

    enregistrer('1', () => window.dispatchEvent(new CustomEvent('5trade-nav', { detail: 'live' })), 'Onglet Direct');
    enregistrer('2', () => window.dispatchEvent(new CustomEvent('5trade-nav', { detail: 'analyze' })), 'Onglet Analyse');
    enregistrer('3', () => window.dispatchEvent(new CustomEvent('5trade-nav', { detail: 'strategies' })), 'Onglet Stratégies');
    enregistrer('4', () => window.dispatchEvent(new CustomEvent('5trade-nav', { detail: 'journal' })), 'Onglet Journal');
    enregistrer('5', () => window.dispatchEvent(new CustomEvent('5trade-nav', { detail: 'alerts' })), 'Onglet Alertes');
    enregistrer('r', () => window.dispatchEvent(new CustomEvent('5trade-refresh')), 'Rafraîchir les données');
    enregistrer('escape', () => window.dispatchEvent(new CustomEvent('5trade-escape')), 'Fermer / annuler');

    document.addEventListener('keydown', gerer);

    return {
      enregistrer,
      lister: () => [...actions.entries()].map(([combo, i]) => ({ combo, description: i.description })),
      activer: () => { actif = true; },
      desactiver: () => { actif = false; }
    };
  })();

  window.ThemeManager = ThemeManager;
  window.Raccourcis = Raccourcis;
})();
