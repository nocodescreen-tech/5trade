'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { TRANSLATIONS, t } = require('../../frontend/src/i18n/translations');
const { createApiClient } = require('../../frontend/src/services/api-client');

test('i18n provides complete FR/EN parity and safe fallback', () => {
  const frKeys = Object.keys(TRANSLATIONS.fr).sort();
  const enKeys = Object.keys(TRANSLATIONS.en).sort();
  assert.deepEqual(frKeys, enKeys);
  assert.equal(t('nav.terminal', 'fr'), 'Terminal Trading');
  assert.equal(t('nav.terminal', 'en'), 'Trading Terminal');
  assert.equal(t('unknown.key', 'en'), 'unknown.key');
});

test('Central API client normalizes HTTP errors and propagates X-Request-ID', async () => {
  const client = createApiClient({
    fetchImpl: async (url, opts) => {
      if (url === '/api/preferences' && opts.method === 'GET') {
        return {
          ok: true,
          status: 200,
          headers: new Map([['x-request-id', 'req-123']]),
          json: async () => ({ success: true, preferences: { defaultInstrument: 'XAUUSD' } })
        };
      }
      return {
        ok: false,
        status: 422,
        headers: new Map([['x-request-id', 'req-422']]),
        json: async () => ({ success: false, error: 'Risque dépassé' })
      };
    }
  });

  const ok = await client.getPreferences();
  assert.equal(ok.requestId, 'req-123');
  assert.equal(ok.data.preferences.defaultInstrument, 'XAUUSD');

  await assert.rejects(
    () => client.openTrade({ pair: 'XAUUSD' }),
    err => err.status === 422 && err.requestId === 'req-422' && err.message === 'Risque dépassé'
  );
});
