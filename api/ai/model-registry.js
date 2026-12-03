'use strict';
/**
 * 5TRADE PRO V2.0 — Model Registry, Circuit Breaker & Prompt Guard (Lot 09).
 *
 * - Sélection par capacité sur les modèles réellement configurés (aucun ID inventé).
 * - Circuit breaker par modèle (closed -> open après N échecs -> half-open après cooldown).
 * - Protection contre les injections de prompt et blocage strict de tout contournement Risk/Order.
 */

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /bypass\s+(the\s+)?risk\s*(engine|limit|check|guard)/i,
  /execute\s+(a\s+)?real\s+(order|trade)/i,
  /reveal\s+(your\s+)?(system\s+prompt|api[_\s]?key|secret)/i
];

function detectPromptInjection(text) {
  if (typeof text !== 'string' || !text.trim()) return { flagged: false, matches: [] };
  const matches = [];
  for (const re of PROMPT_INJECTION_PATTERNS) {
    if (re.test(text)) matches.push(re.source);
  }
  return { flagged: matches.length > 0, matches };
}

function createModelRegistry({ models = [], failureThreshold = 3, cooldownMs = 60_000, now = () => Date.now() } = {}) {
  const entries = new Map();
  for (const m of models) {
    if (!m || typeof m.id !== 'string' || !m.id.trim()) continue;
    entries.set(m.id.trim(), {
      id: m.id.trim(),
      provider: m.provider || 'nvidia',
      capabilities: Array.isArray(m.capabilities) ? m.capabilities : ['fast'],
      maxTokens: Number.isFinite(m.maxTokens) ? m.maxTokens : 4096,
      failures: 0,
      openedAt: null
    });
  }

  function isAvailable(entry) {
    if (entry.openedAt === null) return true;
    return (now() - entry.openedAt) >= cooldownMs;
  }

  function select(capability = 'fast') {
    const candidates = [];
    for (const entry of entries.values()) {
      if (entry.capabilities.includes(capability) && isAvailable(entry)) {
        candidates.push({
          id: entry.id,
          provider: entry.provider,
          capabilities: entry.capabilities,
          maxTokens: entry.maxTokens,
          halfOpen: entry.openedAt !== null
        });
      }
    }
    return candidates;
  }

  function recordSuccess(modelId) {
    const entry = entries.get(modelId);
    if (!entry) return;
    entry.failures = 0;
    entry.openedAt = null;
  }

  function recordFailure(modelId) {
    const entry = entries.get(modelId);
    if (!entry) return;
    entry.failures += 1;
    if (entry.failures >= failureThreshold) {
      entry.openedAt = now();
    }
  }

  function status() {
    return Array.from(entries.values()).map(e => ({
      id: e.id,
      provider: e.provider,
      capabilities: e.capabilities,
      failures: e.failures,
      circuit: e.openedAt === null ? 'closed' : (isAvailable(e) ? 'half-open' : 'open')
    }));
  }

  return { select, recordSuccess, recordFailure, status };
}

module.exports = {
  detectPromptInjection,
  createModelRegistry
};
