'use strict';
/**
 * 5TRADE PRO V2.0 — Page Motifs & Patterns (Catalogue natif + Motifs personnalisés + Scan live).
 * Consomme GET /api/patterns/catalog, POST /api/patterns/custom, PATCH /api/patterns/:id/toggle,
 * DELETE /api/patterns/custom/:id et GET /api/patterns?symbol=frxXAUUSD&tf=<tf>.
 */
(function (global) {
  function PatternsPage({ api }) {
    const React = global.React;
    const { useState, useEffect, useCallback } = React;
    const e = React.createElement;

    const [nativeList, setNativeList] = useState([]);
    const [customList, setCustomList] = useState([]);
    const [liveScan, setLiveScan] = useState(null);
    const [tf, setTf] = useState('15m');
    const [filter, setFilter] = useState('all');
    const [search, setSearch] = useState('');
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');

    const [form, setForm] = useState({
      name: '',
      category: 'chandelier',
      direction: 'BUY',
      description: '',
      rules: ''
    });

    const loadAll = useCallback(async () => {
      setLoading(true);
      setError('');
      try {
        const [catRes, liveRes] = await Promise.all([
          api('/patterns/catalog'),
          api(`/patterns?symbol=frxXAUUSD&tf=${encodeURIComponent(tf)}`)
        ]);
        const catData = await catRes.json().catch(() => ({}));
        const liveData = await liveRes.json().catch(() => ({}));
        if (!catRes.ok || catData.success === false) throw new Error(catData.error || 'Catalogue indisponible');
        setNativeList(Array.isArray(catData.native) ? catData.native : []);
        setCustomList(Array.isArray(catData.custom) ? catData.custom : []);
        setLiveScan(liveRes.ok && liveData?.success !== false ? liveData : null);
      } catch (err) {
        setError(err.message || 'Erreur lors du chargement des motifs');
      } finally {
        setLoading(false);
      }
    }, [api, tf]);

    useEffect(() => { loadAll(); }, [loadAll]);

    const addCustom = async (ev) => {
      ev.preventDefault();
      setBusy(true);
      setError('');
      setNotice('');
      try {
        const r = await api('/patterns/custom', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(form)
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.success === false) throw new Error(d.error || 'Ajout refusé');
        setForm({ name: '', category: 'chandelier', direction: 'BUY', description: '', rules: '' });
        setNotice(`Motif « ${d.pattern?.name} » ajouté.`);
        await loadAll();
      } catch (err) {
        setError(err.message || 'Erreur lors de l\'ajout');
      } finally {
        setBusy(false);
      }
    };

    const togglePattern = async (id) => {
      setBusy(true);
      setError('');
      setNotice('');
      try {
        const r = await api(`/patterns/${encodeURIComponent(id)}/toggle`, { method: 'PATCH' });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.success === false) throw new Error(d.error || 'Modification refusée');
        setNotice(`Motif ${d.enabled ? 'activé' : 'mis en pause'}.`);
        await loadAll();
      } catch (err) {
        setError(err.message || 'Erreur lors de la modification');
      } finally {
        setBusy(false);
      }
    };

    const deleteCustom = async (id, name) => {
      setBusy(true);
      setError('');
      setNotice('');
      try {
        const r = await api(`/patterns/custom/${encodeURIComponent(id)}`, { method: 'DELETE' });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.success === false) throw new Error(d.error || 'Suppression refusée');
        setNotice(`Motif personnalisé « ${name} » supprimé.`);
        await loadAll();
      } catch (err) {
        setError(err.message || 'Erreur lors de la suppression');
      } finally {
        setBusy(false);
      }
    };

    const allPatterns = [...customList, ...nativeList];
    const q = search.trim().toLowerCase();
    const filtered = allPatterns.filter(p => {
      if (filter === 'custom' && p.native) return false;
      if (['chandelier', 'graphique', 'structure'].includes(filter) && p.category !== filter) return false;
      if (q && !`${p.name} ${p.description || ''} ${p.rules || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const detectedLive = (() => {
      const p = liveScan?.patterns;
      if (Array.isArray(p)) return p;
      if (p && typeof p === 'object') {
        return [
          ...(Array.isArray(p.chandeliers) ? p.chandeliers : []),
          ...(Array.isArray(p.graphiques) ? p.graphiques : []),
          ...(Array.isArray(p.continuations) ? p.continuations : [])
        ];
      }
      return [];
    })();

    const dirColor = (dir) => dir === 'BUY' ? 'var(--ok)' : dir === 'SELL' ? 'var(--bad)' : 'var(--muted)';

    return e('div', { style: { display: 'grid', gap: 16 } },
      e('section', { className: 'panel', style: { padding: 18 } },
        e('div', { className: 'research-head' },
          e('div', null,
            e('div', { className: 'research-eyebrow' }, 'MOTEUR DE MOTIFS & PATTERNS'),
            e('h2', null, 'Motifs & Patterns (Natifs + Personnalisés)'),
            e('p', null, 'Visualisez tous les motifs surveillés (Avalement, Double Top/Bottom, Doji, Marteau, Inside Bar…), activez/désactivez-les ou ajoutez et supprimez vos propres motifs.')
          ),
          e('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
            e('select', {
              className: 'fld',
              'aria-label': 'Unité de temps du scan motifs',
              value: tf,
              onChange: ev => setTf(ev.target.value),
              style: { width: 'auto', margin: 0 }
            }, ['5m', '15m', '30m', '1h', '4h'].map(u => e('option', { key: u, value: u }, u))),
            e('button', { type: 'button', className: 'btn ghost sm', disabled: loading || busy, onClick: loadAll },
              loading ? 'Chargement…' : 'Actualiser'
            )
          )
        ),
        error && e('p', { role: 'alert', className: 'research-error', style: { marginTop: 10 } }, error),
        notice && e('p', { role: 'status', className: 'research-muted', style: { marginTop: 10, color: 'var(--ok)' } }, notice)
      ),
      e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, `Détections temps réel sur XAUUSD (${tf}) — ${detectedLive.length} motif(s)`),
        detectedLive.length
          ? e('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
              detectedLive.slice(0, 16).map((d, i) => e('span', {
                key: i,
                className: 'badge',
                style: { background: 'var(--panel2)', color: 'var(--txt)', border: '1px solid var(--border)' }
              }, `${d.nom || d.name || d.type || 'Motif'}${d.direction ? ' · ' + d.direction : ''}`))
            )
          : e('p', { className: 'research-muted', style: { margin: 0 } }, 'Aucun motif chandelier/graphique confirmé sur la dernière bougie clôturée.')
      ),
      e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Ajouter un motif personnalisé'),
        e('form', { onSubmit: addCustom, style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 } },
          e('label', { style: { fontSize: 12, color: 'var(--muted)' } }, 'Nom du motif *',
            e('input', { className: 'fld', required: true, minLength: 2, placeholder: 'ex: Engulfing sur OB H1', value: form.name, onChange: ev => setForm(f => ({ ...f, name: ev.target.value })) })
          ),
          e('label', { style: { fontSize: 12, color: 'var(--muted)' } }, 'Catégorie',
            e('select', { className: 'fld', value: form.category, onChange: ev => setForm(f => ({ ...f, category: ev.target.value })) },
              e('option', { value: 'chandelier' }, 'Chandelier'),
              e('option', { value: 'graphique' }, 'Graphique'),
              e('option', { value: 'structure' }, 'Structure SMC')
            )
          ),
          e('label', { style: { fontSize: 12, color: 'var(--muted)' } }, 'Biais',
            e('select', { className: 'fld', value: form.direction, onChange: ev => setForm(f => ({ ...f, direction: ev.target.value })) },
              e('option', { value: 'BUY' }, 'BUY (Haussier)'),
              e('option', { value: 'SELL' }, 'SELL (Baissier)'),
              e('option', { value: 'NEUTRAL' }, 'NEUTRAL (Mixte)')
            )
          ),
          e('label', { style: { fontSize: 12, color: 'var(--muted)' } }, 'Description',
            e('input', { className: 'fld', placeholder: 'Contexte attendu', value: form.description, onChange: ev => setForm(f => ({ ...f, description: ev.target.value })) })
          ),
          e('label', { style: { fontSize: 12, color: 'var(--muted)' } }, 'Règles / Conditions',
            e('input', { className: 'fld', placeholder: 'ex: Clôture au-dessus du précédent haut', value: form.rules, onChange: ev => setForm(f => ({ ...f, rules: ev.target.value })) })
          ),
          e('div', { style: { display: 'flex', alignItems: 'flex-end' } },
            e('button', { type: 'submit', className: 'btn sm', disabled: busy || form.name.trim().length < 2, style: { width: '100%' } },
              busy ? 'Enregistrement…' : 'Ajouter le motif'
            )
          )
        )
      ),
      e('section', { className: 'panel', style: { padding: 18 } },
        e('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 } },
          e('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
            [['all', `Tous (${allPatterns.length})`], ['chandelier', 'Chandeliers'], ['graphique', 'Graphiques'], ['structure', 'Structure'], ['custom', `Personnalisés (${customList.length})`]].map(([k, lbl]) =>
              e('button', {
                key: k,
                type: 'button',
                className: 'strategy-filter' + (filter === k ? ' selected' : ''),
                onClick: () => setFilter(k)
              }, lbl)
            )
          ),
          e('input', {
            className: 'fld',
            type: 'search',
            placeholder: 'Filtrer un motif…',
            value: search,
            onChange: ev => setSearch(ev.target.value),
            style: { width: 220, margin: 0 }
          })
        ),
        filtered.length
          ? e('div', { className: 'research-table-wrap' },
              e('table', { className: 'research-table' },
                e('thead', null, e('tr', null, e('th', null, 'Motif'), e('th', null, 'Catégorie'), e('th', null, 'Biais'), e('th', null, 'Origine'), e('th', null, 'État'), e('th', null, 'Actions'))),
                e('tbody', null, filtered.map(p => e('tr', { key: p.id },
                  e('td', null,
                    e('strong', { style: { color: 'var(--txt)' } }, p.name),
                    p.description && e('div', { style: { fontSize: 12, color: 'var(--muted)' } }, p.description),
                    p.rules && e('div', { style: { fontSize: 11.5, color: 'var(--brand)' } }, `Règle : ${p.rules}`)
                  ),
                  e('td', null, p.category),
                  e('td', { style: { color: dirColor(p.direction), fontWeight: 600 } }, p.direction),
                  e('td', null, p.native ? 'Natif moteur' : 'Personnalisé'),
                  e('td', { style: { color: p.enabled ? 'var(--ok)' : 'var(--muted)', fontWeight: 600 } }, p.enabled ? 'Actif' : 'En pause'),
                  e('td', null,
                    e('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                      e('button', { type: 'button', className: 'btn ghost sm', disabled: busy, onClick: () => togglePattern(p.id) },
                        p.enabled ? 'Désactiver' : 'Activer'
                      ),
                      !p.native && e('button', {
                        type: 'button',
                        className: 'btn ghost sm',
                        style: { color: 'var(--bad)' },
                        disabled: busy,
                        onClick: () => deleteCustom(p.id, p.name)
                      }, 'Supprimer')
                    )
                  )
                )))
              )
            )
          : e('p', { className: 'research-muted' }, 'Aucun motif ne correspond au filtre.')
      )
    );
  }

  global.PatternsPage = PatternsPage;
})(typeof window !== 'undefined' ? window : globalThis);
