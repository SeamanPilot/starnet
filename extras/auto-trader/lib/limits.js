/* The hard limits. They live in code, not in settings, on purpose: StarNet turns a plugin off when any of its files
   changes and asks for approval again, so neither the model nor a crew agent can loosen one quietly. */
'use strict';

module.exports = Object.freeze({
  RISK_PER_TRADE: 0.01,      // most of the account one trade may lose at its stop, costs included
  MAX_DAILY_LOSS: 0.03,      // down this much since the UTC day began: close everything, no trades until tomorrow
  MAX_OPEN_POSITIONS: 1,     // long only, no leverage
  STOP_ATR: 2,               // stop distance below the entry, in 14-hour average true ranges
  FEE: 0.0025,               // per side
  SLIPPAGE: 0.0005,          // per side, always against us
  MAX_PRICE_AGE_MS: 120000   // an older price is not traded on
});
