'use strict';
/**
 * Bougies clôturées du flux Deriv — les deux voies qui réparent le
 * « closed:false à perpétuité » :
 *  1. déduction temporelle dans parse() (epoch ≥ open_time + granularity) ;
 *  2. fermeture par roulement d'ouverture (une bougie plus récente ⇒ la
 *     précédente est clôturée), y compris quand la source ne le dit jamais.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const market = require('../sources/market');
const deriv = market.providerById('deriv');

const ohlc = (surcharge = {}) => ({
  symbol: 'R_75', open_time: 1_700_000_000, open: '100', high: '105', low: '98', close: '103',
  ...surcharge
});
const parse = value => deriv.parse({ msg_type: 'ohlc', ohlc: value });

test('Deriv ohlc : la clôture est déduite du temps porteur (epoch/granularity)', () => {
  // Ticks dans la période : la bougie reste en formation.
  const enCours = parse(ohlc({ open_time: 1_700_000_000, granularity: 60, epoch: 1_700_000_030 }));
  assert.equal(enCours.candle.closed, false);
  // Le tick porteur est postérieur à la clôture de la période : bougie clôturée.
  const clture = parse(ohlc({ open_time: 1_700_000_000, granularity: 60, epoch: 1_700_000_061 }));
  assert.equal(clture.candle.closed, true);
  // Sans epoch/granularity (ancien format), aucune clôture inventée.
  const ancien = parse(ohlc());
  assert.equal(ancien.candle.closed, false);
});

test('Roulement d\'ouverture : la bougie précédente est publiée clôturée avant la suivante', { timeout: 10000 }, async () => {
  const { WebSocketServer } = require('ws');
  const { once } = require('node:events');
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(server, 'listening');
  const original = deriv.streamUrl;
  const recu = [];
  const waitFor = async predicate => {
    const fin = Date.now() + 3000;
    while (!predicate()) {
      if (Date.now() > fin) throw new Error('Bougie attendue non reçue');
      await new Promise(r => setTimeout(r, 15));
    }
  };
  let socket;
  server.on('connection', s => { socket = s; });
  try {
    deriv.streamUrl = () => 'ws://127.0.0.1:' + server.address().port;
    const stop = market.watch('R_75', '1m', c => recu.push(c), 'deriv');
    await waitFor(() => socket);
    await new Promise(r => setTimeout(r, 100));

    const base = Math.floor(Date.now() / 1000) - 300; // 5 minutes dans le passé
    const envoyer = (openTime, close) => socket.send(JSON.stringify({
      msg_type: 'ohlc',
      ohlc: { symbol: 'R_75', open_time: openTime, open: '100', high: '105', low: '98', close }
    }));

    // Bougie P en formation.
    envoyer(base, '103');
    await waitFor(() => recu.length >= 1);
    assert.equal(recu[0].closed, false);
    assert.equal(recu[0].c, 103);

    // La bougie P+1 arrive : P doit être republiée clôturée, puis P+1 en formation.
    recu.length = 0;
    envoyer(base + 60, '104');
    await waitFor(() => recu.length >= 2);
    assert.equal(recu[0].t, base * 1000, 'la bougie clôturée publiée est bien la précédente');
    assert.equal(recu[0].closed, true, 'la bougie précédente est clôturée au roulement');
    assert.equal(recu[1].t, (base + 60) * 1000);
    assert.equal(recu[1].closed, false, 'la bougie nouvelle est en formation');
    // Même ouverture renvoyée à nouveau (mise à jour intra-période) :
    // aucun doublon de fermeture — la précédente est déjà clôturée.
    recu.length = 0;
    envoyer(base + 60, '105');
    await waitFor(() => recu.length >= 1);
    assert.equal(recu.length, 1, 'pas de republication quand la précédente est déjà fermée');
    assert.equal(recu[0].closed, false);
    stop();
  } finally {
    market.closeStream();
    deriv.streamUrl = original;
    for (const s of server.clients) s.terminate();
    await new Promise(r => server.close(r));
  }
});
