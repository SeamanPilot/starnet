/* Drives the account: a fast watch loop (price, stop, daily limit) and a slow decide loop (one model call per closed
   hourly candle). They are separate because a local model can take minutes, and the stop must be watched meanwhile. */
'use strict';
const A = require('./account.js');
const L = require('./limits.js');
const { describe } = require('./signals.js');
const { HOUR } = require('./feed.js');

const DEFAULT_CASH = 10000;
const DEFAULT_MODEL = 'qwen3:8b';
const GAP_MS = 90000;          // longer than this since the last look: replay the candles we missed
const RETRY_MS = 5 * 60000;    // after a failed decision

function makeEngine({ store, feed, brain, now, log }) {
  let state = null, settings = null, note = null, lastError = null;
  let askedCandle = 0, retryAt = 0, deciding = false;

  // One change at a time. The model call happens outside the lock.
  let tail = Promise.resolve();
  function locked(fn) {
    const run = tail.then(fn);
    tail = run.catch(() => {});
    return run;
  }

  async function load() {
    if (state) return;
    const saved = await store.get('state');
    if (saved && saved.v !== 1) throw new Error('the saved account has an unknown format');
    settings = (await store.get('settings')) || { model: DEFAULT_MODEL };
    note = await store.get('note');
    state = saved || A.open(DEFAULT_CASH, now());
  }

  // Disk first: if the save fails, memory keeps the old state and the step is retried, never half applied.
  async function commit(next) {
    await store.set('state', next);
    state = next;
  }

  async function freshPrice() {
    const p = await feed.price();
    if (now() - p.at > L.MAX_PRICE_AGE_MS) throw new Error('price is too old');
    return p.price;
  }

  function stopHitWhileAway(s, candles) {
    const hit = candles.find((c) => c.t >= s.position.openedAt && c.l <= s.position.stop);
    return hit ? A.close(s, Math.min(s.position.stop, hit.o), hit.t, 'stop-loss (while away)') : s;
  }

  async function look() {
    const price = await freshPrice();
    let s = A.rollDay(state, now());
    if (s.position && now() - s.lastTickAt > GAP_MS) s = stopHitWhileAway(s, await feed.since(s.lastTickAt));
    if (s.position && price <= s.position.stop) s = A.close(s, price, now(), 'stop-loss');
    s = A.mark(s, price, now());
    if (A.dailyLossHit(s) && s.haltedDay !== s.day) {
      if (s.position) s = A.close(s, price, now(), 'daily loss limit');
      s = { ...s, haltedDay: s.day };
      log('daily loss limit hit, no trades until tomorrow (UTC)');
    }
    await commit(s);
    return price;
  }

  const guard = async (what, fn) => {
    try { const v = await fn(); if (lastError && lastError.what === what) lastError = null; return v; }
    catch (e) { lastError = { what, text: String((e && e.message) || e), at: now() }; log(what + ' failed: ' + lastError.text); return null; }
  };

  const watch = () => guard('watch', () => locked(async () => {
    await load();
    if (!state.running && !state.position) return;
    const price = await look();
    // stopped, but the price feed was down when the person pressed STOP: finish the sale now
    if (!state.running && state.position) await commit(A.close(state, price, now(), 'stopped by you'));
  }));

  async function remember(entry) {
    note = entry;
    await store.set('note', entry);
  }

  async function decideOnce() {
    await locked(load);
    if (!state.running || state.haltedDay === A.dayOf(now()) || now() < retryAt) return;
    const candles = await feed.closedHours();
    const last = candles[candles.length - 1];
    if (!last || last.t === askedCandle || now() - (last.t + HOUR) > HOUR) return;

    const market = describe(candles);
    const answer = await brain.decide({ model: settings.model, market, position: state.position });
    askedCandle = last.t;

    await locked(async () => {
      let result = 'held';
      if (state.running && answer.action !== 'hold') {
        const price = await look();   // the model may have been slow: re-check stop and limits at today's price first
        if (answer.action === 'buy') {
          const r = A.tryBuy(state, { price, atr: market.atr14, now: now() });
          if (r.state) await commit(r.state);
          result = r.state ? 'bought' : 'refused: ' + r.refused;
        } else if (state.position) {
          await commit(A.close(state, price, now(), 'model said sell'));
          result = 'sold';
        } else result = 'nothing to sell';
      }
      await remember({ at: now(), action: answer.action, reason: answer.reason, result });
    });
  }

  async function decide() {
    if (deciding) return;
    deciding = true;
    try {
      await guard('decide', async () => {
        try { await decideOnce(); } catch (e) { retryAt = now() + RETRY_MS; throw e; }
      });
    } finally { deciding = false; }
  }

  return {
    watch, decide,

    start: () => locked(async () => {
      await load();
      const price = await look();
      await commit({ ...state, running: true, startedAt: state.startedAt || now(), startPrice: state.startPrice || price });
      retryAt = 0;
    }),

    // Stops new trades at once, then sells. `running` is saved first, so a dead price feed cannot keep it trading.
    halt: () => locked(async () => {
      await load();
      await commit({ ...state, running: false });
      if (!state.position) return { closed: true };
      const price = await look();
      if (state.position) await commit(A.close(state, price, now(), 'stopped by you'));
      return { closed: true };
    }),

    reset: (cash) => locked(async () => {
      await load();
      if (state.running || state.position) throw new Error('stop the trader first');
      if (!(typeof cash === 'number' && cash >= 100 && cash <= 1e7)) throw new Error('fake balance must be between 100 and 10,000,000');
      await commit(A.open(cash, now()));
      await remember(null);
    }),

    setModel: (model) => locked(async () => {
      await load();
      if (typeof model !== 'string' || !/^[\w.:/-]{1,100}$/.test(model)) throw new Error('not a valid model name');
      const next = { ...settings, model };
      await store.set('settings', next);
      settings = next;
      retryAt = 0;
    }),

    status: async () => {
      if (!state) await locked(load);
      const s = state;
      const days = s.startedAt ? (now() - s.startedAt) / 86400000 : 0;
      const hold = s.startPrice && s.lastPrice
        ? ((s.lastPrice * (1 - L.SLIPPAGE) * (1 - L.FEE)) / (s.startPrice * (1 + L.SLIPPAGE) * (1 + L.FEE)) - 1) * 100 : null;
      return {
        money: 'fake', running: s.running, haltedToday: s.haltedDay === A.dayOf(now()),
        model: settings.model, startCash: s.startCash, equity: s.lastEquity, cash: s.cash,
        returnPct: (s.lastEquity / s.startCash - 1) * 100, buyAndHoldPct: hold,
        todayPct: (s.lastEquity / s.dayStartEquity - 1) * 100,
        price: s.lastPrice, priceAt: s.lastPrice ? s.lastTickAt : null, days,
        position: s.position, trades: s.trades.slice(-50).reverse(), tradeCount: s.trades.length,
        lastDecision: note, error: lastError,
        limits: { riskPerTradePct: L.RISK_PER_TRADE * 100, maxDailyLossPct: L.MAX_DAILY_LOSS * 100, maxOpenPositions: L.MAX_OPEN_POSITIONS }
      };
    }
  };
}

module.exports = { makeEngine, DEFAULT_CASH };
