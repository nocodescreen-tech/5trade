'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const Rollout = require('../delivery/rollout-mode');

test('production and mistyped modes cannot notify without opt-in',()=>{
  for (const value of [undefined,'','observation','ENABLE','1','enabled '])
    assert.equal(Rollout.allowed({NODE_ENV:'production',FIVE_TRADE_DELIVERY:value}),false);
  assert.equal(Rollout.allowed({NODE_ENV:'production',FIVE_TRADE_DELIVERY:'enabled'}),true);
  assert.equal(Rollout.allowed({NODE_ENV:'development'}),true);
  assert.equal(Rollout.allowed({NODE_ENV:'development',FIVE_TRADE_DELIVERY:'observation'}),false);
});

test('forced alerts and authenticated external routes are blocked before side effects',async()=>{
  const old=process.env.FIVE_TRADE_DELIVERY;
  process.env.FIVE_TRADE_DELIVERY='observation';
  const Alerts=require('../delivery/alerts');
  const app={routes:new Map()};
  for (const method of ['get','put','post']) app[method]=(url,...handlers)=>app.routes.set(method+' '+url,handlers);
  const auth=()=>{};
  try{
    require('../routes/alerts')(app,{Alerts,requireAuth:auth});
    for(const url of ['alerts/test','alerts/telegram/trouver','alerts/telegram/sync-commands',
      'alerts/telegram/set-webhook','alerts/telegram/polling/start','recap/envoyer-telegram','alerts/telegram/briefing']){
      const [requireAuth,guard]=app.routes.get('post /api/'+url);
      assert.equal(requireAuth,auth);
      const sent={status(n){this.code=n;return this;},json(body){this.body=body;}};
      guard({},sent,()=>assert.fail('effet externe autorisé'));
      assert.equal(sent.code,409);
      assert.equal(sent.body.deliveryMode,'observation');
    }
    const r=await Alerts.verifier(true);
    assert.equal(r.controle,false);
    assert.equal(r.envoyes,0);
    assert.match(r.raison,/observation/);
  }finally{
    if(old===undefined)delete process.env.FIVE_TRADE_DELIVERY;
    else process.env.FIVE_TRADE_DELIVERY=old;
  }
});
