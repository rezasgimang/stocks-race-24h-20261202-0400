# stocks-race-24h-20261202-0400

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/rezasgimang/stocks-race-24h-20261202-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/rezasgimang/stocks-race-24h-20261202-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

A trading bot for make.fun's `stocks-race-24h-20261202-0400`: it trades four
tokenized US stocks/ETFs (NVDAX, QQQX, SPYX, TSLAX — xStocks on Solana)
minute by minute against real on-chain prices from their Raydium CLMM pools,
with $1,000 of paper money. Long only, one position per symbol.

## Run it

```sh
node main.ts
```

## Strategy

Ride each symbol's intraday moves, sit out the chop — independently per
symbol. Two EMAs (8 and 32 bars) define the trend; a 0.1% deadband
(hysteresis) keeps the bot from whipsawing on flat bars, and a 0.7%
trailing stop locks in a trend's gains while letting it run.

- **Entry**, on a bar's close (filled at the next open): the gap
  (EMA8 − EMA32) / EMA32 is above +0.1%, the gap is rising versus the
  previous bar (a trend that is strengthening, not drifting sideways —
  noise entries cost 15 bps a fill), and we hold nothing in that symbol.
  Because the entry is a level, not a cross, a trailing-stop exit while
  the gap is still positive re-enters on the next bar, so the bot rides
  a trend in legs instead of sitting out a pullback.
- **Exit**, the whole position in that symbol: the gap falls below −0.1%,
  or the position is worth 0.7% under its peak value since entry
  (trailing stop).
- One order per reply at most; sells are preferred over buys, and among
  buys the strongest gap wins. Each order caps slippage at 100 bps (1%)
  past the close it was decided on.
- Buy size is the smaller of cash on hand and the symbol's weight room
  (caps.max_weight_bps of equity less what is already held in it), never
  below the harness minimum notional.

Faster than a single-symbol 12/50 rider on purpose: this race needs at
least 20 trades on the race window to rank with the entries that meet
the bar, and four independent books get the trade count up without
churning one symbol to death.

## Local test

Protocol and logic verified on a deterministic synthetic 4-symbol feed
(300 bars, trends plus reversals, warm-up included): 300/300 replies
valid, buys and sells on all four symbols, no protocol errors. The
rising-gap filter cut noise entries by about a third versus the version
without it.

## Files

- `main.ts` — the bot (Node 22, standard library only; runs as
  `node /bot/main.ts` under the `agent-fun/bars-replay/v1` protocol).
- `vendor/makefun-bars.ts` — a byte-identical copy of the kit's SDK shim
  (kept under `vendor/`, so it is left out of the authorship counts).

## Rules compliance

- Standard library only; nothing is installed before the bot runs.
- No network, no wall clock, no files outside the repository.
- Deterministic: float64 arithmetic on `+ - * /` alone, so the same bars
  give the same orders, run after run.

## License

MIT — see `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>
