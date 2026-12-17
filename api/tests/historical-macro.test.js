'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateHistoricalMacro } = require('../market-intelligence/historical-macro');

// BLS December list last modified 2026-12-07; use 00:00 UTC on Dec 9 as a
// conservative knowledge cutoff, not a claim about exact publication time.
// Archived release confirms 08:30 Eastern. Impact and ± window are policy inputs.
const ppi = {
  id: 'bls-ppi-2026-11', knownAt: '2026-12-09T00:00:00.000Z',
  scheduledAt: '2026-12-15T13:30:00.000Z', currency: 'USD', status: 'scheduled',
  title: 'US PPI', impact: 'high', source: 'https://www.bls.gov/schedule/2026/12_sched_list.htm'
};
const replay = (decisionAt, overrides = {}) => evaluateHistoricalMacro({
  decisionAt, instrument: 'frxEURUSD', provider: 'deriv', preMinutes: 30, postMinutes: 15,
  revisions: [ppi], ...overrides
});
const at = time => '2026-12-15T' + time + ':00.000Z';

test('official PPI schedule restricts exactly 10 M5 decision times in the configured inclusive window', () => {
  const start = Date.parse(at('12:55'));
  const decisions = Array.from({length: 12}, (_, i) => new Date(start + 300000 * i).toISOString());
  assert.deepEqual(decisions.filter(t => replay(t).state === 'restricted'), decisions.slice(1, 11));
  assert.equal(replay(at('13:30')).activeEvents[0].scheduled_at, ppi.scheduledAt);
  assert.equal(replay(at('13:30')).qualification, false);
});

test('future knowledge is excluded at the decision time and release values are never exposed', () => {
  const enriched = {...ppi, knownAt: at('13:30'), actual: 123, forecast: 456};
  assert.equal(replay(at('13:25'), {revisions: [enriched]}).state, 'unknown');
  const active = replay(at('13:30'), {revisions: [enriched]}).activeEvents[0];
  assert.equal(active.actual, undefined);
  assert.equal(active.forecast, undefined);
});

test('postponement and cancellation use only the latest revision already known', () => {
  const later = {...ppi, knownAt: at('13:15'), scheduledAt: at('14:30')};
  const cancelled = {...later, knownAt: at('14:10'), status: 'cancelled'};
  const revisions = [cancelled, later, ppi];
  assert.equal(replay(at('13:10'), {revisions}).state, 'restricted');
  assert.equal(replay(at('13:15'), {revisions}).state, 'unknown');
  assert.equal(replay(at('14:05'), {revisions}).state, 'restricted');
  assert.equal(replay(at('14:10'), {revisions}).state, 'unknown');
});

test('empty, unrelated and ambiguous calendars never imply a green light', () => {
  assert.equal(replay(at('13:30'), {revisions: []}).calendarComplete, false);
  assert.equal(replay(at('13:30'), {instrument: 'frxEURGBP'}).state, 'unknown');
  assert.equal(replay(at('13:30'), {instrument: 'frxXAUUSD'}).state, 'restricted');
  assert.equal(replay(at('13:30'), {provider: 'binance'}).reason, 'invalid_replay_scope');
  assert.equal(replay(at('13:30'), {revisions: [ppi, {...ppi, scheduledAt: at('14:30')}]}).reason,
    'ambiguous_schedule_evidence');
  assert.equal(replay('2026-02-31T13:30:00.000Z').reason, 'invalid_replay_scope');
});
