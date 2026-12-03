// Deadband EMA trend rider for the stocks 24h race (NVDAX, QQQX, SPYX, TSLAX).
//
// Idea: ride each symbol's intraday moves and sit out the chop, independently
// per symbol. Two EMAs (8 and 32 bars) define the trend; a 0.1% deadband
// (hysteresis) keeps the bot from whipsawing on flat bars, and a 0.7%
// trailing stop locks in a trend's gains while letting it run. Long only.
//
// Why faster than the BTC bot's 12/50 + 0.2%: this race needs at least 20
// trades on the race window to rank with the entries that meet the bar, and
// it trades four symbols, so a quicker trigger plus four independent books
// gets the trade count up without churning one symbol to death.
//
//   - Indicators: EMA(8) and EMA(32) over closes, each seeded as the mean
//     of its first span of closes, then moving 2/(span+1) toward each close.
//     They read every batch, warm-up included; while warming up no order is
//     sent (the replay would reject it).
//   - Entry, on a bar's close (filled at the next open): the gap
//     (EMA8 - EMA32) / EMA32 is above +0.1% and we hold nothing in that
//     symbol, and the gap is rising versus the previous bar (a trend that
//     is strengthening, not one drifting sideways — noise entries cost
//     15 bps a fill and are the main leak of a fast deadband bot).
//     Because the entry is a level, not a cross, a trailing-stop exit
//     while the gap is still positive re-enters on the next bar, so the
//     bot rides a trend in legs instead of sitting out a pullback.
//   - Exit, the whole position in that symbol: the gap falls below -0.1%,
//     or the position is worth 0.7% under its peak value since entry
//     (trailing stop, exact integer ratio 993/1000).
//   - A reply carries at most one order (the safest cap: some harnesses
//     allow only one order per bar). Sells are preferred over buys, and
//     among buys the strongest gap wins, so one bar never blocks a risk
//     exit behind a new entry.
//   - Buy size: the smaller of cash on hand and the symbol's weight room
//     (caps.max_weight_bps of equity less what we already hold in it), and
//     never below the harness minimum notional.
//   - Each order caps its slippage at 100 bps (1%) past the close it was
//     decided on, so a fill into a liquidity gap is refused and retried
//     rather than filled for nothing.
//   - Float64 arithmetic on + - * / alone, so the same bars give the same
//     orders, run after run. No clock, no network, no files, no randomness.

import { runBars, type Bar, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const FAST_BARS = 8;
const SLOW_BARS = 32;
/** Deadband: enter above +0.1%, exit below -0.1% of the slow EMA. */
const DEADBAND = 0.001;
/** Trailing stop: sell when the position is 0.7% under its peak value since entry.
    As an exact integer ratio: sell when value <= peak * 993/1000. */
const TRAIL_NUM = 993n;
const TRAIL_DEN = 1000n;
const MAX_SLIPPAGE_BPS = 100;

interface Ema {
  span: number;
  warm: number[];
  value: number | null;
}

function step(e: Ema, close: number): void {
  if (e.value !== null) {
    e.value += (2 / (e.span + 1)) * (close - e.value);
    return;
  }
  e.warm.push(close);
  if (e.warm.length === e.span) e.value = e.warm.reduce((a, x) => a + x, 0) / e.span;
}

interface SymState {
  fast: Ema;
  slow: Ema;
  /** Peak value of the current position since entry, in quote units. */
  peak: bigint;
  /** Last bar's EMA gap, for the rising-gap entry filter. */
  prevGap: number | null;
}

function newSymState(): SymState {
  return {
    fast: { span: FAST_BARS, warm: [], value: null },
    slow: { span: SLOW_BARS, warm: [], value: null },
    peak: 0n,
    prevGap: null,
  };
}

const perSymbol = new Map<string, SymState>();

function stateFor(symbol: string): SymState {
  let s = perSymbol.get(symbol);
  if (s === undefined) {
    s = newSymState();
    perSymbol.set(symbol, s);
  }
  return s;
}

await runBars({
  onBatch(state: BarsState, batch) {
    for (const bar of batch.bars) {
      step(stateFor(bar.symbol).fast, Number(bar.c));
      step(stateFor(bar.symbol).slow, Number(bar.c));
    }
    if (state.warmingUp) return [];

    const sells: { order: SellInput; urgency: number }[] = [];
    const buys: { order: BuyInput; gap: number }[] = [];

    for (const sym of state.hello.symbols) {
      const symbol = sym.symbol;
      const s = stateFor(symbol);
      if (s.fast.value === null || s.slow.value === null) continue;
      const gap = (s.fast.value - s.slow.value) / s.slow.value;
      const rising = s.prevGap === null || gap > s.prevGap;
      s.prevGap = gap;
      const held = state.positions.get(symbol);

      if (held === undefined) {
        // Rising-gap filter: only enter a trend that is strengthening, not
        // one drifting sideways inside the deadband — noise entries cost
        // 15 bps a fill and are the main leak of a fast deadband bot.
        if (gap > DEADBAND && rising) {
          const room = state.weightRoom(symbol);
          let notional = state.cash < room ? state.cash : room;
          if (notional <= 0n || notional < BigInt(state.hello.fees.min_notional_quote_units)) continue;
          s.peak = 0n;
          buys.push({
            order: { side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS },
            gap,
          });
        }
        continue;
      }

      const value = state.value(symbol, held.qty);
      if (value > s.peak) s.peak = value;
      const trailing = s.peak > 0n && value * TRAIL_DEN <= s.peak * TRAIL_NUM;
      if (gap < -DEADBAND || trailing) {
        sells.push({
          order: { side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS },
          urgency: trailing ? 2 : 1,
        });
      }
    }

    // One order per reply: exits first (risk control), then the strongest entry.
    if (sells.length > 0) {
      sells.sort((a, b) => b.urgency - a.urgency);
      return [sells[0]!.order];
    }
    if (buys.length > 0) {
      buys.sort((a, b) => b.gap - a.gap);
      return [buys[0]!.order];
    }
    return [];
  },
});
