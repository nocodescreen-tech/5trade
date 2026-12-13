'use strict';

const SYMBOLS = new Set(['R_10', 'R_25', 'R_50', 'R_75', 'R_100']);

function parseDemoTicket(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      Object.keys(raw).length !== 4 || !['symbol', 'side', 'minutes', 'stake'].every(k => Object.hasOwn(raw, k))) return null;
  const { symbol, side, minutes, stake } = raw;
  if (!SYMBOLS.has(symbol) || !['CALL', 'PUT'].includes(side) || ![5, 15, 30].includes(minutes) ||
      typeof stake !== 'string' || !/^\d{1,3}(?:\.\d{1,2})?$/.test(stake)) return null;
  const amount = Number(stake);
  return amount >= 0.01 && amount <= 100 ? { symbol, side, minutes, amount } : null;
}

module.exports = { parseDemoTicket };
