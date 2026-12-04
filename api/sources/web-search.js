'use strict';
/**
 * 5TRADE PRO V2.0 — Recherche web multi-sources sans dépendance externe (zero cheerio).
 * Cascade :
 *   1. Tavily API (si TAVILY_API_KEY configuré)
 *   2. Serper API (si SERPER_API_KEY configuré)
 *   3. DuckDuckGo HTML / Lite (ignoré si challenge anti-bot HTTP 202 / CAPTCHA)
 *   4. Wikipedia MediaWiki Search API (toujours JSON propre en fallback de concepts/stratégies)
 */

function stripHtml(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseDuckDuckGoHtml(html, limit = 8) {
  const results = [];
  if (!html || /anomaly|captcha|bot-check|challenge/i.test(html)) return results;
  const linkRe = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = linkRe.exec(html)) !== null && results.length < limit) {
    let href = m[1] || '';
    const uddg = href.match(/uddg=([^&]+)/);
    if (uddg) {
      try { href = decodeURIComponent(uddg[1]); } catch (_) {}
    }
    const title = stripHtml(m[2]);
    if (href.startsWith('http') && title) {
      results.push({ title, url: href, snippet: '', provider: 'duckduckgo' });
    }
  }
  return results;
}

async function searchTavily(query, limit, fetchFn) {
  const apiKey = String(process.env.TAVILY_API_KEY || '').trim();
  if (!apiKey) return [];
  const res = await fetchFn('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: apiKey, query, max_results: limit, search_depth: 'basic' }),
    signal: AbortSignal.timeout(12000)
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({}));
  return (data.results || [])
    .filter(r => r?.url && r?.title)
    .slice(0, limit)
    .map(r => ({ title: String(r.title).trim(), url: String(r.url).trim(), snippet: String(r.content || '').slice(0, 300), provider: 'tavily' }));
}

async function searchSerper(query, limit, fetchFn) {
  const apiKey = String(process.env.SERPER_API_KEY || '').trim();
  if (!apiKey) return [];
  const res = await fetchFn('https://google.serper.dev/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-KEY': apiKey },
    body: JSON.stringify({ q: query, num: limit }),
    signal: AbortSignal.timeout(12000)
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({}));
  return (data.organic || [])
    .filter(r => r?.link && r?.title)
    .slice(0, limit)
    .map(r => ({ title: String(r.title).trim(), url: String(r.link).trim(), snippet: String(r.snippet || '').slice(0, 300), provider: 'serper' }));
}

async function searchDuckDuckGo(query, limit, fetchFn) {
  const res = await fetchFn('https://html.duckduckgo.com/html/', {
    method: 'POST',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: `q=${encodeURIComponent(query)}`,
    redirect: 'error',
    signal: AbortSignal.timeout(12000)
  });
  if (res.status !== 200) return [];
  const html = await res.text();
  return parseDuckDuckGoHtml(html, limit);
}

async function searchWikipedia(query, limit, fetchFn) {
  const cleanQ = String(query || '').replace(/site:\S+/gi, '').trim();
  if (!cleanQ) return [];
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQ)}&format=json&srlimit=${Math.min(limit, 8)}`;
  const res = await fetchFn(url, {
    headers: { 'User-Agent': '5trade-research/2.0' },
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({}));
  const hits = data?.query?.search || [];
  return hits.slice(0, limit).map(h => ({
    title: String(h.title || '').trim(),
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(h.title || '').replace(/ /g, '_'))}`,
    snippet: stripHtml(h.snippet || ''),
    provider: 'wikipedia'
  }));
}

async function webSearch(query, limit = 8, { fetchFn = globalThis.fetch } = {}) {
  const providers = [searchTavily, searchSerper, searchDuckDuckGo, searchWikipedia];
  for (const fn of providers) {
    try {
      const hits = await fn(query, limit, fetchFn);
      if (Array.isArray(hits) && hits.length > 0) return hits;
    } catch (_) {}
  }
  return [];
}

module.exports = {
  webSearch,
  stripHtml,
  parseDuckDuckGoHtml,
  searchTavily,
  searchSerper,
  searchDuckDuckGo,
  searchWikipedia
};
