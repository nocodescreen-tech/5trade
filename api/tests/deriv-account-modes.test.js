'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const broker = require('../deriv/client');
const DB = require('../core/db');
const express = require('express');
const { createDerivRouter } = require('../routes/deriv');

test('each explicit mode reads only its active Deriv account; never falls back or trades', async () => {
  const keys = ['lireConfig', '_rest', '_openAccount', '_ask', '_cachedConfig'];
  const saved = keys.map(k => broker[k]);
  const oldRead = DB.kvLire;
  const cfg = { actif: true, appId: 'fixture', apiToken: 'fixture-token', account: { loginid: 'DEMO1', isVirtual: true } };
  let current = cfg;
  let opened = [], sent = [];
  let accounts = [
    { account_id: 'REAL1', account_type: 'real', status: 'active', currency: 'EUR' },
    { account_id: 'DEMO1', account_type: 'demo', status: 'active', currency: 'USD' },
    { account_id: 'REAL0', account_type: 'real', status: 'closed', currency: 'USD' }
  ];
  try {
    broker.lireConfig = async () => cfg;
    DB.kvLire = async () => current;
    broker._rest = async () => ({ data: accounts });
    broker._openAccount = async (_, __, identity) => { opened.push(identity); return { identity, close() {} }; };
    broker._ask = async (ws, payload, kind) => {
      sent.push(payload);
      return kind === 'balance' ? { balance: { loginid: ws.identity.loginid, balance: ws.identity.isVirtual ? 100 : 0,
        currency: ws.identity.isVirtual ? 'USD' : 'EUR' } } : { portfolio: { contracts: [] } };
    };
    assert.deepEqual((await broker.portefeuilleCompte('demo')).account, { loginid: 'DEMO1', isVirtual: true, currency: 'USD', balance: 100 });
    const real = await broker.portefeuilleCompte('real');
    assert.deepEqual(real.account, { loginid: 'REAL1', isVirtual: false, currency: 'EUR', balance: 0 });
    assert.equal(real.ordersEnabled, false);
    assert.deepEqual(opened, [{ loginid: 'DEMO1', isVirtual: true }, { loginid: 'REAL1', isVirtual: false }]);
    assert.deepEqual(sent, [{ balance: 1, req_id: 1 }, { portfolio: 1, req_id: 2 }, { balance: 1, req_id: 1 }, { portfolio: 1, req_id: 2 }]);
    accounts.push({ account_id: 'REAL2', account_type: 'real', status: 'active' });
    await assert.rejects(broker.portefeuilleCompte('real'), /plusieurs comptes réel/);
    accounts = accounts.filter(a => a.account_type === 'demo');
    await assert.rejects(broker.portefeuilleCompte('real'), /aucun compte réel/);
    assert.equal(opened.length, 2);
    current = null;
    await assert.rejects(broker.portefeuilleCompte('demo'), /configuration modifiée/);
  } finally {
    keys.forEach((k, i) => { broker[k] = saved[i]; });
    DB.kvLire = oldRead;
  }
});

test('HTTP: validates mode, keeps legacy default and rejects all broker orders', async () => {
  const reads = [];
  const api = express();
  api.use(createDerivRouter({
    requireAuth: (req, res, next) => req.headers['x-fixture'] === 'owner' ? next() : res.sendStatus(401),
    limiteDerivLecture: (_, __, next) => next(),
    derivBroker: {
      portefeuilleDemo: async () => { reads.push('legacy'); return { ordersEnabled: false }; },
      portefeuilleCompte: async mode => { reads.push(mode); return { ordersEnabled: false }; }
    }
  }));
  const server = api.listen(0, '127.0.0.1');
  try {
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port + '/api/deriv/';
    const headers = { 'x-fixture': 'owner' };
    assert.equal((await fetch(base + 'portfolio?mode=real')).status, 401);
    for (const path of ['portfolio', 'portfolio?mode=demo', 'portfolio?mode=real']) {
      const r = await fetch(base + path, { headers });
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('cache-control'), 'no-store');
      assert.equal((await r.json()).ordersEnabled, false);
    }
    for (const path of ['portfolio?mode=other', 'portfolio?mode=real&mode=demo']) {
      assert.equal((await fetch(base + path, { headers })).status, 400);
    }
    const r = await fetch(base + 'trade', { method: 'POST', headers });
    assert.equal(r.status, 403);
    assert.equal((await r.json()).ordersEnabled, false);
    assert.deepEqual(reads, ['legacy', 'demo', 'real']);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
