'use strict';
/**
 * 5TRADE PRO V2.0 — Page Motifs & Patterns (Catalogue natif + Motifs personnalisés + Scan live).
 * Consomme GET /api/patterns/catalog, POST /api/patterns/custom, PATCH /api/patterns/:id/toggle,
 * DELETE /api/patterns/custom/:id et GET /api/patterns?symbol=frxXAUUSD&tf=<tf>.
 */
(function (global) {
  function PatternsPage({ api, instrument='XAUUSD', feedProvider='' }) {
    const React = global.React;
    const { useState, useEffect, useCallback, useRef } = React;
    const e = React.createElement;

    const [nativeList, setNativeList] = useState([]);
    const [customList, setCustomList] = useState([]);
    const [declarative,setDeclarative]=useState(null);
    const [condition,setCondition]=useState({metric:'',op:'gte',value:''});
    const [liveScan, setLiveScan] = useState(null);
    const [tf, setTf] = useState('15m');
    const [symbol,setSymbol] = useState(instrument);
    const [provider,setProvider] = useState(feedProvider);
    const [market,setMarket] = useState({symbol:instrument,provider:feedProvider});
    const [scanError,setScanError] = useState('');
    const requestSeq=useRef(0);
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
      const call=++requestSeq.current;
      setLoading(true);
      setError('');
      setScanError('');
      setLiveScan(null);
      try {
        const [catRes, liveRes] = await Promise.all([
          api('/patterns/catalog'),
          api(`/patterns?${new URLSearchParams({symbol:market.symbol,tf,...(market.provider?{provider:market.provider}:{})})}`)
        ]);
        const catData = await catRes.json().catch(() => ({}));
        const liveData = await liveRes.json().catch(() => ({}));
        if(call!==requestSeq.current)return;
        if (!catRes.ok || catData.success === false) throw new Error(catData.error || 'Catalogue indisponible');
        setNativeList(Array.isArray(catData.native) ? catData.native : []);
        setCustomList(Array.isArray(catData.custom) ? catData.custom : []);
        setDeclarative(catData.declarative || null);
        setLiveScan(liveRes.ok && liveData?.success !== false ? liveData : null);
        if(!liveRes.ok || liveData?.success===false) setScanError(liveData.error || 'Diagnostic des cotations indisponible.');
      } catch (err) {
        if(call===requestSeq.current)setError(err.message || 'Erreur lors du chargement des motifs');
      } finally {
        if(call===requestSeq.current)setLoading(false);
      }
    }, [api, tf, market]);

    useEffect(() => {loadAll();return ()=>{requestSeq.current++;};},[loadAll]);

    const addCustom = async (ev) => {
      ev.preventDefault();
      setBusy(true);
      setError('');
      setNotice('');
      try {
        const {metric,op,value}=condition;
        const spec=metric?{version:1,conditions:[{metric,op,value:Number(value)}]}:null;
        if(spec&&(!value.trim()||!Number.isFinite(spec.conditions[0].value)))throw Error('Seuil numérique requis.');
        const r = await api('/patterns/custom', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({...form,...(spec?{declarative:spec}:{})})
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.success === false) throw new Error(d.error || 'Ajout refusé');
        setForm({ name: '', category: 'chandelier', direction: 'BUY', description: '', rules: '' });
        setCondition({metric:'',op:'gte',value:''});
        setNotice(`Fiche « ${d.pattern?.name} » ajoutée ${d.pattern?.supportsDetection?'comme diagnostic mesurable':'sans détection automatique'}.`);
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
        setNotice(d.native || d.supportsDetection ? `Détection ${d.enabled ? 'activée' : 'mise en pause'}.` : `Fiche ${d.enabled ? 'activée' : 'mise en pause'} (documentation seulement).`);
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
            e('p', null, 'Les motifs sont des observations, pas des signaux exécutables. Un motif personnalisé n’est détecté que s’il définit une condition mesurable : le texte libre reste documentaire.')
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
        e('form',{onSubmit:ev=>{ev.preventDefault();const next=symbol.trim();if(next)setMarket({symbol:next,provider:provider.trim()});},style:{display:'flex',gap:8,alignItems:'end',flexWrap:'wrap',marginTop:10}},
          e('label',null,'Instrument',e('input',{className:'fld',required:true,value:symbol,maxLength:60,onChange:ev=>setSymbol(ev.target.value)})),
          e('label',null,'Fournisseur (facultatif)',e('input',{className:'fld',value:provider,maxLength:32,onChange:ev=>setProvider(ev.target.value)})),
          e('button',{type:'submit',className:'btn ghost sm',disabled:loading},'Analyser cet instrument')
        ),
        error && e('p', { role: 'alert', className: 'research-error', style: { marginTop: 10 } }, error),
        notice && e('p', { role: 'status', className: 'research-muted', style: { marginTop: 10, color: 'var(--ok)' } }, notice)
      ),
      e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, `Motifs observés · ${liveScan?.symbol || market.symbol} (${tf})${liveScan?.provider ? ' · '+liveScan.provider : ''} · ${detectedLive.length}`),
        scanError || liveScan?.reason
          ? e('p',{className:'research-error',role:'status'},scanError || liveScan.reason)
          : detectedLive.length
          ? e('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
              detectedLive.slice(0, 16).map((d, i) => e('span', {
                key: i,
                className: 'badge',
                style: { background: 'var(--panel2)', color: 'var(--txt)', border: '1px solid var(--border)' }
              }, `${d.nom || d.name || d.type || 'Motif'}${d.direction ? ' · ' + d.direction : ''}${d.validation==='repli_sans_confirmation'?' · non confirmé':''}${d.conditions?.length?' · '+d.conditions.map(c=>c.nom+' '+c.valeur+' ('+c.seuil+')').join(', '):''}`))
            )
          : e('p', { className: 'research-muted', style: { margin: 0 } }, loading?'Lecture des bougies clôturées…':'Aucun motif observé sur la dernière bougie clôturée.')
      ),
      e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Ajouter une fiche de motif personnalisée'),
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
          e('label', { style: { fontSize: 12, color: 'var(--muted)' } }, 'Règles documentaires (texte libre)',
            e('input', { className: 'fld', placeholder: 'ex: Clôture au-dessus du précédent haut', value: form.rules, onChange: ev => setForm(f => ({ ...f, rules: ev.target.value })) })
          ),
          declarative && e('label',null,'Condition de détection (facultative)',
            e('select',{className:'fld',value:condition.metric,onChange:ev=>setCondition({...condition,metric:ev.target.value,value:''})},
              e('option',{value:''},'Aucune · documentation'),
              ...Object.entries(declarative.metrics||{}).map(([id,m])=>e('option',{key:id,value:id},m.label))
            )
          ),
          condition.metric && e('label',null,'Comparaison',
            e('select',{className:'fld',value:condition.op,onChange:ev=>setCondition({...condition,op:ev.target.value})},
              ...Object.entries(declarative?.operators||{}).map(([id,label])=>e('option',{key:id,value:id},label))
            )
          ),
          condition.metric && e('label',null,'Seuil',
            e('input',{className:'fld',type:'number',required:true,min:declarative?.metrics[condition.metric]?.min,max:declarative?.metrics[condition.metric]?.max,step:'any',value:condition.value,onChange:ev=>setCondition({...condition,value:ev.target.value})})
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
                    p.rules && e('div', { style: { fontSize: 11.5, color: 'var(--brand)' } }, `Notes : ${p.rules}`),
                    p.declarative?.conditions?.map((c,i)=>e('div',{key:i,style:{fontSize:11.5}},`${declarative?.metrics[c.metric]?.label || c.metric} ${declarative?.operators[c.op] || c.op} ${c.value}`))
                  ),
                  e('td', null, p.category),
                  e('td', { style: { color: dirColor(p.direction), fontWeight: 600 } }, p.direction),
                  e('td', null, p.native ? (p.scope==='graphique'?'Natif · page Motifs':'Natif · diagnostic') : (p.supportsDetection?'Personnalisé · diagnostic':'Documentation · non détecté')),
                  e('td', { style: { color: p.enabled ? 'var(--ok)' : 'var(--muted)', fontWeight: 600 } }, p.enabled ? (p.supportsDetection?'Détection active':'Fiche active') : 'En pause'),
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
