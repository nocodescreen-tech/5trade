'use strict';
/**
 * 5TRADE PRO V2.0 — Client API central frontend (Lot 17).
 *
 * - Support natif d'AbortSignal pour l'annulation des requêtes en vol.
 * - Normalisation stricte des réponses et erreurs HTTP (avec X-Request-ID).
 */

function createApiClient({ baseUrl = '', fetchImpl = globalThis.fetch } = {}) {
  async function request(path, { method = 'GET', body = undefined, signal = undefined, headers = {} } = {}) {
    const opts = {
      method,
      credentials: 'same-origin',
      signal,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    };

    const res = await fetchImpl(`${baseUrl}${path}`, opts);
    const requestId = res.headers?.get ? res.headers.get('x-request-id') : null;
    let payload = null;
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }

    if (!res.ok || (payload && payload.success === false)) {
      const err = new Error(payload?.error || `Erreur HTTP ${res.status}`);
      err.status = res.status;
      err.requestId = requestId;
      err.payload = payload;
      throw err;
    }

    return { data: payload, status: res.status, requestId };
  }

  return {
    request,
    getPreferences: (opts) => request('/api/preferences', opts),
    updatePreferences: (preferences, opts) => request('/api/preferences', { ...opts, method: 'PUT', body: preferences }),
    listTrades: (opts) => request('/api/trades', opts),
    openTrade: (trade, opts) => request('/api/trades', { ...opts, method: 'POST', body: trade }),
    listStrategies: (opts) => request('/api/strategies', opts)
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { createApiClient };
}
