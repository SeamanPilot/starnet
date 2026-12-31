/* node test/auto-trader.test.js — the Auto Trader plugin (extras/auto-trader): its limits hold whatever the model says. */
'use strict';
const T = require('./_assert.js');
const DIR = '../extras/auto-trader/lib/';
const A = require(DIR + 'account.js');
const L = require(DIR + 'limits.js');
const { rsi, atr, describe } = require(DIR + 'signals.js');
const { makeFeed, HOUR } = require(DIR + 'feed.js');
const { makeBrain, parseAnswer } = require(DIR + 'brain.js');
const { makeEngine } = require(DIR + 'engine.js');

const NOON = Date.parse('2026-06-10T12:00:00Z');
const near = (a, b, tol, msg) => T.ok(Math.abs(a - b) <= tol, msg + ' — got ' + a + ', want ' + b);
const refuses = async (p, re, msg) => { let m = ''; try { await p; } catch (e) { m = e.message; } T.ok(re.test(m), msg + ' — got "' + m + '"'); };

// A whole trader on fakes: set w.price, w.answer, w.t and step it.
function world(over) {
  const w = {
    t: NOON + 60000, price: 100000, age: 0, answer: { action: 'buy', reason: 'up' }, missed: [], disk: {}, failSave: false, asked: 0, feedDown: false,
    hours() {
      const end = Math.floor(w.t / HOUR) * HOUR;
      return Array.from({ length: 200 }, (_, i) => ({ t: end - (200 - i) * HOUR, o: 100000, h: 100500, l: 99500, c: 100000 }));
    }
  };
  Object.assign(w, over);
  w.boot = () => {
    w.e = makeEngine({
      now: () => w.t, log: () => {},
      store: {
        get: async (k) => (k in w.disk ? JSON.parse(w.disk[k]) : null),
        set: async (k, v) => { if (w.failSave) throw new Error('disk full'); w.disk[k] = JSON.stringify(v); }
      },
      feed: {
        price: async () => { if (w.feedDown) throw new Error('feed down'); return { price: w.price, at: w.t - w.age }; },
        closedHours: async () => w.hours(),
        since: async () => w.missed
      },
      brain: { decide: async () => { w.asked++; if (w.onAsk) await w.onAsk(); if (w.answer instanceof Error) throw w.answer; return w.answer; } }
    });
  };
  w.boot();
  w.bought = async () => { await w.e.start(); await w.e.decide(); return w.e.status(); };
  return w;
}

