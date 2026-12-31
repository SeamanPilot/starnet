# Auto Trader

A StarNet plugin that trades BTC-USD on its own with **fake money** and real prices.

- Once an hour a local Ollama model answers buy, sell or hold.
- Fixed code sets the size and the stop, and refuses anything past the limits in `lib/limits.js`.
- Nothing here can reach a broker or exchange account. There is no order code and no place for a key.

No profit is proven. The window shows the result next to buy and hold, both after costs. Run it 4 weeks before you judge it.

## Install

1. Install [Ollama](https://ollama.com), then run `ollama pull qwen3:8b` (about 10 GB of graphics memory while it works).
2. In StarNet: CONNECT › ABILITIES › EXTENSIONS › COPY PLUGINS FOLDER PATH.
3. Copy this `auto-trader` folder into that folder.
4. Approve **Auto Trader** in EXTENSIONS, open its window, press START TRADING.

StarNet must stay open. While it is closed no new trades happen; missed stops are filled in from price history when it opens.

## Limits

| Limit | Value |
|---|---|
| Risk per trade | 1% of the account at the stop, costs included |
| Daily loss | at 3% down since 00:00 UTC: sell, no trades until the next UTC day |
| Open positions | 1, long only, no leverage |
| Stop-loss | on every trade, 2 average true ranges below entry |
| Costs assumed | 0.25% fee and 0.05% slippage per side |

A price that jumps over the stop can lose more than 1%. To change a limit, edit `lib/limits.js`; StarNet then turns the plugin off until you approve it again.

## Why the model is called by the plugin

StarNet does not give plugin tools to unattended runs, so a scheduled crew agent cannot use this trader. The plugin asks the model itself. The crew gets two tools: `status` and `halt`. Only the window can start trading.
StarNet's E-STOP pauses the trader too, including its stop checks.

## Files

`lib/account.js` holds the money and limits, `lib/engine.js` the two loops, `lib/brain.js` the model call, `lib/feed.js` the Coinbase prices, `lib/signals.js` the indicators. Tests: `node test/auto-trader.test.js`.
