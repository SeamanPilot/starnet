/* Real BTC-USD prices from Coinbase's public market data. No account, no key, read only. */
'use strict';

const BASE = 'https://api.exchange.coinbase.com/products/BTC-USD';
const HOUR = 3600000;
const PAGE = 300;                                   // the most candles Coinbase returns for one request
const GRANULARITIES = [60, 300, 900, 3600, 21600, 86400];   // seconds

function number(v, what) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) throw new Error('bad ' + what + ' from the price feed');
  return n;
}

function makeFeed({ fetch, now, base = BASE }) {
  async function get(path) {
    const res = await fetch(base + path, { headers: { 'User-Agent': 'auto-trader-plugin' }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error('price feed answered HTTP ' + res.status);
    return res.json();
  }

  async function candles(seconds, startMs, endMs) {
    const q = '/candles?granularity=' + seconds + '&start=' + new Date(startMs).toISOString() + '&end=' + new Date(endMs).toISOString();
    const rows = await get(q);
    if (!Array.isArray(rows)) throw new Error('bad candles from the price feed');
    return rows
      .map(([t, l, h, o, c]) => ({ t: number(t, 'time') * 1000, o: number(o, 'open'), h: number(h, 'high'), l: number(l, 'low'), c: number(c, 'close') }))
      .sort((a, b) => a.t - b.t);
  }

  return {
    async price() {
      const t = await get('/ticker');
      const at = Date.parse(t.time);
      if (!Number.isFinite(at)) throw new Error('bad time from the price feed');
      return { price: number(t.price, 'price'), at };
    },

    // Finished hourly candles only: the one still forming would let a decision use a price that can still change.
    async closedHours() {
      const end = now();
      const rows = await candles(3600, end - (PAGE - 1) * HOUR, end);
      return rows.filter((c) => c.t + HOUR <= end);
    },

    // What happened while nobody was watching, in the finest candles that cover the gap in one request.
    async since(startMs) {
      const end = now();
      const seconds = GRANULARITIES.find((s) => (end - startMs) / (s * 1000) < PAGE - 2);
      if (!seconds) throw new Error('away too long to replay the missed prices');
      return candles(seconds, startMs, end);
    }
  };
}

module.exports = { makeFeed, HOUR };
