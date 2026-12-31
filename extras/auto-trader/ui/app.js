'use strict';
const $ = (id) => document.getElementById(id);
const usd = (n) => (n == null ? '—' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const pct = (n) => (n == null ? '—' : (n >= 0 ? '+' : '') + n.toFixed(2) + '%');
const when = (ms) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function signed(el, n, text) {
  el.textContent = text;
  el.className = n == null || n === 0 ? '' : n > 0 ? 'up' : 'down';
}

function row(t) {
  const tr = document.createElement('tr');
  const cell = (text, cls) => { const td = document.createElement('td'); td.textContent = text; if (cls) td.className = cls; tr.append(td); };
  cell(when(t.closedAt));
  cell(usd(t.entry), 'num');
  cell(usd(t.exit), 'num');
  cell((t.pnl >= 0 ? '+' : '-') + usd(Math.abs(t.pnl)), 'num ' + (t.pnl >= 0 ? 'up' : 'down'));
  cell(t.why);
  return tr;
}

function paint(s) {
  const badge = $('state');
  badge.textContent = !s.running ? 'STOPPED' : s.haltedToday ? 'DAILY LIMIT HIT, WAITING FOR TOMORROW' : 'TRADING';
  badge.className = 'sn-badge ' + (!s.running ? '' : s.haltedToday ? 'bad' : 'ok');
  $('start').hidden = s.running;
  $('halt').hidden = !s.running && !s.position;
  $('error').hidden = !s.error;
  if (s.error) $('error').textContent = when(s.error.at) + ' · ' + s.error.what + ' failed: ' + s.error.text;

  $('equity').textContent = usd(s.equity);
  signed($('ret'), s.returnPct, pct(s.returnPct));
  signed($('hold'), s.buyAndHoldPct, pct(s.buyAndHoldPct));
  signed($('today'), s.todayPct, pct(s.todayPct));
  $('days').textContent = s.days.toFixed(1) + ' / 28';
  $('price').textContent = usd(s.price);

  $('position').textContent = s.position
    ? s.position.qty.toFixed(6) + ' BTC · in at ' + usd(s.position.entry) + ' · stop ' + usd(s.position.stop) + ' · since ' + when(s.position.openedAt)
    : 'None';
  const d = s.lastDecision;
  $('decision').textContent = d ? when(d.at) + ' · ' + d.action.toUpperCase() + ' (' + d.result + ') · ' + d.reason : 'None yet. The model is asked once an hour.';
  $('trades').replaceChildren(...s.trades.map(row));
  $('limits').textContent = 'Fixed in code: ' + s.limits.riskPerTradePct + '% risk per trade, ' + s.limits.maxDailyLossPct + '% max loss per day, '
    + s.limits.maxOpenPositions + ' position, long only. Stops trigger only while StarNet is open; missed ones are filled in later from price history.';
  if (document.activeElement !== $('model')) $('model').value = s.model;
}

async function refresh() {
  try { paint(await starnet.backend.call('status')); }
  catch (e) { $('error').hidden = false; $('error').textContent = e.message; }
}

async function act(name, args, done) {
  try { await starnet.backend.call(name, args); starnet.ui.toast(done, 'ok'); }
  catch (e) { starnet.ui.toast(e.message, 'bad'); }
  await refresh();
}

$('start').onclick = () => act('start', null, 'Trading started');
$('halt').onclick = () => act('halt', null, 'Stopped');
$('model-form').onsubmit = (e) => { e.preventDefault(); $('model').blur(); act('model', { model: $('model').value.trim() }, 'Model saved'); };
$('reset-form').onsubmit = (e) => { e.preventDefault(); $('confirm-reset').hidden = false; };
$('reset-no').onclick = () => { $('confirm-reset').hidden = true; };
$('reset-yes').onclick = () => { $('confirm-reset').hidden = true; act('reset', { cash: Number($('cash').value) }, 'Account reset'); };

starnet.ready.then(() => { refresh(); setInterval(refresh, 10000); });
