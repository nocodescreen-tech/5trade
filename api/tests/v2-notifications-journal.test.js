'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isQuietHour, shouldDeliverNotification, validateInteractiveButtons } = require('../delivery/notification-policy');
const { LEDGERS, partitionByLedger, detectOvertrading, computePlanAdherence } = require('../services/journal-analytics');

test('Notification policy enforces Kinshasa quiet hours and rejects real-order buttons', () => {
  const nightKinshasa = Date.UTC(2026, 11, 2, 22, 30, 0); // 23:30 Kinshasa
  const dayKinshasa = Date.UTC(2026, 11, 2, 12, 0, 0);    // 13:00 Kinshasa

  assert.equal(isQuietHour({ nowMs: nightKinshasa, startHour: 22, endHour: 6 }), true);
  assert.equal(isQuietHour({ nowMs: dayKinshasa, startHour: 22, endHour: 6 }), false);

  const suppressed = shouldDeliverNotification({
    channel: 'telegram',
    quietHours: { enabled: true, startHour: 22, endHour: 6, timeZone: 'Africa/Kinshasa' },
    nowMs: nightKinshasa
  });
  assert.equal(suppressed.deliver, false);

  const critical = shouldDeliverNotification({
    channel: 'telegram',
    priority: 'critical',
    quietHours: { enabled: true, startHour: 22, endHour: 6, timeZone: 'Africa/Kinshasa' },
    nowMs: nightKinshasa
  });
  assert.equal(critical.deliver, true);

  const btns = validateInteractiveButtons([
    { label: 'Voir graphique', action: 'open_chart' },
    { label: 'Acheter réel', action: 'execute_real_order' }
  ]);
  assert.equal(btns.valid.length, 1);
  assert.equal(btns.rejected.length, 1);
});

test('Journal analytics separates ledgers, detects overtrading and computes plan adherence', () => {
  const buckets = partitionByLedger([
    { id: '1', ledger: LEDGERS.MANUAL },
    { id: '2', ledger: LEDGERS.PAPER },
    { id: '3', ledger: LEDGERS.BROKER_CONFIRMED }
  ]);
  assert.equal(buckets.manual.length, 1);
  assert.equal(buckets.paper.length, 1);
  assert.equal(buckets.broker_confirmed.length, 1);

  const t0 = Date.UTC(2026, 11, 2, 9, 0, 0);
  const ot = detectOvertrading([
    { id: 'a', openedAt: new Date(t0).toISOString(), pnl: -50, followedPlan: true },
    { id: 'b', openedAt: new Date(t0 + 5 * 60_000).toISOString(), pnl: -50, followedPlan: false }
  ], { maxTradesPerDay: 5, revengeWindowMs: 15 * 60_000 });
  assert.equal(ot.overtradingDetected, true);
  assert.equal(ot.warnings[0].type, 'rapid_reentry_after_loss');

  const adherence = computePlanAdherence([{ followedPlan: true }, { followedPlan: false }]);
  assert.equal(adherence.adherencePct, 50);
});
