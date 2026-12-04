# CipherHouse Crypto Tax History Export (v1)

> **Data export and reconciliation tool — NOT tax, legal, or accounting advice.**

Hyperliquid tax history CSV exporter, truncation auditor, and browser-only 2026 Form 1099-DA vs. tax-app CSV diff checker. Built with zero runtime dependencies on Cloudflare Pages Functions + KV.

## What v1 Includes

1. **Hyperliquid Full-History Fetcher & Truncation Auditor (`src/hyperliquid.mjs`)**
   - Paginates `userFillsByTime` (2,000/page with `tid` deduplication and HTTP 429 exponential backoff), full-history `userFunding` (500/page), and full-history `userNonFundingLedgerUpdates`.
   - Resolves Hyperliquid spot asset indices (e.g. `@107` → `HYPE`) via `spotMeta`.
   - **Truncation Auditor:** Compares the earliest available fill against the earliest funding/ledger timestamp. When Hyperliquid's public API rolling ~10k–20k fill cap has pruned older fills, displays plainly: *"Fills before `<date>` are not available from Hyperliquid's public API"* with the estimated missing date range. Never claims to recover pruned fills.
2. **Import-Ready CSV Formatters (`src/exporters.mjs`)**
   - **Koinly Universal CSV** — [Koinly Custom CSV Spec](https://support.koinly.io/en/articles/9489976-how-to-create-a-custom-csv-file-with-your-data) (`YYYY-MM-DD HH:mm:ss` UTC; 12 headers; `realized gain`, `cost`, `income`, `fee refund`). Populates `Net Worth Amount` / `Net Worth Currency` (`USD`) from Hyperliquid's own USD valuation (`usdcValue` / spot notional) where available.
   - **Awaken Tax (Two-File Export):**
     1. **Awaken Perpetuals CSV (`awaken`)** — [Awaken Perpetuals/Futures CSV Spec](https://help.awaken.tax/en/articles/10453931-formatting-perpetuals-futures-csvs) (`MM/DD/YYYY HH:MM:SS` UTC; 9 headers; `open_position`, `close_position`, `funding_payment`). Contains perpetual fills, funding payments, and liquidations. **Import in Awaken via `General Perpetuals` (NOT `Hyperliquid`).**
     2. **Awaken Transfers / Standard CSV (`awaken_standard`)** — [Awaken Standard CSV Spec](https://help.awaken.tax/en/articles/10422149-how-to-format-your-csv-for-awaken-tax) (`MM/DD/YYYY HH:MM:SS` UTC; 10 headers: `Date,Received Quantity,Received Currency,Sent Quantity,Sent Currency,Fee Amount,Fee Currency,Transaction Hash,Notes,Tag`). Contains spot fills and all non-liquidation ledger transfers (`deposit`, `withdraw`, `spotTransfer`, `send`, `internalTransfer`, `subAccountTransfer`, `accountClassTransfer`, `cStakingTransfer`, `vault*`, `spotGenesis`, `rewardsClaim`) with fees recorded in `Fee Amount`. **Import in Awaken via `Hyperliquid` CSV (or General Exchange/Blockchain CSV).**
   - **CoinTracker CSV** — [CoinTracker CSV Format Guide](https://support.cointracker.io/hc/en-us/articles/4413071299729-How-to-Convert-Your-Transaction-History-into-CoinTracker-Compatible-CSV-Format) (`MM/DD/YYYY HH:MM:SS` UTC; strict 8-column header). Import via `Add wallet -> CSV (CSV-Only)`.
   - **Generic Normalized CSV** — Complete CPA/spreadsheet audit format preserving original Hyperliquid tickers (e.g. `UBTC`), signed fees/rebates, closed PnL, funding, ledger updates, and `net_usdc_delta`.
   - **Hyperunit 1:1 Wrapped Token Mapping:** Hyperliquid Hyperunit spot/transfer tokens (`UBTC` → `BTC`, `UETH` → `ETH`, `USOL` → `SOL`, `UFART` → `FARTCOIN`, `UPUMP` → `PUMP`, `UXPL` → `XPL`, `UBONK` → `BONK`, `UENA` → `ENA`, `UAAVE` → `AAVE`, `ULINK` → `LINK`, `UUNI` → `UNI`, `UDOGE` → `DOGE`, `UXRP` → `XRP`, `UADA` → `ADA`, `USUI` → `SUI`, `UPEPE` → `PEPE`, `UARB` → `ARB`, `UOP` → `OP`, `UAVAX` → `AVAX`) are mapped 1:1 to their underlying tickers in Koinly, CoinTracker, and Awaken Standard CSVs so tax apps do not price them as unrelated microcap tokens. Each mapped row carries an explicit note (e.g. `[Hyperunit UBTC mapped 1:1 to BTC]`) in Koinly/Awaken and `mapped_tax_ticker=BTC` in Generic CSV.
   - **Position-Flip Fill Splitting:** Fills with `dir` equal to `Short > Long` or `Long > Short` are split into two rows: a Close leg (`size = |startPosition|`, 100% of `closedPnl`, proportional fee) and an Open leg (`size = sz - |startPosition|`, `closedPnl = 0`, remainder fee) so tax apps see accurate closed PnL and opening position size with zero fee rounding drift.
   - **Maker rebates (`fee < 0`) & ledger parity:** Maker rebates are handled cleanly across all formats without emitting invalid negative fee cells. Every Hyperliquid ledger type is mapped so no row or fee is silently lost.
3. **Free 2026 Form 1099-DA vs. Tax-App CSV Diff Checker (`src/diff-1099da.mjs`)**
   - Runs 100% locally in the browser — uploaded CSV files never leave the user's device.
   - 2-tier matching (lot-level `±1 day` UTC/EST + `±0.1%` qty + per-asset aggregate).
   - Flags **Box 9 noncovered / blank basis**, **Box 11a stablecoin aggregate gaps**, **fee-spread proceeds deltas**, and **orphan 1099-DA disposals** for user/CPA review.
4. **Pricing & x402 / Base USDC Payment (`src/x402.mjs`)**
   - **Free preview:** Summary + truncation audit + first 25 rows of all 4 CSV formats (`GET /api/preview`).
   - **Full export (all 4 formats):** 5.00 USDC on Base (`eip155:8453`) via x402 or auto-detected plain USDC transfer to `0x9bf9be52795B16B15984Cb031bA26A8718a05737` (`GET /api/export`, `GET /api/payment/check`). Buyer pays gas.
   - Supports Base Sepolia (`eip155:84532`) end-to-end testing when `X402_TESTNET=true`.

## Architecture Choice: Server-Side Pagination in Cloudflare Pages Functions

Pagination runs server-side in Cloudflare Pages Functions (`/api/preview` and `/api/export`) with explicit page caps (`12` fill pages / `20` funding pages / `10` ledger pages) and polite inter-page pacing (`120ms`) + exponential backoff on HTTP `429`.

**Why server-side instead of browser-only for Hyperliquid:**
- Enables genuine x402 HTTP `402 Payment Required` programmatic API access (`GET /api/export`) without exposing full unpurchased CSVs in browser memory.
- Keeps Hyperliquid's ~10k rolling fill window (at most ~6–11 pages) comfortably within Cloudflare Workers' subrequest budget while keeping the 2026 Form 1099-DA diff checker 100% browser-side for zero-PII privacy.

## Scope Exclusions (v1)

- **Pruned Hyperliquid fills (>~10k rolling cap):** Unavailable from Hyperliquid's public API; requires requester-pays S3 archive (`s3://hl-mainnet-node-data`).
- **Deferred venues:** dYdX v4, Lighter, GMX v2, Base DEX raw RPC logs, and Aster are excluded from v1.

## Accuracy & Samples

- Live reconciliation across 3 heavy and 2 light real Hyperliquid mainnet addresses: [`docs/ACCURACY.md`](docs/ACCURACY.md)
- Real-address sample CSV exports for import testing: [`docs/samples/`](docs/samples/)

## Local Development & Tests

```bash
npm test
npm run reconcile
```

## Contact & License

- Contact: `cipherhouse@ratingplay.cc`
- License: MIT
