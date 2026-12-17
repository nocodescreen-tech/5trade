'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { createExperienceMemory, OUTCOMES } = require('../engine/experience-memory');
const { registerExperienceMemoryRoutes } = require('../routes/experience-memory');

describe('5Trade Setup Experience Memory', () => {
  it('persists setup experiences across restarts and summarizes outcomes/regimes', async () => {
    const filePath = path.join(os.tmpdir(), `5trade-exp-${Date.now()}.json`);
    try {
      const m1 = createExperienceMemory({ filePath });
      await m1.recordExperience({
        setupId: 'sw_1',
        symbol: 'frxXAUUSD',
        provider: 'deriv',
        tf: '15m',
        strategyId: 'ob-5-etoiles',
        regime: 'EXPANSION',
        volatilityAtr: 3.4,
        outcome: OUTCOMES.INVALIDATED,
        lesson: 'CHoCH sans MSS sur M5'
      });
      await m1.recordExperience({
        setupId: 'sw_2',
        symbol: 'frxXAUUSD',
        provider: 'deriv',
        tf: '15m',
        strategyId: 'ob-5-etoiles',
        regime: 'IMPULSION',
        volatilityAtr: 2.8,
        outcome: OUTCOMES.CONFIRMED,
        lesson: 'Alignement MTF complet'
      });

      const m2 = createExperienceMemory({ filePath });
      const list = await m2.listExperiences({ symbol: 'frxXAUUSD' });
      assert.equal(list.length, 2);
      assert.equal(list[0].meta.requiresOosValidation, true);

      const summary = await m2.summarizeExperiences({ strategyId: 'ob-5-etoiles' });
      assert.equal(summary.total, 2);
      assert.equal(summary.byOutcome.INVALIDATED, 1);
      assert.equal(summary.byOutcome.CONFIRMED, 1);
      assert.equal(summary.requiresOosValidation, true);
    } finally {
      try { fs.unlinkSync(filePath); } catch {}
    }
  });

  it('exposes GET and POST /api/intelligence/experiences', async () => {
    const filePath = path.join(os.tmpdir(), `5trade-exp-routes-${Date.now()}.json`);
    try {
      const memory = createExperienceMemory({ filePath });
      const routes = { get: {}, post: {} };
      const app = {
        get(p, ...h) { routes.get[p] = h[h.length - 1]; },
        post(p, ...h) { routes.post[p] = h[h.length - 1]; }
      };
      registerExperienceMemoryRoutes(app, { memory });

      let postResp = null;
      await routes.post['/api/intelligence/experiences'](
        { body: { symbol: 'frxEURUSD', provider: 'deriv', tf: '1h', outcome: 'OBSERVED', regime: 'CORRECTION', lesson: 'Test' } },
        { status() { return this; }, json(d) { postResp = d; return this; } }
      );
      assert.equal(postResp.success, true);

      let getResp = null;
      await routes.get['/api/intelligence/experiences'](
        { query: { symbol: 'frxEURUSD' } },
        { status() { return this; }, json(d) { getResp = d; return this; } }
      );
      assert.equal(getResp.success, true);
      assert.equal(getResp.experiences.length, 1);
      assert.equal(getResp.summary.total, 1);
    } finally {
      try { fs.unlinkSync(filePath); } catch {}
    }
  });

  it('deduplicates identical experiences and summarizes beyond 200 records after filtering', async () => {
    const filePath = path.join(os.tmpdir(), `5trade-exp-dedup-${Date.now()}.json`);
    try {
      const mem = createExperienceMemory({ filePath });
      const e1 = await mem.recordExperience({
        setupId: 'sw_dup',
        symbol: 'frxXAUUSD',
        provider: 'deriv',
        tf: '15m',
        outcome: 'INVALIDATED',
        lesson: 'Same lesson',
        meta: { tickAt: 999 }
      });
      const e2 = await mem.recordExperience({
        setupId: 'sw_dup',
        symbol: 'frxXAUUSD',
        provider: 'deriv',
        tf: '15m',
        outcome: 'INVALIDATED',
        lesson: 'Same lesson',
        meta: { tickAt: 999 }
      });
      assert.equal(e1.id, e2.id);

      // Add 210 EURUSD records after 1 XAUUSD record to verify summary doesn't truncate at 200
      for (let i = 0; i < 210; i++) {
        await mem.recordExperience({
          setupId: `sw_eur_${i}`,
          symbol: 'frxEURUSD',
          provider: 'deriv',
          tf: '15m',
          outcome: 'OBSERVED',
          lesson: `obs ${i}`
        });
      }
      const xauSummary = await mem.summarizeExperiences({ symbol: 'frxXAUUSD' });
      assert.equal(xauSummary.total, 1);
      const eurSummary = await mem.summarizeExperiences({ symbol: 'frxEURUSD' });
      assert.equal(eurSummary.total, 210);
    } finally {
      try { fs.unlinkSync(filePath); } catch {}
    }
  });

  it('isolates experiences by userId and separates structuralConfirmed from financialOutcome', async () => {
    const filePath = path.join(os.tmpdir(), `5trade-exp-user-${Date.now()}.json`);
    try {
      const mem = createExperienceMemory({ filePath });
      const u1 = await mem.recordExperience({
        userId: 'user_alice',
        symbol: 'frxXAUUSD',
        provider: 'deriv',
        tf: '15m',
        outcome: 'CONFIRMED',
        structuralConfirmed: true,
        financialOutcome: 'LOSS'
      });
      await mem.recordExperience({
        userId: 'user_bob',
        symbol: 'frxXAUUSD',
        provider: 'deriv',
        tf: '15m',
        outcome: 'OBSERVED',
        structuralConfirmed: false,
        financialOutcome: 'NONE'
      });
      assert.equal(u1.structuralConfirmed, true);
      assert.equal(u1.financialOutcome, 'LOSS');
      const aliceList = await mem.listExperiences({ userId: 'user_alice' });
      assert.equal(aliceList.length, 1);
      assert.equal(aliceList[0].userId, 'user_alice');
    } finally {
      try { fs.unlinkSync(filePath); } catch {}
    }
  });
});
