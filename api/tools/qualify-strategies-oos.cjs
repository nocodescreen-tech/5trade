'use strict';

const Historique = require('../sources/historique');
const {runOosBacktestLoop,STRICT_CRITERIA}=require('../engine/oos-backtest-loop');
function evaluateSeriesOOS(options={}){
  const {leaderboard=[],...result}=runOosBacktestLoop({...options,modes:['unique']});
  return {...result,results:leaderboard};
}

function runFromLocalArchive({ provider = 'deriv', symbols = ['frxXAUUSD', 'frxEURUSD'], tf = '15m' } = {}) {
  const summary = [];
  for (const symbol of symbols) {
    let candles = [];
    try {
      candles = Historique.charger(provider, symbol, tf);
    } catch {
      candles = [];
    }
    const ev = evaluateSeriesOOS({ provider, symbol, tf, candles });
    summary.push({ symbol, tf, provider, ...ev });
  }
  return summary;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const tfIdx = args.indexOf('--tf');
  const tf = tfIdx >= 0 && args[tfIdx + 1] ? args[tfIdx + 1] : '15m';
  const out = runFromLocalArchive({ tf });
  console.log(JSON.stringify(out, null, 2));
}

module.exports = { STRICT_CRITERIA, evaluateSeriesOOS, runFromLocalArchive };
