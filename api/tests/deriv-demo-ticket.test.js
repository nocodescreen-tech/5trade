'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');
const { parseDemoTicket } = require('../deriv/demo-ticket');
const { createDerivRouter } = require('../routes/deriv');
const broker = require('../deriv/client');
const DB = require('../core/db');
const body = { symbol: 'R_75', side: 'CALL', minutes: 15, stake: '1.05' };
const ticket = parseDemoTicket(body);

test('Demo preview validates exact ticket and excludes extra modes and order parameters', () => {
  assert.deepEqual(ticket, { symbol: 'R_75', side: 'CALL', minutes: 15, amount: 1.05 });
  for (const x of [{ mode: 'real' }, { buy: 1 }, { stake: 1 }, { stake: '0' }, { stake: '1.001' },
    { stake: '101' }, { symbol: 'frxXAUUSD' }, { minutes: '5' }, { minutes: 1 }, { side: 'MULTUP' }]) {
    assert.equal(parseDemoTicket({ ...body, ...x }), null);
  }
});

test('Demo preview sends proposal only, uses a verified virtual account, strips executable IDs', async () => {
  const keys = ['lireConfig', '_rest', '_openAccount', '_ask'];
  const saved = keys.map(k => broker[k]);
  const originalRead = DB.kvLire;
  const fake = { actif: true, appId: 'test', apiToken: 'fake', account: { loginid: 'V1', isVirtual: true } };
  let config = fake, current = fake, type = 'demo', closed = 0, searches = 0, calls = [], quotePrice = '1.05';
  try {
    broker.lireConfig = async () => config;
    DB.kvLire = async () => current;
    broker._rest = async () => { searches++; return { data: [{ account_id: 'V1', account_type: type, status: 'active', currency: 'USD' }] }; };
    broker._openAccount = async (_, __, account) => {
      assert.deepEqual(account, { loginid: 'V1', isVirtual: true });
      return { close() { closed++; } };
    };
    broker._ask = async (_, payload, operation) => {
      assert.equal(operation, 'proposal');
      calls.push(payload);
      return { proposal: { id: 'EXECUTABLE_ID', ask_price: quotePrice, payout: 1.90 } };
    };
    const out = await broker.propositionDemo(ticket);
    assert.deepEqual(calls, [{ proposal: 1, underlying_symbol: 'R_75', contract_type: 'CALL',
      duration: 15, duration_unit: 'm', amount: 1.05, basis: 'stake', currency: 'USD', req_id: 1 }]);
    assert.equal(out.price, 1.05);
    assert.equal(out.payout, 1.90);
    assert.equal(out.ordersEnabled, false);
    assert.equal(out.mode, 'demo');
    assert.doesNotMatch(JSON.stringify(out), /EXECUTABLE_ID/);
    assert.equal(closed, 1);
    config = { ...fake, account: { loginid: 'V1', isVirtual: false } };
    await assert.rejects(broker.propositionDemo(ticket), { code: 'DEMO_REQUIRED' });
    assert.equal(searches, 1);
    config = fake; type = 'real';
    await assert.rejects(broker.propositionDemo(ticket), { code: 'DEMO_REQUIRED' });
    assert.equal(calls.length, 1);
    type = 'demo'; quotePrice = '1.06';
    await assert.rejects(broker.propositionDemo(ticket), /prix différent/);
    quotePrice = '1.05'; current = null;
    await assert.rejects(broker.propositionDemo(ticket), /Compte modifié/);
    assert.equal(closed, 3);
  } finally {
    keys.forEach((key,i) => { broker[key] = saved[i]; });
    DB.kvLire = originalRead;
  }
});

test('HTTP: preview is session-bound and non-cacheable; direct trade is still forbidden', async () => {
  const app = express(), inputs = [];
  app.use(express.json());
  app.use(createDerivRouter({
    requireAuth(req,res,next) { if (req.get('x-test') === 'owner') return next(); res.sendStatus(401); },
    limiteDerivLecture(_req,_res,next) { next(); },
    derivBroker: { async propositionDemo(input) { inputs.push(input); return { success: true, ordersEnabled: false }; } }
  }));
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise(resolve => server.once('listening',resolve));
    const base = 'http://127.0.0.1:' + server.address().port + '/api/deriv/';
    const post = (path, data, auth = true) => fetch(base+path, { method: 'POST',
      headers: { 'Content-Type':'application/json', ...(auth ? { 'x-test':'owner' } : {}) }, body: JSON.stringify(data) });
    assert.equal((await post('demo-preview', body, false)).status, 401);
    assert.equal((await post('demo-preview', { ...body, mode: 'real' })).status, 400);
    const preview = await post('demo-preview', body);
    assert.equal(preview.status, 200);
    assert.equal(preview.headers.get('Cache-Control'), 'no-store');
    assert.equal((await preview.json()).ordersEnabled, false);
    assert.equal((await post('trade', body)).status, 403);
    assert.deepEqual(inputs,[ticket]);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
