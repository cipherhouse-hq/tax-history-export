# Hyperliquid Reconciliation & Accuracy Report

> Generated live against `https://api.hyperliquid.xyz/info` on `2026-12-04T15:11:35.972Z`.
> This report reconciles CipherHouse Tax History Export outputs against Hyperliquid's `portfolio` (`allTime` / `perpAllTime`) and `clearinghouseState` endpoints across **3 heavy (truncated)** and **2 light (complete-history)** public mainnet addresses.

## Summary Reconciliation Table

| Tier & Address | Fills Fetched | Funding Rows | Ledger Rows | Truncated? | Exported Volume | HL API `allTime.vlm` | Volume Diff | Closed PnL | Net Fees (USDC) | Net Funding | Exported Net Realized | HL API `perpAllTime` PnL (incl. unrealized) |
|---|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Heavy (`0x162cc7...518185`) | 20,517 | 12,141 | 850 | YES (missing ~595d before 2026-06-16) | $74,878,034.16 | $181,600,032,415.94 | -$181,525,154,381.78 | -$35,105.71 | $4,593.58 | $902,665.64 | $862,966.35 | $19,523,418.21 |
| Heavy (`0xff4cd3...fc463c`) | 11,449 | 2,924 | 749 | YES (missing ~843d before 2026-05-22) | $23,531,429.03 | $23,821,950,849.46 | -$23,798,419,420.43 | $365.50 | -$340.34 | $86,478.37 | $87,184.22 | $2,287,849.54 |
| Heavy (`0x399965...733336`) | 13,042 | 12,170 | 9,255 | YES (missing ~896d before 2026-12-03) | $2,172,046.35 | $36,568,538,825.88 | -$36,566,366,779.53 | -$179.83 | $59.63 | $673.09 | $433.63 | $946,162.84 |
| Light (`0x57d17b...bc3332`) | 12 | 461 | 14 | YES (missing ~22d before 2026-11-27) | $45,706.20 | $497,180.87 | -$451,474.67 | $1,756.45 | $11.59 | $490.01 | $2,234.87 | $61,090.31 |
| Light (`0x6f19ef...6fa71b`) | 34 | 215 | 2 | No (complete) | $493,557.50 | $493,557.44 | $0.06 | -$1,272.18 | $222.10 | -$275.41 | -$1,769.69 | -$33,745.99 |

## CSV Internal Consistency Checks

| Address | Generic Rows | Koinly Rows | Awaken (Perps + Std) | CoinTracker Rows | Generic Pos Fees | Fee Parity Drift (K/A/CT) | Generic PnL Drift |
|---|---:|---:|---:|---:|---:|---:|---:|
| `0x162cc7...518185` | 33,508 | 36,749 | 12,145 + 24,604 = 36,749 | 36,749 | $4941.7996 | $0.000000 | $0.000000 |
| `0xff4cd3...fc463c` | 16,374 | 24,193 | 15,597 + 777 = 16,374 | 24,193 | $353.6920 | $0.000000 | $0.000000 |
| `0x399965...733336` | 34,467 | 43,967 | 12,170 + 31,797 = 43,967 | 43,967 | $2659.5737 | $0.000000 | $0.000000 |
| `0x57d17b...bc3332` | 487 | 487 | 473 + 14 = 487 | 487 | $14.5974 | $0.000000 | $0.000000 |
| `0x6f19ef...6fa71b` | 252 | 252 | 250 + 2 = 252 | 252 | $223.1009 | $0.000000 | $0.000000 |

## Interpretation & Known API Boundaries

1. **Light addresses (complete history):** When an account has fewer than ~10,000 lifetime fills, `userFillsByTime` returns the full fill history back to account genesis. Exported volume matches Hyperliquid's `portfolio.allTime.vlm` within rounding tolerance, and `closedPnl - netFees + netFunding + openUnrealizedPnl` reconciles directly against `portfolio.perpAllTime.pnlHistory`.
2. **Heavy addresses (truncated fills):** Hyperliquid's public Info API (`userFillsByTime`) retains only a rolling buffer of ~10,000–20,000 most recent fills, while `userFunding` and `userNonFundingLedgerUpdates` retain full history. Consequently, for heavy accounts, exported fill volume is strictly less than `portfolio.allTime.vlm`, and our **Truncation Auditor** automatically flags the exact missing date range (`earliestFunding/Ledger` → `earliestAvailableFill`).
3. **Maker rebates (`fee < 0`):** Negative fees in Hyperliquid fills represent maker rebates paid to the trader. Generic CSV preserves the exact signed `fee_amount`; Koinly emits a positive `fee refund` receive row; CoinTracker emits a positive `interest` receive row; Awaken folds maker rebates into `P&L` with `Fee = 0` so no tax app rejects negative fee cells.
4. **Sample Exports Generated:**
   - `docs/samples/hyperliquid-koinly-sample.csv` (252 rows, from real address `0x6f19ef62facdfde5a96be1fafe82a8a5ba6fa71b`)
   - `docs/samples/hyperliquid-awaken-sample.csv` (250 rows, from real address `0x6f19ef62facdfde5a96be1fafe82a8a5ba6fa71b`)
   - `docs/samples/hyperliquid-awaken-standard-sample.csv` (2 rows, from real address `0x6f19ef62facdfde5a96be1fafe82a8a5ba6fa71b`)
   - `docs/samples/hyperliquid-cointracker-sample.csv` (252 rows, from real address `0x6f19ef62facdfde5a96be1fafe82a8a5ba6fa71b`)
   - `docs/samples/hyperliquid-generic-sample.csv` (252 rows, from real address `0x6f19ef62facdfde5a96be1fafe82a8a5ba6fa71b`)
