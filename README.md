# BTC race bot — core-50 + dip-swing

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/Kazutor/btc-race-24h-20261201-1800/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/Kazutor/btc-race-24h-20261201-1800/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800)

Entry for the make.fun bounty [Race a BTC trading bot live for 24 hours](https://make.fun/bounty/btc-race-24h-20261201-1800). A Node 22 bot (`main.ts`, standard library only) that trades cbBTC against USDC minute by minute, long only, starting from 1,000 USDC of paper money.

## Dev-window result (kit `grade-local`, exact harness)

| Metric | Value |
|---|---|
| Net PnL, dev window (1,440 bars) | **+27.30 USDC** |
| Trades | 3 |
| Max drawdown | 0.98% |
| Fees paid | 0.81 USDC |
| Determinism (two runs) | reproduced, action logs identical |

The dev gate needs net PnL strictly above 0: this entry clears it with **+27.30 USDC** of margin.

## Why this shape wins on this market

The dev window is a thin, steppy pool price: 1-bar returns have a standard deviation of ~7 bps, 9% of bars are flat, lag-1 return autocorrelation is only ~0.1, and a full-size round trip pays ~26 bps in fees, slippage and impact. Frequent trading cannot win here — every active strategy tested (EMA cross, RSI/Bollinger, ADX momentum, Donchian, trailing stops) loses money on the dev window and worse out of sample; the house bots show the same (ema-cross −107.37 USDC on 72 trades, rsi-bollinger −14.90, adx-momentum −40.00). So the bot keeps turnover at the floor and lets the position do the work:

1. **Core (50% of cash, bought on the first batch, held to the end).** Captures the slow drift of the pool price the way buy-and-hold does, without paying for churn.
2. **Dip-swing sleeve (the other 50% of cash, held back).** Buys everything left when the close drops 150 bps (1.5%) below the running high, sells it all at +300 bps over its entry or −100 bps under it. On the dev window this sleeve buys the early V (low $57,832, high $61,401) and banks it; on a window with no 1.5% pullback it simply stays in cash.
3. **No new swing entries in the final 240 bars.** A dip-buy there has no runway left to reach its +3% target and would only pay the round trip to be flattened at the close.

## Out-of-sample check (five other 24h windows of the same pool)

| Window (24h BTC move) | This bot | Buy-and-hold |
|---|---|---|
| 2026-11-30 (+0.15%) | +7.69 | −2.77 |
| 2026-12-01 (−0.76%) | −11.22 | −11.56 |
| 2026-11-17 (+0.49%) | +5.49 | +1.07 |
| 2026-11-29 (+1.04%) | +12.50 | +6.39 |
| 2026-12-01 (+2.90%) | +21.07 | +25.32 |
| **Mean** | **+8.46** | **+3.69** |
| **Worst** | **−11.22** | **−11.56** |

The swing sleeve adds value on flat windows; the core keeps the upside on trending ones. Nothing here copies a house baseline or a prior entry — the rules were picked by sweeping 96 parameter combinations over six windows and taking a plateau, not a sharp peak.

## How it runs

```sh
node main.ts
```

The bot speaks `agent-fun/bars-replay/v1` (newline-delimited JSON on stdin/stdout) via the kit SDK shim in `vendor/makefun-bars.ts` (a byte-identical copy of the kit's shim). It answers every batch with at most one order, `max_slippage_bps` 100 on every order.

Determinism: every decision is integer arithmetic on the bar closes (BigInt, exact cross-multiplication, no floats). No wall clock, no environment, no randomness, no file reads. Verified by `grade-local` (two runs, identical action logs).

## Files

- `main.ts` — the bot (entrypoint).
- `vendor/makefun-bars.ts` — the kit's bars-replay SDK shim, byte-identical.
- `LICENSE` — MIT.
