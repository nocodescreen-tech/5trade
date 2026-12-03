'use strict';
/**
 * 5TRADE PRO V2.0 — Centre des Signaux Canoniques (Lot 07).
 * Consomme GET /api/scan, GET /api/history et POST /api/signals/evaluate (fail-closed).
 */
(function (global) {
  function SignalsCenterPage({ api, onToJournal, onOpenTerminal }) {
    const React = global.React;
    const { useState, useEffect, useCallback } = React;
    const e = React.createElement;

    const [scanSignals, setScanSignals] = useState([]);
    const [history, setHistory] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    const [form, setForm] = useState({
      instrument: 'XAUUSD',
      timeframe: '5m',
      direction: 'BUY',
      entry: '',
      stopLoss: '',
      tp1: '',
      tp2: '',
      tp3: '',
      minRR: '1.5'
    });
    const [evalBusy, setEvalBusy] = useState(false);
    const [evalError, setEvalError] = useState('');
    const [evalResult, setEvalResult] = useState(null);

    const loadData = useCallback(async () => {
      setLoading(true);
      setError('');
      try {
        const [sRes, hRes] = await Promise.all([api('/scan'), api('/history')]);
        const sData = await sRes.json().catch(() => ({}));
        const hData = await hRes.json().catch(() => ({}));
        setScanSignals(Array.isArray(sData?.signaux) ? sData.signaux : []);
        setHistory(Array.isArray(hData?.history) ? hData.history : []);
      } catch (err) {
        setError(err.message || 'Impossible de charger les signaux');
      } finally {
        setLoading(false);
      }
    }, [api]);

    useEffect(() => { loadData(); }, [loadData]);

    const evaluateSignal = async (ev) => {
      ev.preventDefault();
      setEvalBusy(true);
      setEvalError('');
      setEvalResult(null);
      try {
        const payload = {
          instrument: form.instrument,
          timeframe: form.timeframe,
          strategyId: 'manual-check',
          bias: form.direction,
          direction: form.direction,
          entry: form.entry ? Number(form.entry) : null,
          stopLoss: form.stopLoss ? Number(form.stopLoss) : null,
          tp1: form.tp1 ? Number(form.tp1) : null,
          tp2: form.tp2 ? Number(form.tp2) : null,
          tp3: form.tp3 ? Number(form.tp3) : null,
          minRR: Number(form.minRR) || 1.5
        };
        const r = await api('/signals/evaluate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.success === false) throw new Error(d.error || 'Évaluation refusée');
        setEvalResult(d.signal || null);
      } catch (err) {
        setEvalError(err.message || 'Erreur lors de l\'évaluation');
      } finally {
        setEvalBusy(false);
      }
    };

    const stateColor = (st) => {
      const s = String(st || '').toUpperCase();
      if (s === 'BUY') return 'var(--ok)';
      if (s === 'SELL' || s === 'BLOCKED' || s === 'INVALIDATED') return 'var(--bad)';
      return 'var(--warn)';
    };

    const computeTheoreticalRR = (res) => {
      if (!res) return null;
      const en = Number(res.entry);
      const sl = Number(res.stopLoss);
      const t1 = Number(res.tp1);
      if (!Number.isFinite(en) || !Number.isFinite(sl) || !Number.isFinite(t1)) return null;
      const risk = Math.abs(en - sl);
      const reward = Math.abs(t1 - en);
      if (risk <= 0) return null;
      const dir = String(res.direction || '').toUpperCase();
      if (dir === 'BUY' && !(sl < en && en < t1)) return null;
      if (dir === 'SELL' && !(sl > en && en > t1)) return null;
      return (reward / risk).toFixed(2);
    };
    const theoreticalRR = computeTheoreticalRR(evalResult);

    return e('div', { style: { display: 'grid', gap: 16 } },
      e('section', { className: 'panel', style: { padding: 18 } },
        e('div', { className: 'research-head' },
          e('div', null,
            e('div', { className: 'research-eyebrow' }, 'SIGNAL ENGINE V2 · FAIL-CLOSED'),
            e('h2', null, 'Centre des signaux canoniques'),
            e('p', null, 'Valide la cohérence Entry / Stop Loss / TP et le R:R minimum côté serveur. Les évaluations consultatives restent bloquées pour l\'exécution tant que le flux marché et le Risk Guard serveur ne sont pas validés.')
          ),
          e('button', { type: 'button', className: 'btn ghost sm', disabled: loading, onClick: loadData },
            loading ? 'Chargement…' : 'Actualiser'
          )
        ),
        error && e('p', { role: 'alert', className: 'research-error', style: { marginTop: 10 } }, error)
      ),
      e('section', { className: 'panel', style: { padding: 18 } },
        e('h3', { style: { marginTop: 0, fontSize: 15, color: 'var(--txt)' } }, 'Évaluateur de Signal Canonique (POST /api/signals/evaluate)'),
        e('form', { onSubmit: evaluateSignal, style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginTop: 12 } },
          e('label', { style: { fontSize: 12, color: 'var(--muted)' } }, 'Instrument',
            e('select', { className: 'fld', value: form.instrument, onChange: ev => setForm(f => ({ ...f, instrument: ev.target.value })) },
              ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'BTCUSD', 'US100'].map(sym => e('option', { key: sym, value: sym }, sym))
            )
          ),
          e('label', { style: { fontSize: 12, color: 'var(--muted)' } }, 'Unité de temps',
            e('select', { className: 'fld', value: form.timeframe, onChange: ev => setForm(f => ({ ...f, timeframe: ev.target.value })) },
              ['5m', '15m', '30m', '1h', '4h'].map(u => e('option', { key: u, value: u }, u))
            )
          ),
          e('label', { style: { fontSize: 12, color: 'var(--muted)' } }, 'Direction',
            e('select', { className: 'fld', value: form.direction, onChange: ev => setForm(f => ({ ...f, direction: ev.target.value })) },
              e('option', { value: 'BUY' }, 'BUY'),
              e('option', { value: 'SELL' }, 'SELL')
            )
          ),
          e('label', { style: { fontSize: 12, color: 'var(--muted)' } }, 'Entry',
            e('input', { className: 'fld', type: 'number', step: 'any', required: true, placeholder: 'ex: 3640', value: form.entry, onChange: ev => setForm(f => ({ ...f, entry: ev.target.value })) })
          ),
          e('label', { style: { fontSize: 12, color: 'var(--muted)' } }, 'Stop Loss',
            e('input', { className: 'fld', type: 'number', step: 'any', required: true, placeholder: 'ex: 3630', value: form.stopLoss, onChange: ev => setForm(f => ({ ...f, stopLoss: ev.target.value })) })
          ),
          e('label', { style: { fontSize: 12, color: 'var(--muted)' } }, 'TP1',
            e('input', { className: 'fld', type: 'number', step: 'any', required: true, placeholder: 'ex: 3660', value: form.tp1, onChange: ev => setForm(f => ({ ...f, tp1: ev.target.value })) })
          ),
          e('label', { style: { fontSize: 12, color: 'var(--muted)' } }, 'R:R min',
            e('input', { className: 'fld', type: 'number', step: '0.1', min: '0.5', value: form.minRR, onChange: ev => setForm(f => ({ ...f, minRR: ev.target.value })) })
          ),
          e('div', { style: { display: 'flex', alignItems: 'flex-end' } },
            e('button', { type: 'submit', className: 'btn sm', disabled: evalBusy, style: { width: '100%' } },
              evalBusy ? 'Vérification…' : 'Évaluer côté serveur'
            )
          )
        ),
        evalError && e('p', { role: 'alert', className: 'research-error', style: { marginTop: 10 } }, evalError),
        evalResult && e('div', { className: 'panel', style: { marginTop: 14, padding: 14, background: 'var(--panel2)', border: '1px solid var(--border)' } },
          e('div', { style: { display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' } },
            e('strong', { style: { color: stateColor(evalResult.state), fontSize: 15 } }, `État : ${evalResult.state}`),
            e('span', { className: 'badge' }, `R:R serveur : ${evalResult.rr ?? 'N/A (bloqué)'}`),
            theoreticalRR && e('span', { className: 'badge' }, `R:R théorique niveaux : ${theoreticalRR}`),
            e('span', { className: 'badge' }, `Exécution autorisée : ${evalResult.executionPermission ? 'OUI' : 'NON (fail-closed)'}`)
          ),
          Array.isArray(evalResult.blocks) && evalResult.blocks.length > 0 && e('div', { style: { marginTop: 8, fontSize: 12.5, color: 'var(--muted)' } },
            `Motifs de blocage serveur : ${evalResult.blocks.join(' · ')}`
          ),
          onToJournal && e('div', { style: { marginTop: 10, display: 'flex', gap: 8 } },
            e('button', {
              type: 'button',
              className: 'btn ghost sm',
              onClick: () => onToJournal({
                pair: evalResult.instrument,
                direction: evalResult.direction,
                entry: evalResult.entry,
                sl: evalResult.stopLoss,
                tp: evalResult.tp1
              })
            }, 'Pré-remplir le Journal')
          )
        )
      ),
      e('section', { className: 'panel', style: { padding: 18 } },
        e('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 } },
          e('h3', { style: { margin: 0, fontSize: 15, color: 'var(--txt)' } }, `Signaux du dernier scan (${scanSignals.length}) · Historique analyses (${history.length})`),
          onOpenTerminal && e('button', { type: 'button', className: 'btn ghost sm', onClick: onOpenTerminal }, 'Voir sur le Terminal')
        ),
        scanSignals.length
          ? e('div', { className: 'research-table-wrap' },
              e('table', { className: 'research-table' },
                e('thead', null, e('tr', null, e('th', null, 'Symbole'), e('th', null, 'UT'), e('th', null, 'Statut'), e('th', null, 'Direction'), e('th', null, 'Stratégie'))),
                e('tbody', null, scanSignals.slice(0, 20).map((s, idx) => e('tr', { key: idx },
                  e('td', null, s.symbole || s.symbol || '—'),
                  e('td', null, s.timeframe || '—'),
                  e('td', null, s.statut || s.etat || '—'),
                  e('td', null, s.direction || '—'),
                  e('td', null, s.strategie || '—')
                )))
              )
            )
          : e('p', { className: 'research-muted' }, 'Aucun signal dans le dernier scan enregistré.')
      )
    );
  }

  global.SignalsCenterPage = SignalsCenterPage;
})(typeof window !== 'undefined' ? window : globalThis);
