/* The fake-money account and every hard limit. Pure: no clock, no network, no disk. Each function takes the state and
   returns a new one, so a failed step can never leave half a trade behind.

   There is deliberately no code here, or anywhere in this plugin, that can reach a real broker. */
'use strict';
const L = require('./limits.js');

const MAX_TRADES_KEPT = 500;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const buyFill = (price) => price * (1 + L.SLIPPAGE);
const sellFill = (price) => price * (1 - L.SLIPPAGE);

function open(cash, now) {
  return {
    v: 1, startCash: cash, cash, position: null, trades: [],
    startedAt: null, startPrice: null,
    running: false, haltedDay: null,
    day: dayOf(now), dayStartEquity: cash, lastEquity: cash, lastTickAt: now, lastPrice: null
  };
}

// What the account would hold if everything were sold right now, costs paid.
function equity(s, price) {
  return s.position ? s.cash + s.position.qty * sellFill(price) * (1 - L.FEE) : s.cash;
}

/* A new UTC day starts from the last equity actually seen, so a loss that lands while the app was closed over midnight
   counts against the new day instead of disappearing. */
function rollDay(s, now) {
  const day = dayOf(now);
  return day === s.day ? s : { ...s, day, dayStartEquity: s.lastEquity, haltedDay: null };
}

function mark(s, price, now) {
  return { ...s, lastPrice: price, lastEquity: equity(s, price), lastTickAt: now };
}

const dayFloor = (s) => s.dayStartEquity * (1 - L.MAX_DAILY_LOSS);
const dailyLossHit = (s) => s.lastEquity <= dayFloor(s);

function close(s, price, now, why) {
  const p = s.position;
  const exit = sellFill(price);
  const proceeds = p.qty * exit * (1 - L.FEE);
  const trade = { openedAt: p.openedAt, closedAt: now, qty: p.qty, entry: p.entry, stop: p.stop, exit, pnl: proceeds - p.cost, why };
  const cash = s.cash + proceeds;
  return { ...s, cash, position: null, lastEquity: cash, trades: s.trades.concat(trade).slice(-MAX_TRADES_KEPT) };
}

/* Returns { state } or { refused: 'why' }. Size comes from the risk limit alone: the quantity whose loss at the stop,
   after fees and slippage on both sides, is RISK_PER_TRADE of the account, and never more than the cash on hand. */
function tryBuy(s, { price, atr, now }) {
  if (!s.running) return { refused: 'trader is stopped' };
  if (s.haltedDay === s.day) return { refused: 'daily loss limit hit' };
  if ((s.position ? 1 : 0) >= L.MAX_OPEN_POSITIONS) return { refused: 'a position is already open' };
  if (![price, atr].every((n) => Number.isFinite(n) && n > 0)) return { refused: 'bad price or volatility' };
  const stop = price - L.STOP_ATR * atr;
  if (stop <= 0) return { refused: 'stop would be below zero' };

  const entry = buyFill(price);
  const costPerUnit = entry * (1 + L.FEE);
  const lossPerUnit = costPerUnit - sellFill(stop) * (1 - L.FEE);
  const qty = Math.min((s.cash * L.RISK_PER_TRADE) / lossPerUnit, s.cash / costPerUnit);
  if (!(qty > 0)) return { refused: 'no cash' };
  if (s.cash - qty * lossPerUnit < dayFloor(s)) return { refused: 'a loss here would pass the daily limit' };

  const cost = qty * costPerUnit;
  const state = { ...s, cash: Math.max(0, s.cash - cost), position: { qty, entry, stop, cost, openedAt: now } };
  return { state: mark(state, price, now) };
}

module.exports = { open, equity, rollDay, mark, close, tryBuy, dailyLossHit, dayOf };
