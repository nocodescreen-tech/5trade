'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const mountAlerts = require('../routes/alerts');

test('Alerts.appliquerEnvironnement supports both TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID and TELEGRAM_TOKEN/TELEGRAM_CHAT', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), '5trade-alerts-env-'));
  const alertsFile = path.join(tmpDir, 'alerts.json');
  const prevEnv = {
    ALERTS_FICHIER: process.env.ALERTS_FICHIER,
    TELEGRAM_TOKEN: process.env.TELEGRAM_TOKEN,
    TELEGRAM_CHAT: process.env.TELEGRAM_CHAT,
    TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
    TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID
  };

  try {
    process.env.ALERTS_FICHIER = alertsFile;
    delete process.env.TELEGRAM_TOKEN;
    delete process.env.TELEGRAM_CHAT;
    process.env.TELEGRAM_BOT_TOKEN = '123456789:ABCDEFghijklmnopQRSTuvwxyz12345';
    process.env.TELEGRAM_CHAT_ID = '99887766';

    delete require.cache[require.resolve('../delivery/alerts.js')];
    const Alerts = require('../delivery/alerts');
    Alerts.load();
    const cfg = Alerts.get();
    assert.equal(cfg.telegramToken, process.env.TELEGRAM_BOT_TOKEN);
    assert.equal(cfg.telegramChat, process.env.TELEGRAM_CHAT_ID);
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    delete require.cache[require.resolve('../delivery/alerts.js')];
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('POST /api/alerts/test explicitly marks Telegram and Email messages as [TEST] and records no signal', async () => {
  const postRoutes = new Map();
  const app = {
    get() {},
    put() {},
    post(p, ...handlers) { postRoutes.set(p, handlers.at(-1)); },
    delete() {},
    patch() {}
  };

  const sentMails = [];
  let mailResult={ok:true},telegramResult={ok:true,result:{message_id:42}};
  const telegramBodies = [];
  const fetchOrig = global.fetch;
  global.fetch = async (_url, opts) => {
    telegramBodies.push(JSON.parse(opts.body));
    return { ok: true, status: 200, json: async () => telegramResult };
  };

  try {
    mountAlerts(app, {
      requireAuth(_req, _res, next) { next?.(); },
      Alerts: {
        get: () => ({
          telegramToken: '123456789:ABCDEFghijklmnopQRSTuvwxyz12345',
          telegramChat: '99887766',
          email: 'owner@example.invalid'
        })
      },
      DB: { getAccount: async () => ({ email: 'owner@example.invalid' }) },
      sendMail: async payload => { sentMails.push(payload);return mailResult; }
    });

    const handler = postRoutes.get('/api/alerts/test');
    assert.equal(typeof handler, 'function');

    const runCall = async body => {
      let statusCode = 200;
      let jsonBody = null;
      const res = {
        status(code) { statusCode = code; return res; },
        json(obj) { jsonBody = obj; }
      };
      await handler({ body }, res);
      return { statusCode, jsonBody };
    };

    const tg = await runCall({ canal: 'telegram' });
    assert.equal(tg.statusCode, 200);
    assert.equal(tg.jsonBody.testOnly, true);
    assert.equal(tg.jsonBody.signalRecorded, false);
    assert.equal(tg.jsonBody.providerAccepted,true);
    assert.equal(tg.jsonBody.receiptConfirmed,false);
    assert.equal(tg.jsonBody.providerMessageId,42);
    assert.match(telegramBodies[0].text, /\[TEST\]/);
    assert.match(telegramBodies[0].text, /hors signal réel/i);

    const email = await runCall({ canal: 'email' });
    assert.equal(email.statusCode, 200);
    assert.equal(email.jsonBody.testOnly, true);
    assert.equal(email.jsonBody.signalRecorded, false);
    assert.equal(email.jsonBody.providerAccepted,true);
    assert.equal(email.jsonBody.receiptConfirmed,false);
    assert.equal(sentMails[0].singleAttempt,true);
    assert.match(sentMails[0].subject, /\[TEST\]/);
    assert.match(sentMails[0].subject, /hors signal réel/i);
    mailResult=undefined;
    assert.equal((await runCall({canal:'email'})).statusCode,502);
    telegramResult={ok:true};
    assert.equal((await runCall({canal:'telegram'})).statusCode,400);
    assert.equal((await runCall({canal:'unknown'})).statusCode,400);
  } finally {
    global.fetch = fetchOrig;
  }
});
