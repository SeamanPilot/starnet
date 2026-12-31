/* The local model's only job: buy, sell or hold. It never sees or sets size, stop or limits, and anything other than
   a well-formed answer is an error, which the engine treats as "do nothing". */
'use strict';

const OLLAMA = 'http://127.0.0.1:11434';
const CONTEXT = 4096;   // tokens. The question is under 1,000, and a small window keeps an 8B model inside 8 GB of graphics memory
const ACTIONS = ['buy', 'sell', 'hold'];
const ANSWER = {
  type: 'object',
  properties: { action: { type: 'string', enum: ACTIONS }, reason: { type: 'string' } },
  required: ['action', 'reason']
};

const RULES = [
  'You trade BTC-USD on hourly candles. Long only, one position at a time.',
  'buy = open a long. sell = close the open long. hold = do nothing.',
  'Every buy and every sell costs about 0.3%, so trade only on a clear trend. When signals disagree, hold.',
  'A stop-loss and position size are set for you. Answer in JSON with action and a one-sentence reason.'
].join('\n');

function parseAnswer(text) {
  const a = JSON.parse(text);
  if (!a || !ACTIONS.includes(a.action)) throw new Error('the model gave no valid action');
  return { action: a.action, reason: String(a.reason || '').slice(0, 300) };
}

function makeBrain({ fetch, base = OLLAMA }) {
  return {
    async decide({ model, market, position }) {
      const round = (v) => (Array.isArray(v) ? v.map(round) : Math.round(v * 100) / 100);
      const facts = Object.fromEntries(Object.entries(market).map(([k, v]) => [k, round(v)]));
      const held = position ? { openLong: true, entry: round(position.entry), stop: round(position.stop) } : { openLong: false };
      const res = await fetch(base + '/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(300000),
        body: JSON.stringify({
          model, stream: false, think: false, format: ANSWER, options: { temperature: 0, num_ctx: CONTEXT },
          messages: [{ role: 'system', content: RULES }, { role: 'user', content: JSON.stringify({ market: facts, position: held }) }]
        })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error('Ollama: ' + (body.error || 'HTTP ' + res.status));
      return parseAnswer(body.message && body.message.content);
    }
  };
}

module.exports = { makeBrain, parseAnswer };
