'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SignalPublications = require('../delivery/signal-publications');

test('SignalPublications.recent SQL query exposes publication_key alongside evaluation_id and timing columns', async () => {
  let capturedSql = '';
  const sql = (strings) => {
    capturedSql = strings.join(' ');
    return Promise.resolve([{
      publication_key: 'deriv:frxXAUUSD:15m:strat1:1.0.0:BUY:1700000000000',
      evaluation_id: 77,
      signal: { symbol: 'frxXAUUSD', provider: 'deriv', atClose: 1700000000000 },
      channels: { telegram: true, email: false, push: false },
      created_at: '2026-12-14T20:00:00.000Z',
      finished_at: '2026-12-14T20:00:01.500Z',
      state: 'sent'
    }]);
  };
  sql.json = v => v;

  const repo = SignalPublications.repository(sql);
  const rows = await repo.recent(10);
  assert.match(capturedSql, /\bpublication_key\b/);
  assert.equal(rows[0].publication_key, 'deriv:frxXAUUSD:15m:strat1:1.0.0:BUY:1700000000000');
  assert.equal(rows[0].evaluation_id, 77);
  assert.equal(rows[0].reference,SignalPublications.reference(rows[0].publication_key));
});

test('SignalsCenterPage distinguishes service acceptance from recipient receipt and renders publication_key', async () => {
  const hooks = [];
  const refs = [];
  let cursor = 0;
  let refCursor = 0;
  const effects = [];
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState(initial) {
      const i = cursor++;
      if (!(i in hooks)) hooks[i] = initial;
      return [hooks[i], v => { hooks[i] = typeof v === 'function' ? v(hooks[i]) : v; }];
    },
    useCallback: cb => cb,
    useRef(initial) {
      const i = refCursor++;
      if (!(i in refs)) refs[i] = { current: initial };
      return refs[i];
    },
    useEffect(fn) { effects.push(fn); }
  };

  const context = {
    React,
    URLSearchParams,
    setTimeout: () => 0,
    clearTimeout: () => {}
  };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, '../../frontend/src/pages/signals-center-page.js'), 'utf8'),
    context
  );

  const api = async p => {
    if(p==='/alerts/diagnostic')return {ok:true,json:async()=>({success:true,pret:false,deliveryMode:'observation',strategiesPubliables:0,fichesEnSurveillance:1,ciblesPlanifiees:0,telegramConfigure:true,emailConfigure:true,manques:['aucune version de stratégie validée'],planification:{marches:[{symbol:'R_75',provider:'deriv',strategies:0,cibles:0,raison:'synthetique_recherche_uniquement'}]},fiches:[{id:'s1',titre:'Fiche de test',publiable:false,raison:'Version non validée'}]})};
    if (p.startsWith('/signal-publications')) {
      return {
        ok: true,
        json: async () => ({
          success: true,
          publications: [{
            publication_key: 'pub-key-001',
            reference: '8d259b4b4752d1bdd803c5d7',
            evaluation_id: 91,
            state: 'sent',
            channels: { telegram: true },
            created_at: '2026-12-14T20:00:00.000Z',
            finished_at: '2026-12-14T20:00:01.200Z',
            signal: { atClose: 1700000000000, symbol: 'frxXAUUSD', provider: 'deriv', strategieId: 's1', version: '1.0.0' }
          }]
        })
      };
    }
    return { ok: true, json: async () => ({ success: true }) };
  };

  cursor = 0;
  refCursor = 0;
  effects.length = 0;
  context.SignalsCenterPage({ api });
  effects.forEach(fn => fn());
  await new Promise(r => setImmediate(r));
  cursor = 0;
  refCursor = 0;
  const tree = JSON.stringify(context.SignalsCenterPage({ api }));

  assert.match(tree, /Acceptation par le service ≠ réception confirmée par le destinataire/);
  assert.match(tree, /Acceptée par un service/);
  assert.match(tree, /8d259b4b4752d1bdd803c5d7 · pub-key-001/);
  assert.match(tree, /1\.2 s/);
  assert.match(tree,/Publication bloquée ou prérequis incomplets/);
  assert.match(tree,/Indice synthétique · recherche uniquement/);
  assert.match(tree,/Version non validée/);
  assert.match(tree,/Configuration ≠ réception/);
});
