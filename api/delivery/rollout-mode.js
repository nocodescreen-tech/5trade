'use strict';

// Deployment veto, not a strategy approval. Keep the usual controls (strategy
// version, risk and durable claim) even when external delivery is enabled.
function mode(env=process.env) {
  const value=env.FIVE_TRADE_DELIVERY;
  if (value==='enabled') return 'enabled';
  if (value===undefined && env.NODE_ENV!=='production') return 'enabled';
  return 'observation';
}
function allowed(env) { return mode(env)==='enabled'; }
module.exports={mode,allowed};
