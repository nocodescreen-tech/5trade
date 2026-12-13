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
  const app = express(), inputs = [], confirmations = [];
  app.use(express.json());
  app.use(createDerivRouter({
    requireAuth(req,res,next) { if (req.get('x-test') === 'owner') { req.session={token:'a'.repeat(64)};return next(); } res.sendStatus(401); },
    limiteDerivLecture(_req,_res,next) { next(); },
    derivBroker: {
      async propositionDemo(input) { inputs.push(input); return { success: true, ordersEnabled: false }; },
      async confirmerDerivDemo(...args) { confirmations.push(args);return {success:true,mode:'demo',status:'confirmed'}; }
    }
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
    const confirmation = {confirmationId:'f'.repeat(32),maxPrice:1.05};
    assert.equal((await post('demo-confirm', confirmation, false)).status,401);
    assert.equal((await post('demo-confirm', {...confirmation,mode:'real'})).status,400);
    assert.equal((await post('demo-confirm', confirmation)).status,200);
    assert.deepEqual(confirmations,[['a'.repeat(64),confirmation.confirmationId,1.05]]);
    assert.equal((await post('trade', body)).status, 403);
    assert.deepEqual(inputs,[ticket]);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('manual confirmation is one-shot, session-bound, price-bound and Demo-only', async () => {
  const keys = ['lireConfig', '_rest', '_openAccount', '_ask', '_demoUncertain'];
  const originals = keys.map(key => broker[key]);
  const originalRead = DB.kvLire;
  const oldFlag = process.env.DERIV_DEMO_CONFIRM;
  delete process.env.DERIV_DEMO_CONFIRM;
  const session = 'a'.repeat(64), otherSession = 'b'.repeat(64);
  const fake = { actif:true, appId:'unit', apiToken:'demo-token', account:{ loginid:'DEMO123', isVirtual:true } };
  const providerId = 'X'.repeat(42);
  let current = fake, wire = [], closed = 0, lost = false;
  try {
    broker._demoUncertain = null;
    broker.lireConfig = async () => fake;
    DB.kvLire = async () => current;
    broker._rest = async () => ({ data:[{account_id:'DEMO123',account_type:'demo',status:'active',currency:'USD'}] });
    broker._openAccount = async (_,__,account) => {
      assert.equal(account.isVirtual,true);
      return { readyState:1, close() { closed++; } };
    };
    broker._ask = async (_,payload,type) => {
      wire.push(type);
      if(type==='proposal') return {proposal:{id:providerId,ask_price:'1.05',payout:'1.90'}};
      if(type==='balance') return {balance:{loginid:'DEMO123',balance:100,currency:'USD'}};
      if(type==='portfolio') return {portfolio:{contracts:[]}};
      assert.equal(type,'buy');
      assert.deepEqual(payload,{buy:providerId,price:1.05,req_id:2});
      if (lost) throw Error('no acknowledgement');
      return {buy:{contract_id:123,buy_price:1.05}};
    };
    const quote = await broker.propositionDemo(ticket,session);
    assert.match(quote.confirmationId,/^[a-f0-9]{32}$/);
    assert.doesNotMatch(JSON.stringify(quote),new RegExp(providerId));
    assert.deepEqual(wire,['proposal']);
    assert.equal((await broker.confirmerDerivDemo(otherSession,quote.confirmationId,1.05)).status,'not_sent');
    assert.equal((await broker.confirmerDerivDemo(session,quote.confirmationId,1.06)).status,'not_sent');
    const results = await Promise.all(Array.from({length:2},()=>broker.confirmerDerivDemo(session,quote.confirmationId,1.05)));
    assert.deepEqual(results,[{success:true,mode:'demo',status:'confirmed',contract:123,amount:1.05,currency:'USD'},
      {success:false,mode:'demo',status:'not_sent'}]);
    assert.deepEqual(wire,['proposal','buy']);
    assert.equal(closed,1);

    const wrong = await broker.propositionDemo(ticket,session);
    current = {...fake,account:{...fake.account,isVirtual:false}};
    assert.equal((await broker.confirmerDerivDemo(session,wrong.confirmationId,1.05)).status,'not_sent');
    current = fake;
    const old = await broker.propositionDemo(ticket,session);
    broker._demoTickets.get(old.confirmationId).expires = Date.now()-1;
    assert.equal((await broker.confirmerDerivDemo(session,old.confirmationId,1.05)).status,'not_sent');

    const next = await broker.propositionDemo(ticket,session);
    lost = true;
    assert.equal((await broker.confirmerDerivDemo(session,next.confirmationId,1.05)).status,'unknown');
    assert.equal((await broker.confirmerDerivDemo(session,next.confirmationId,1.05)).status,'not_sent');
    assert.equal((await broker.propositionDemo(ticket,session)).confirmationId,undefined);
    await broker.portefeuilleCompte('demo');
    assert.ok((await broker.propositionDemo(ticket,session)).confirmationId);
    assert.equal(wire.filter(x=>x==='buy').length,2);
    process.env.DERIV_DEMO_CONFIRM = '0';
    assert.equal((await broker.propositionDemo(ticket,session)).confirmationId,undefined);
  } finally {
    for (const key of broker._demoTickets.keys()) broker._dropDemoTicket(key);
    keys.forEach((key,i)=>{broker[key]=originals[i];});
    DB.kvLire=originalRead;
    if (oldFlag === undefined) delete process.env.DERIV_DEMO_CONFIRM; else process.env.DERIV_DEMO_CONFIRM=oldFlag;
  }
});
