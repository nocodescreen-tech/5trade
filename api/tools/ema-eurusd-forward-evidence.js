'use strict';

// Read-only public Options feed. No broker token or connection to 5Trade production.
const { evaluate, SCOPE } = require('../../docs/research/ema-eurusd-m15-prospective');
const URL = 'wss://api.derivws.com/trading/v1/options/ws/public';
const REQUEST = Object.freeze({ ticks_history: SCOPE.symbol, count: 180,
  end: 'latest', style: 'candles', granularity: 900, req_id: 811 });
const incomplete = () => new Error('Réponse Deriv pour EUR/USD M15 non vérifiable.');

function parseReply(reply) {
  if (reply?.req_id !== REQUEST.req_id || reply?.error || reply.msg_type !== 'candles' ||
      reply.echo_req?.ticks_history !== SCOPE.symbol || reply.echo_req?.granularity !== 900 ||
      reply.echo_req?.style !== 'candles' || !Array.isArray(reply.candles) ||
      reply.candles.length === 0 || reply.candles.length > REQUEST.count) throw incomplete();
  return reply.candles.map(b => {
    const epoch = b?.open_time ?? b?.epoch;
    if (!Number.isSafeInteger(epoch) || epoch <= 0 ||
        ![b?.open, b?.high, b?.low, b?.close].every(x => x !== null && x !== undefined && x !== '' && Number(x) > 0)) throw incomplete();
    return { t: epoch * 1000, o: Number(b.open), h: Number(b.high), l: Number(b.low), c: Number(b.close),
      // Maturity is checked against request time, not inferred from receipt time.
      closed: true, provider: SCOPE.provider };
  });
}

function collect(startedAt, { Socket = WebSocket, clock = Date.now } = {}) {
  if (!Number.isSafeInteger(startedAt) || startedAt <= 0 || startedAt > clock()) {
    return Promise.reject(new Error('Date de début prospective explicite requise.'));
  }
  return new Promise((resolve, reject) => {
    const socket = new Socket(URL);
    let requestedAt, finished = false;
    const finish = (err, result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      socket.close();
      if (err) reject(err); else resolve(result);
    };
    const failed = () => finish(new Error('Flux public Deriv non disponible pour ce contrôle.'));
    const timer = setTimeout(failed, 8000);
    socket.addEventListener('open', () => {
      requestedAt = clock();
      socket.send(JSON.stringify(REQUEST));
    }, { once: true });
    socket.addEventListener('message', e => {
      try {
        const reply = JSON.parse(e.data);
        if (requestedAt === undefined || reply?.req_id !== REQUEST.req_id) return;
        const observedAt = clock();
        const candles = parseReply(reply);
        finish(null, evaluate({ ...SCOPE, source: 'deriv-public-options', cached: false, requestedAt, observedAt, candles },
          { startedAt, now: clock() }));
      } catch (err) {
        finish(err);
      }
    });
    socket.addEventListener('error', failed, { once: true });
    socket.addEventListener('close', failed, { once: true });
  });
}

if (require.main === module) {
  const value = process.argv[2];
  const startedAt = typeof value === 'string' && /Z$/.test(value) ? Date.parse(value) : NaN;
  collect(startedAt).then(report => {
    console.log(JSON.stringify(report, null, 2));
    if (!report.evaluated) process.exitCode = 2;
  }).catch(err => { console.error(err.message); process.exitCode = 2; });
}
module.exports = { collect, parseReply };
