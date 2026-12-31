/* Indicator maths over closed hourly candles, oldest first: { t (ms), o, h, l, c }. */
'use strict';

function ema(values, period) {
  const k = 2 / (period + 1);
  return values.reduce((prev, v, i) => (i === 0 ? v : prev + k * (v - prev)), 0);
}

// Wilder smoothing, seeded with the plain mean of the first `period` values.
function wilder(values, period) {
  let avg = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (const v of values.slice(period)) avg = (avg * (period - 1) + v) / period;
  return avg;
}

function rsi(closes, period) {
  const moves = closes.slice(1).map((c, i) => c - closes[i]);
  const gain = wilder(moves.map((m) => Math.max(m, 0)), period);
  const loss = wilder(moves.map((m) => Math.max(-m, 0)), period);
  if (gain + loss === 0) return 50;
  return (100 * gain) / (gain + loss);
}

function atr(candles, period) {
  return wilder(candles.slice(1).map((c, i) => Math.max(c.h - c.l, Math.abs(c.h - candles[i].c), Math.abs(c.l - candles[i].c))), period);
}

const MIN_CANDLES = 120;

function describe(candles) {
  if (candles.length < MIN_CANDLES) throw new Error('only ' + candles.length + ' closed candles, need ' + MIN_CANDLES);
  const closes = candles.map((c) => c.c);
  const last = closes[closes.length - 1];
  const change = (hours) => (last / closes[closes.length - 1 - hours] - 1) * 100;
  return {
    price: last,
    ema21: ema(closes, 21),
    ema55: ema(closes, 55),
    rsi14: rsi(closes, 14),
    atr14: atr(candles, 14),
    change24hPct: change(24),
    change72hPct: change(72),
    last24Closes: closes.slice(-24)
  };
}

module.exports = { ema, rsi, atr, describe, MIN_CANDLES };