(async () => {
  // ---- sizing ----
  {
    const s = { ...A.open(10000, NOON), running: true };
    const { state } = A.tryBuy(s, { price: 100000, atr: 1000, now: NOON });
    const out = A.close(state, state.position.stop, NOON, 'x');
    near(out.cash, 9900, 0.01, 'a normal stop-out costs exactly 1%, fees and slippage included');
    T.eq(state.position.stop, 98000, 'the stop sits 2 ATR below the price');

    const tight = A.tryBuy(s, { price: 100000, atr: 1, now: NOON }).state;
    T.ok(tight.cash >= 0 && tight.position.cost <= 10000 + 1e-6, 'a tiny stop distance never spends more than the cash (no leverage)');
    for (const bad of [0, -1, NaN, Infinity, undefined]) T.ok(A.tryBuy(s, { price: 100000, atr: bad, now: NOON }).refused, 'refuses volatility ' + bad);
    for (const bad of [0, -1, NaN, Infinity]) T.ok(A.tryBuy(s, { price: bad, atr: 1000, now: NOON }).refused, 'refuses price ' + bad);
    T.ok(A.tryBuy(s, { price: 100, atr: 60, now: NOON }).refused, 'refuses a stop at or below zero');
    T.ok(A.tryBuy(state, { price: 100000, atr: 1000, now: NOON }).refused, 'refuses a second position');
    T.ok(A.tryBuy({ ...s, running: false }, { price: 100000, atr: 1000, now: NOON }).refused, 'refuses while stopped');

    // losing trades in a row can never take the day past 3%
    let d = s, n = 0;
    for (; n < 10; n++) { const r = A.tryBuy(d, { price: 100000, atr: 1000, now: NOON }); if (r.refused) break; d = A.close(r.state, r.state.position.stop, NOON, 'x'); }
    T.eq(n, 3, 'three full losses, then no more trades that day');
    T.ok(d.cash >= 9700, 'the day ends no worse than -3%');
  }

  // ---- the whole trader ----
  {
    const w = world();
    await w.e.decide(); await w.e.watch();
    T.eq([w.asked, (await w.e.status()).running], [0, false], 'does nothing until started');
    let s = await w.bought();
    T.ok(s.position && s.lastDecision.result === 'bought', 'buys when the model says buy');
    await w.e.decide();
    T.eq(w.asked, 1, 'asks the model once per closed candle');
    w.t += HOUR; await w.e.watch(); w.t += 30000; await w.e.decide();
    T.ok(/already open/.test((await w.e.status()).lastDecision.result), 'a second buy is refused');
    w.answer = { action: 'sell', reason: 'down' }; w.t += HOUR; await w.e.decide();
    s = await w.e.status();
    T.eq([s.position, s.tradeCount, s.trades[0].why], [null, 1, 'model said sell'], 'sells when the model says sell');
  }
  {
    const w = world(); await w.bought();
    w.t += 30000; w.price = 90000; await w.e.watch();
    const s = await w.e.status();
    T.eq([s.position, s.trades[0].why], [null, 'stop-loss'], 'the stop closes the trade');
    T.ok(s.trades[0].exit < 90000, 'a price that jumps the stop fills at the worse price, not at the stop');
    T.ok(s.haltedToday, 'a gap past 3% ends the day');
    w.t += HOUR; w.price = 100000; await w.e.decide();
    T.eq(w.asked, 1, 'no model call for the rest of a halted day');
    w.t += 12 * HOUR; await w.e.watch(); await w.e.decide();
    T.ok((await w.e.status()).position, 'trades again the next UTC day');
  }
  {
    // the daily limit sells even above the stop
    const w = world(); await w.bought();
    const st = JSON.parse(w.disk.state); st.dayStartEquity = 10300; w.disk.state = JSON.stringify(st); w.boot();
    w.t += 30000; await w.e.watch();
    T.eq((await w.e.status()).trades[0].why, 'daily loss limit', 'hitting the daily limit sells the open position');
  }
  {
    // closed over midnight with the stop crossed meanwhile
    const w = world(); await w.bought();
    const stop = (await w.e.status()).position.stop, start = w.t;
    w.missed = [{ t: start - 60000, o: 90000, h: 90000, l: 90000, c: 90000 }, { t: start + HOUR, o: 99000, h: 99000, l: stop - 500, c: 99000 }];
    w.t += 14 * HOUR; w.boot(); await w.e.watch();
    const s = await w.e.status();
    T.eq([s.trades[0].why, s.trades[0].closedAt], ['stop-loss (while away)', start + HOUR], 'a stop crossed while closed is filled from history, ignoring candles before the entry');
    T.ok(s.todayPct < -0.5, 'and its loss counts against the new day');
  }
  {
    // slow model: the stop is watched meanwhile, and the answer is checked against the new situation
    const w = world({ answer: { action: 'hold', reason: '' } }); await w.e.start();
    w.answer = { action: 'buy', reason: 'late' };
    w.onAsk = async () => { await w.e.watch(); await w.e.halt(); };
    await w.e.decide();
    const s = await w.e.status();
    T.eq([s.running, s.position], [false, null], 'pressing STOP while the model thinks wins over its buy');
  }
  {
    const w = world({ answer: new Error('Ollama: model not found') });
    const s = await w.bought();
    T.eq([s.position, s.error.what], [null, 'decide'], 'a model failure trades nothing and is shown');
    await w.e.decide(); T.eq(w.asked, 1, 'and waits before trying again');
    w.answer = { action: 'buy', reason: '' }; w.t += 6 * 60000; await w.e.decide();
    T.ok((await w.e.status()).position && !(await w.e.status()).error, 'then recovers');
  }
  {
    const w = world(); await w.e.start(); w.age = L.MAX_PRICE_AGE_MS + 1; await w.e.decide();
    T.eq((await w.e.status()).position, null, 'an old price is never traded on');
  }
  {
    const w = world(); await w.bought(); w.failSave = true; w.price = 90000; w.t += 30000; await w.e.watch();
    T.ok((await w.e.status()).position, 'a failed save changes nothing in memory');
    w.failSave = false; await w.e.watch();
    T.eq((await w.e.status()).trades.length, 1, 'and the stop fires on the next look, once');
  }
  {
    const w = world(); await w.bought(); w.feedDown = true; w.t += 30000;
    await refuses(w.e.halt(), /feed down/, 'STOP with no price says so');
    T.eq((await w.e.status()).running, false, 'but trading is off already');
    w.feedDown = false; await w.e.watch();
    T.eq((await w.e.status()).position, null, 'and the sale finishes when prices return');
  }
  {
    const w = world(); await w.bought();
    await refuses(w.e.reset(5000), /stop the trader/, 'no reset while trading');
    await w.e.halt();
    for (const bad of [NaN, 0, -5, Infinity, '5000']) await refuses(w.e.reset(bad), /between/, 'no reset to ' + bad);
    await w.e.reset(5000); T.eq((await w.e.status()).equity, 5000, 'reset works when stopped');
    await refuses(w.e.setModel('a b"'), /valid/, 'rejects a bad model name');
    const saved = (await w.e.status()).equity; w.boot();
    T.eq((await w.e.status()).equity, saved, 'the account survives a restart');
  }

  // ---- edges: indicators, feed, model ----
  {
    const up = Array.from({ length: 130 }, (_, i) => ({ t: i * HOUR, o: 100 + i, h: 101 + i, l: 99 + i, c: 100 + i }));
    T.eq([rsi(up.map((c) => c.c), 14), atr(up, 14)], [100, 2], 'RSI and ATR on a straight climb');
    T.eq(rsi(Array(30).fill(5), 14), 50, 'RSI of a flat line is 50');
    T.throws(() => describe(up.slice(0, 50)), 'too little history is an error');
  }
  {
    const rows = [[NOON / 1000, 9, 12, 10, 11, 1], [NOON / 1000 - 3600, 8, 11, 9, 10, 1]];
    let body = rows, url = '';
    const feed = makeFeed({ now: () => NOON + 60000, fetch: async (u) => { url = u; return { ok: true, json: async () => body }; } });
    T.eq(await feed.closedHours(), [{ t: NOON - HOUR, o: 9, h: 11, l: 8, c: 10 }], 'maps Coinbase rows and drops the unfinished candle');
    await feed.since(NOON - HOUR); T.ok(/granularity=60&/.test(url), 'a short gap is replayed in minute candles');
    await feed.since(NOON - 48 * HOUR); T.ok(/granularity=900&/.test(url), 'a longer gap uses the finest candles that fit one request');
    body = { price: 'oops', time: new Date(NOON).toISOString() };
    await refuses(feed.price(), /bad price/, 'a broken price is an error');
    body = { price: '101.5', time: new Date(NOON).toISOString() };
    T.eq(await feed.price(), { price: 101.5, at: NOON }, 'reads the ticker');
  }
  {
    T.throws(() => parseAnswer('{"action":"short","reason":""}'), 'an unknown action is refused');
    T.throws(() => parseAnswer('buy now!'), 'prose is refused');
    let sent;
    await makeBrain({ fetch: async (u, o) => { sent = JSON.parse(o.body); return { ok: true, json: async () => ({ message: { content: '{"action":"hold","reason":""}' } }) }; } })
      .decide({ model: 'm', market: { price: 1 }, position: null });
    T.eq(sent.options.num_ctx, 4096, 'the context stays small enough for an 8 GB card');
    const brain = makeBrain({ fetch: async () => ({ ok: false, status: 404, json: async () => ({ error: 'model "x" not found' }) }) });
    await refuses(brain.decide({ model: 'x', market: {}, position: null }), /not found/, 'Ollama errors are passed on');
  }
  T.report('auto-trader.test');
})().catch((e) => { console.log('FAIL: auto-trader.test threw -- ' + (e && e.stack || e)); process.exit(1); });
