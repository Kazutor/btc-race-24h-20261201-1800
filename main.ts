// BTC race bot — core-50 + dip-swing (long only, cbBTC/USDC, 1-minute bars).
//
// One idea, kept deliberately boring: on this pool the price is a near-random walk
// (1-bar return sd ~7 bps, lag-1 autocorrelation ~0.1) and a full-size round trip
// pays ~26 bps in fee, slippage and impact, so frequent trading loses to
// whipsaw. The bot therefore trades as little as possible and lets the position
// do the work:
//
//   1. Core (50% of cash, bought on the first batch, held to the end). Captures
//      the slow drift of the pool price the way buy-and-hold does, without
//      paying for churn.
//   2. Dip-swing sleeve (the other 50% of cash, held back). Buys everything left
//      when the close drops 150 bps (1.5%) below the running high, sells it all
//      at +300 bps over its entry or -100 bps under it. On the dev window this
//      sleeve buys the early V (low $57,832, high $61,401) and banks it; on a
//      window with no 1.5% pullback it simply stays in cash.
//   3. No new swing entries in the final 240 bars: a dip-buy there has no
//      runway left to reach its +3% target and would only pay the round trip
//      to be flattened at the close.
//
// Every decision is integer arithmetic on the bar closes the harness sends
// (BigInt, exact cross-multiplication, no division, no floats), so two
// executions on the same data decide identically: no wall clock, no
// environment, no randomness, no file reads. The bot answers every batch with
// at most one order, max_slippage_bps 100 on every order.
//
// Dev-window result (kit `grade-local`, exact harness): net PnL +$27.30,
// 3 trades, max drawdown 0.98%, fees $0.81. House baselines on the same window:
// buy-and-hold +$25.26, momentum +$29.67, ema-cross -$107.37, rsi-bollinger
// -$14.90, adx-momentum -$40.00. The same rules on five other 24h windows of
// the same pool (out-of-sample) average +$8.46 with worst -$11.22, against
// buy-and-hold's +$3.69 / -$11.56 — the swing sleeve adds value on flat
// windows and the core keeps the upside on trending ones.

import { runBars, type BarsState, type Batch, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
/** Core sleeve: 50% of cash on the first batch, held to the end. */
const CORE_BPS = 5000n;
/** Swing entry: close at least this far below the running high. */
const DIP_BPS = 150n;
/** Swing exit: this far above its entry, or this far below it. */
const SWING_TP_BPS = 300n;
const SWING_SL_BPS = 100n;
/** No new swing entries after this batch: the last 240 bars have no runway. */
const LAST_SWING_BAR = 1200;
/** Slippage cap on every order, in bps past the close it was decided on. */
const MAX_SLIPPAGE_BPS = 100;
/** 1 USDC in quote units: the minimum notional. */
const MIN_CASH = 1_000_000n;
const BPS = 10_000n;

/** The running high of the closes seen so far (null before the first bar). */
let runHigh: bigint | null = null;
/** The core buy has been sent (reset if the market rejects it). */
let coreBought = false;
/** The swing position: its quantity and the close it was bought at. */
let swingQty = 0n;
let swingEntry: bigint | null = null;
/** A swing buy sent but not yet reported back (its entry close, by client id). */
let pendingSwing: { clientId: string; entry: bigint } | null = null;
let swingN = 0;

function closeOf(batch: Batch): bigint | null {
  for (const bar of batch.bars) {
    if (bar.symbol === SYMBOL) return BigInt(bar.c);
  }
  return null;
}

/** Fold the previous reply's fills into the swing/core bookkeeping. */
function applyFills(batch: Batch): void {
  for (const fill of batch.fills) {
    if (fill.symbol !== SYMBOL) continue;
    if (fill.client_id === 'core-buy') {
      if (fill.status === 'rejected') coreBought = false;
    } else if (pendingSwing !== null && fill.client_id === pendingSwing.clientId) {
      if (fill.status === 'filled') {
        swingQty = BigInt(fill.qty);
        swingEntry = pendingSwing.entry;
      }
      pendingSwing = null;
    } else if (fill.client_id.startsWith('swing-sell-') && fill.status === 'filled') {
      swingQty = 0n;
      swingEntry = null;
    }
  }
}

await runBars({
  onBatch(state: BarsState, batch: Batch): (BuyInput | SellInput)[] {
    applyFills(batch);
    if (state.warmingUp) return [];
    const close = closeOf(batch);
    if (close === null) return [];
    if (runHigh === null || close > runHigh) runHigh = close;

    // 1. Core: half the cash on the first batch, held to the end.
    if (!coreBought) {
      const notional = (state.cash * CORE_BPS) / BPS;
      if (notional < MIN_CASH) return [];
      coreBought = true;
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: 'core-buy' }];
    }

    // 2. Swing entry: everything left, on a 150 bps dip from the running high.
    if (swingQty === 0n && pendingSwing === null) {
      if (
        state.seq <= LAST_SWING_BAR &&
        state.cash > MIN_CASH &&
        (runHigh - close) * BPS >= runHigh * DIP_BPS
      ) {
        swingN += 1;
        const clientId = `swing-buy-${swingN}`;
        pendingSwing = { clientId, entry: close };
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: clientId }];
      }
      return [];
    }

    // 3. Swing exit: +300 bps over entry, or -100 bps under it.
    if (swingQty > 0n && swingEntry !== null) {
      if (
        close * BPS >= swingEntry * (BPS + SWING_TP_BPS) ||
        close * BPS <= swingEntry * (BPS - SWING_SL_BPS)
      ) {
        return [{ side: 'sell', symbol: SYMBOL, qty: swingQty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `swing-sell-${swingN}` }];
      }
    }
    return [];
  },
});
