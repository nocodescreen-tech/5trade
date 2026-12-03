'use strict';
/**
 * 5TRADE PRO V2.0 — Mode polling local Telegram (getUpdates) durci.
 * - Persiste offset, mode ('idle' | 'polling' | 'webhook') et fenêtre de déduplication (200 update_id) via kvStore.
 * - Reprise propre après redémarrage sans rejeu.
 * - Exclusion mutuelle stricte entre polling et webhook.
 */

const STATE_KV_KEY = 'telegram_delivery_state_v2';
const MAX_SEEN_IDS = 200;

function createTelegramPoller({ getConfig, onUpdate, kvStore = null, fetchFn = globalThis.fetch, intervalMs = 3000 } = {}) {
  let timer = null;
  let running = false;
  let inFlight = false;
  let hydrated = false;
  let offset = 0;
  let mode = 'idle'; // 'idle' | 'polling' | 'webhook'
  let seenIds = [];
  let lastPollAt = null;
  let lastError = null;
  let processedCount = 0;

  async function hydrate() {
    if (hydrated || !kvStore || typeof kvStore.kvLire !== 'function') {
      hydrated = true;
      return;
    }
    try {
      const saved = await kvStore.kvLire(STATE_KV_KEY, null);
      if (saved && typeof saved === 'object') {
        if (Number.isInteger(saved.offset) && saved.offset >= 0) offset = saved.offset;
        if (['idle', 'polling', 'webhook'].includes(saved.mode)) mode = saved.mode;
        if (Array.isArray(saved.seenIds)) {
          seenIds = saved.seenIds.filter(Number.isInteger).slice(-MAX_SEEN_IDS);
        }
      }
    } catch (_) {}
    hydrated = true;
  }

  async function persist() {
    if (!kvStore || typeof kvStore.kvEcrire !== 'function') return;
    try {
      await kvStore.kvEcrire(STATE_KV_KEY, {
        offset,
        mode,
        seenIds: seenIds.slice(-MAX_SEEN_IDS),
        updatedAt: new Date().toISOString()
      });
    } catch (_) {}
  }

  async function markSeen(updateId) {
    await hydrate();
    if (!Number.isInteger(updateId)) return true;
    if (seenIds.includes(updateId)) return false;
    seenIds.push(updateId);
    if (seenIds.length > MAX_SEEN_IDS) seenIds = seenIds.slice(-MAX_SEEN_IDS);
    if (updateId >= offset) offset = updateId + 1;
    await persist();
    return true;
  }

  function extractChatId(update) {
    const id = update?.message?.chat?.id ?? update?.callback_query?.message?.chat?.id ?? null;
    return id === null || id === undefined ? '' : String(id);
  }

  async function pollOnce() {
    await hydrate();
    if (mode === 'webhook') {
      return { ok: false, error: 'Exclusion mutuelle : mode webhook actif', processed: 0 };
    }
    if (inFlight) return { ok: true, skipped: true, processed: 0 };
    const cfg = typeof getConfig === 'function' ? getConfig() : {};
    const token = String(cfg?.telegramToken || '').trim();
    const expectedChat = String(cfg?.telegramChat || '').trim();
    if (!token || !expectedChat) {
      lastError = 'Jeton ou identifiant chat Telegram manquant';
      return { ok: false, error: lastError, processed: 0 };
    }
    inFlight = true;
    let processed = 0;
    try {
      const url = `https://api.telegram.org/bot${token}/getUpdates?offset=${offset}&timeout=0&allowed_updates=${encodeURIComponent(JSON.stringify(['message', 'callback_query']))}`;
      const res = await fetchFn(url, { signal: AbortSignal.timeout(8000) });
      const data = await res.json().catch(() => ({}));
      lastPollAt = new Date().toISOString();
      if (!res.ok || !data?.ok || !Array.isArray(data.result)) {
        lastError = data?.description || `HTTP ${res.status}`;
        return { ok: false, error: lastError, processed: 0 };
      }
      lastError = null;
      for (const update of data.result) {
        const uid = update?.update_id;
        const isNew = await markSeen(uid);
        if (!isNew) continue;
        if (extractChatId(update) !== expectedChat) continue;
        await onUpdate(update, cfg);
        processed += 1;
        processedCount += 1;
      }
      return { ok: true, processed };
    } catch (err) {
      lastError = err?.message || 'Erreur polling Telegram';
      return { ok: false, error: lastError, processed };
    } finally {
      inFlight = false;
    }
  }

  async function start() {
    await hydrate();
    if (running) return status();
    mode = 'polling';
    running = true;
    lastError = null;
    await persist();
    pollOnce().catch(() => {});
    timer = setInterval(() => {
      if (running && mode === 'polling') pollOnce().catch(() => {});
    }, Math.max(1500, Number(intervalMs) || 3000));
    if (typeof timer.unref === 'function') timer.unref();
    return status();
  }

  async function stop(nextMode = 'idle') {
    running = false;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (['idle', 'webhook'].includes(nextMode)) {
      mode = nextMode;
      await persist();
    }
    return status();
  }

  async function setWebhookMode() {
    return stop('webhook');
  }

  function status() {
    return { running, mode, offset, seenCount: seenIds.length, lastPollAt, lastError, processedCount };
  }

  return { start, stop, setWebhookMode, markSeen, pollOnce, hydrate, status };
}

module.exports = { createTelegramPoller, STATE_KV_KEY };
