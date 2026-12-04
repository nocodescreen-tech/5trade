'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { webSearch, stripHtml, parseDuckDuckGoHtml } = require('../sources/web-search');

test('stripHtml removes scripts/styles and decodes entities without cheerio', () => {
  const raw = '<html><head><style>.x{color:red}</style><script>alert(1)</script></head><body><h1>Scalping &amp; Price Action</h1></body></html>';
  assert.equal(stripHtml(raw), 'Scalping & Price Action');
});

test('parseDuckDuckGoHtml extracts uddg links and ignores anti-bot challenge pages', () => {
  const botPage = '<html><body>Unfortunately, bots use DuckDuckGo too. anomaly</body></html>';
  assert.deepEqual(parseDuckDuckGoHtml(botPage, 5), []);

  const okPage = '<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fgold">Gold Strategy</a>';
  const parsed = parseDuckDuckGoHtml(okPage, 5);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].url, 'https://example.com/gold');
  assert.equal(parsed[0].title, 'Gold Strategy');
});

test('webSearch falls back to Wikipedia API when DuckDuckGo returns HTTP 202', async () => {
  const fakeFetch = async (url) => {
    if (String(url).includes('duckduckgo.com')) {
      return { status: 202, ok: true, text: async () => 'anomaly' };
    }
    return {
      status: 200,
      ok: true,
      json: async () => ({
        query: {
          search: [
            { title: 'Scalping (trading)', snippet: 'Trading strategy focused on small profits' }
          ]
        }
      })
    };
  };
  const hits = await webSearch('scalping trading', 3, { fetchFn: fakeFetch });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].provider, 'wikipedia');
  assert.match(hits[0].url, /en\.wikipedia\.org\/wiki\/Scalping/);
});
