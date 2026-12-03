'use strict';
/**
 * 5TRADE PRO V2.0 — Mode polling local Telegram (getUpdates).
 * Permet de tester les 22 commandes en développement local sans webhook HTTPS public.
 * Sécurité : vérifie strictement que le chat correspond au telegramChat configuré.
 */

function createTelegramPoller({ getConfig, onUpdate, fetchFn = globalThis.fetch, intervalMs = 3000 } = {}) {
  let timer = null;
  let running = false;
  let inFlight = false;
  let offset = 0;
  let lastPollAt = null;
  let lastError = null;
  let processedCount = 0;

  function extractChatId(update) {
    const id = update?.message?.chat?.id ?? update?.callback_query?.message?.chat?.id ?? null;
    return id === null || id === undefined ? '' : String(id);
  }

  async function pollOnce() {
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
        if (typeof update.update_id === 'number' && update.update_id >= offset) {
          offset = update.update_id + 1;
        }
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

  function start() {
    if (running) return status();
    running = true;
    lastError = null;
    pollOnce().catch(() => {});
    timer = setInterval(() => {
      if (running) pollOnce().catch(() => {});
    }, Math.max(1500, Number(intervalMs) || 3000));
    if (typeof timer.unref === 'function') timer.unref();
    return status();
  }

  function stop() {
    running = false;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    return status();
  }

  function status() {
    return { running, offset, lastPollAt, lastError, processedCount };
  }

  return { start, stop, pollOnce, status };
}

module.exports = { createTelegramPoller };
