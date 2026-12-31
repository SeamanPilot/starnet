/* Auto Trader: a StarNet plugin that paper-trades BTC on its own. See README.md. */
'use strict';
const { makeEngine } = require('./lib/engine.js');
const { makeFeed } = require('./lib/feed.js');
const { makeBrain } = require('./lib/brain.js');

module.exports = {
  register(api) {
    const now = Date.now;
    const engine = makeEngine({
      store: api.store, now, log: api.log,
      feed: makeFeed({ fetch, now }),
      brain: makeBrain({ fetch })
    });

    api.every(30000, engine.watch);
    api.every(60000, engine.decide);

    api.handle('status', () => engine.status());
    api.handle('start', () => engine.start());
    api.handle('halt', () => engine.halt());
    api.handle('reset', ({ cash }) => engine.reset(cash));
    api.handle('model', ({ model }) => engine.setModel(model));

    // The crew can look and can stop. Starting again is for the person, in the window.
    api.tool({
      name: 'status',
      description: 'Auto Trader (fake money): balance, open position, last decision, recent trades and limits.',
      readOnly: true,
      run: () => engine.status()
    });
    api.tool({
      name: 'halt',
      description: 'Stop Auto Trader and close its fake-money position. Only the Commander can start it again.',
      run: () => engine.halt()
    });
  }
};
