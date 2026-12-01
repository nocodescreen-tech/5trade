'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {inspect,validate}=require('../core/config-policy');
test('production requires PostgreSQL and does not disclose credentials',()=>{
  assert.throws(()=>validate({NODE_ENV:'production'}),/DATABASE_URL obligatoire/);
  const result=inspect({DATABASE_URL:'https://secret:private@example.com/db'});
  assert.equal(result.errors.length,1);
  assert.doesNotMatch(JSON.stringify(result),/secret|private|example/);
});
test('optional providers do not prevent startup',()=>{
  const result=validate({NODE_ENV:'production',DATABASE_URL:'postgres://test@localhost/db'});
  assert.equal(result.errors.length,0);
  assert.ok(result.warnings.length);
});
test('reject invalid numeric configuration',()=>{
  const result=inspect({PORT:'0',DB_MAX:'51',OTP_TTL_MINUTES:'NaN',BACKUP_GARDER:'1.5',BACKUP_INTERVALLE_H:'0'});
  assert.equal(result.errors.length,5);
});
