# Hyperliquid Tax History — Three Design Directions (2026-12-05)

Three distinct static mockup directions built from `preview-design` on separate Cloudflare Pages preview branches. Production (`main`) was not modified or published.

## Preview URLs & Branches

| Direction | Concept | Branch | Preview URL | Screenshots |
| --- | --- | --- | --- | --- |
| **A — "The gap" (Final, wired)** | Forensic audit, light (Hyperliquid / HypurrScan / trading terminals) | `preview-dir-a` | https://preview-dir-a.cipherhouse-tax-history.pages.dev | `docs/screenshots/dir-a-final/` |
| **B — "Hyperliquid native"** | Dark, dense explorer (Hyperliquid / HypurrScan) | `preview-dir-b` | https://preview-dir-b.cipherhouse-tax-history.pages.dev | `docs/screenshots/dir-b/` |
| **C — "Your report, building"** | Split form-left / live report-right (CoinTracker) | `preview-dir-c` | https://preview-dir-c.cipherhouse-tax-history.pages.dev | `docs/screenshots/dir-c/` |

## Real Sample Wallet Data Used Across All Three Directions

Computed live from Hyperliquid public API via `src/hyperliquid.mjs` and `src/exporters.mjs` for truncated sample wallet `0xff4cd3826ecee12acd4329aada4a2d3419fc463c` (tax year `2026`, UTC):

- **Computed missing fills range:** `2024-01-30` to `2026-05-22` (`843` missing days total; `141` days pruned inside 2026 from Jan 1 through May 21). Funding and ledger history remain intact across the pruned-fill window.
- **Summary totals (2026):** `11,449` fills (`11,421` perp, `28` spot), `944` funding rows (`+$1.25` net USDC), `428` ledger rows (`394` send, `14` spotTransfer, `1` deposit, `13` withdraw, `6` cStakingTransfer), volume `$23,531,429.03`, closed PnL `$365.50`, net fees `-$340.34`, net realized `$707.10`.
- **Daily fills returned (10 active days):** `2026-05-22`: 4,782; `2026-05-23`: 5,404; `2026-05-24`: 1,216; `2026-05-28`: 9; `2026-05-29`: 10; `2026-06-02`: 7; `2026-06-03`: 1; `2026-06-09`: 8; `2026-06-24`: 11; `2026-07-24`: 1.
- **Weekly bins (52-week year):** W01–W20 pruned; W21: 11,402; W22: 27; W23: 8; W25: 11; W30: 1.
- **Monthly bins (2026):** Jan–Apr + May 1–21 pruned; May: 11,421; Jun: 27; Jul: 1; Aug–Dec: 0.
- **Export row counts (5 files):** Koinly Universal `21,892` rows, Awaken Perpetuals `13,617` rows, Awaken Transfers `456` rows, CoinTracker `21,892` rows, Generic CSV `14,073` rows.

## Brand Character & Cross-Product Distinctness (G9)

- **Wordmark:** Each direction renders `CipherHouse` in a deliberately chosen, verified Google Font (`Newsreader` 500 in A, `Space Grotesk` 500 in B, `Fraunces` 500 in C — never system fallback).
- **Consistent motif:** The hatched truncation gap is reused in every direction's favicon (`public/favicon.svg`) and full-width header rule (hatched left segment transitioning to solid accent right segment).
- **G9 vs SR1 (EPL 154° / x402 171° / prior tax skeleton, 6–8px radius) and USDC statement (oxblood ~0°, Source Serif):**
  - **Dir A:** Hue 224° cobalt (`#1C4ED8`), `Newsreader` + `IBM Plex Sans`, full-width chart-first editorial hero, `2px` radius. Differs on all 4 axes.
  - **Dir B:** Hue 166° Hyperliquid-native mint (`#97FCE4`) on green-tinted `#0A1110` canvas, `Space Grotesk` + `Plus Jakarta Sans`, explorer search-bar + 4-stat hairline strip + 52-week chart + dense table, `0px` radius. Differs on font, skeleton, and radius (3/4 axes).
  - **Dir C:** Hue 261° archival violet-ink (`#52358A`), `Fraunces` + `DM Sans`, 1/3 form-left + 2/3 live report-right split workspace, `10px` radius. Differs on all 4 axes.

---

## Direction A — "The gap" (Final, Wired)

- **Personality brief (Designer's Brief):** For Hyperliquid traders at tax time who suspect their history is incomplete; it must feel like a forensic audit by someone who checked every row—exact and a little nerdy, with the gap as the evidence—and must NOT look like our USDC statement (paper document, oxblood, serif), x402 classifier B (dark dense explorer), the old tax preview, or a generic SaaS landing.
- **Trader-world references:** Hyperliquid Info/Portfolio fill ledger, HypurrScan wallet timeline & tx inspection, and precision trading terminal audit tables (not Stripe, Linear, or Koinly).
- **Preview URL:** https://preview-dir-a.cipherhouse-tax-history.pages.dev (latest deployment `https://172292fc.cipherhouse-tax-history.pages.dev`, branch `preview-dir-a`; production `main` untouched).
- **Typeface decision:** Restored `Newsreader` (weight `400` on `h1`, `h2`, `.pay-title`, `.sub-heading`, `.prose h1/h2`; `500` on `.brand`) per designer verdict and owner approval—distinct from `Source Serif 4` (USDC) and `Noto Serif KR` (SR1)—while keeping body and tables in `IBM Plex Sans` and addresses/hashes in `IBM Plex Mono`.
- **Color derivation (G5):** Warm ledger paper `#FDFCFA`, deep audit ink `#18191B`, muted slate `#555961`, hatch `#9BA1AA` over `#F4F5F7`, and single cobalt-blueprint accent `#1C4ED8` (hue 224°) for returned fill bars and primary action; zero Tailwind palette defaults.
- **Rendered measurements (Playwright, bot UA `CipherHouse-Audit-Bot/1.0`):**
  - `1440×900` (`/`): `hScroll=false`, `sizeN=5` (`44/20/16/14/12px`), `h1=44px/400` Newsreader (`-1.1px`), `h1Ratio=2.75×`, `monoPct=2.2%`, `foldBoxes=0`, `pills=0`, `shadows=0`, `gradients=0`, `lowContrast=0`, `foldSvgs=2`, `foldPrimaryBtns=1`, `notTaxAdviceCount=1`.
  - `390×844` (`/`): `hScroll=false`, `sizeN=5` (`36/20/16/14/12px`), `h1=36px/400` Newsreader (`-0.9px`), `h1Ratio=2.57×`, `monoPct=2.7%`, `foldBoxes=0`, `pills=0`, `lowContrast=0`, `foldSvgs=2`, `foldPrimaryBtns=1`, phone SVG `scale=1.0`, `minLabelPx=12px` (`>=11px`), 3 month ticks (`Jan`, `May`, `Dec`), single-line gap finding under chart (`height=18px`, `findingTruncated=false`), 3-column sample table (`Date (UTC)`, `Amount`, `Label`).
  - `1440×900` & `390×844` (live preview for `0xff4c…463c` + pay step open): `hScroll=false`, `sizeN=6`, all headings weight `400`, `notTaxAdviceCount=2` (once next to pay, once in footer), Base Mainnet `eip155:8453`, 2 Copy buttons, Awaken referral + disclosure verified on Awaken tab.
  - `1440×900` & `390×844` (`/diff` with sample pair): `hScroll=false`, `sizeN=6`, all headings weight `400`, plain flag labels (`Basis missing on 1099-DA`, `Proceeds mismatch`, `Stablecoin aggregate mismatch`, `Sale on 1099-DA missing from tax-app CSV`).
- **Live bot-UA & test verification:**
  - `npm test`: `19/19` passing.
  - `GET /api/preview?address=0xff4cd3826ecee12acd4329aada4a2d3419fc463c&year=2026` (bot UA): `200`, `11,449` fills, `944` funding, `442` ledger, `truncated: true`, `843` missing days, `10` daily fill bins returned for live chart swap, `network: eip155:8453`, `isTestnet: false`.
  - `GET /api/export?...&format=all` (bot UA): `402`, `x402Version: 2`, Base Mainnet `eip155:8453`, `payTo: 0x9bf9be52795B16B15984Cb031bA26A8718a05737`, native USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` (unchanged).
- **Screenshots (`docs/screenshots/dir-a-final/`):** `1440-fold.png`, `1440-full.png`, `390-fold.png`, `390-full.png`, `1440-pay-fold.png`, `390-pay-fold.png`, `diff-1440-fold.png`, `diff-390-fold.png`.

### Anti-Slop Gate & Gestalt Judge Checklist — Direction A (Final)

| ID | Check | 1440px | 390px | Evidence |
| --- | --- | --- | --- | --- |
| G1 | No generic AI glow/orb hero | PASS | PASS | Flat light forensic canvas with real 365-day SVG fills chart |
| G2 | No equal 3+ icon-card feature grid | PASS | PASS | Zero icon-in-circle grids |
| G3 | No 2–6px left accent stripe on cards | PASS | PASS | `leftStripes=0` |
| G4 | No accordion crutch (`<details>`) | PASS | PASS | `detailsCount=0` |
| G5 | Non-framework color derivation | PASS | PASS | Warm ledger paper `#FDFCFA` + custom `#1C4ED8` cobalt (0 Tailwind hexes) |
| G6 | Loaded, deliberate fonts | PASS | PASS | `Newsreader` (400/500), `IBM Plex Sans` (400/500/600), `IBM Plex Mono` (400/500) verified loaded in `document.fonts` |
| G7 | No filler badges/pills | PASS | PASS | `pills=0` |
| G8 | Render integrity & contrast | PASS | PASS | `hScroll=false`, `lowContrastCount=0`, 390px SVG labels `12px`, single-line gap finding (`18px`, unclipped) |
| G9 | Cross-product distinctness | PASS | PASS | vs USDC statement (224° cobalt vs ~0° oxblood, `Newsreader` vs `Source Serif 4`, chart hero vs paper document, 2px radius) & vs x402 B (light vs dark, 224° vs 171°, `Newsreader` + `IBM Plex Sans` vs `Space Grotesk`, chart hero vs explorer, 2px vs 0px) |
| G10 | No hollow copy | PASS | PASS | `hollowWords=[]` |
| G11 | No defensive/vouching copy | PASS | PASS | `selfPraise=[]`, `notTaxAdviceCount=1` initial / `2` with pay section (next to pay + footer only) |
| T1 | h1 weight ≤ 500 | PASS | PASS | `400` on `h1`, `h2`, payment & upload headings |
| T2 | h1/body ratio 2.5×–4× | PASS | PASS | `2.75×` (1440: 44/16), `2.57×` (390: 36/14) |
| T3 | ≤ 6 rendered font sizes | PASS | PASS | `5` sizes on `/` (`6` with pay panel open & on `/diff`) |
| T4 | No tracked uppercase eyebrow/brand | PASS | PASS | `upperTracked=0` |
| T5 | Monospace ≤ 15% of text elements | PASS | PASS | `2.2%` (1440), `2.7%` (390), `0%` (`/diff`) |
| T6 | Sentence-case headings, no stacking | PASS | PASS | All headings sentence case, no em-dash or `&` stacking |
| T7 | No italic/colored span in h1 | PASS | PASS | Plain single-tone Newsreader `h1` |
| T8 | Negative tracking on ≥32px headline | PASS | PASS | `-0.025em` (`-1.1px` / `-0.9px`) |
| L1 | Real subject visual in first viewport | PASS | PASS | Full-width 2026 daily fills SVG timeline with hatched gap (desktop + phone-specific 390px SVG) |
| L2 | No numbered section headings | PASS | PASS | `numberedHeads=0` (numbers only on sequential payment steps 1–2) |
| L3 | ≤ 3 bordered boxes in fold, no stat cards | PASS | PASS | `foldBoxes=0`, hairline-divided 5-format & 6-metric strips |
| L4 | No decorative chips/key:value hero pills | PASS | PASS | `pills=0` |
| L5 | Exactly 1 primary filled button in fold | PASS | PASS | `foldPrimaryBtns=1` (`Run free preview` on `/`, `Compare CSVs locally` on `/diff`) |
| L6 | No disclaimer above first value | PASS | PASS | Footer + pay section only |
| L7 | Headings not all centered | PASS | PASS | Left-aligned |
| L8 | No tilted cards or →/↗ spam | PASS | PASS | `arrows=0` |
| C1 | One saturated accent hue | PASS | PASS | Cobalt `#1C4ED8` only for returned bars, primary CTA & links |
| C2 | No background/text gradients or glows | PASS | PASS | `gradients=0`, `glows=0`, `shadows=0` |
| K1 | Factual h1 ≤ 12 words | PASS | PASS | 9 words: "Your Hyperliquid fills stop where the API cuts off." |
| K2 | 3+ specific product details in fold | PASS | PASS | `0xff4c…463c`, `2024-01-30 to 2026-05-22`, `11,449 fills`, `843 missing days`, `fetched 2026-12-05 04:12 UTC` |
| K3 | No unproved self-praise | PASS | PASS | `selfPraise=[]`; `/diff` backs privacy with DevTools Network check |
| K4 | No slogan triples / benefit-only copy | PASS | PASS | Factual mechanism statement under chart |
| K5 | No filler icons/images | PASS | PASS | Data SVG + 4px hatched motif rule only |
| P1 | Personality brief feeling delivered | PASS | PASS | First viewport immediately reads as a forensic row-by-row audit: hatched gap evidence, exact dates/day counts, API fetch timestamp, tabular numbers |
| P2 | Not our house template | PASS | PASS | Distinct IBM Plex Sans forensic chart-first layout with 4px hatched gap rule and cobalt blueprint bars; swapping logo onto USDC statement or x402 B would feel wrong |
| Pairwise | Beats prior live `cipherhouse-tax-history` | PASS | PASS | Layout, type & brief fit: immediate forensic visual of the API gap vs. text-and-table wall |

**Critique pass (Dir A Final):**
1. **Squint:** Yes — the hatched-gap timeline with the May 22 cobalt fill spike is the unmistakable single focal point on both 1440px and 390px.
2. **Delete test:** Yes — zero cards, shadows, or decorative pills; every 1px hairline separates real data sections, and the 4px hatched header rule carries the truncation motif across `/`, `/diff`, and `/terms.html`.
3. **Real content stress:** Yes — real 42-char EVM address, 11,449 fills, 21,892 rows, 3-column mobile sample table, flat payment steps with Copy buttons, and 390px phone chart (`12px` labels, `Jan`/`May`/`Dec`, single-line gap finding) all fit with zero clipping or horizontal scroll.
4. **Domain:** Yes — reads like a Hyperliquid/HypurrScan trader's forensic truncation audit and CSV ledger, not a SaaS marketing page or generic crypto dashboard.
5. **Own character:** Yes — exact, slightly nerdy forensic audit voice (`Gap: 2024-01-30 to 2026-05-22 (843d · 141d in 2026)`, `source: Hyperliquid public API, fetched ...`, IBM Plex Sans weight 400 headings, cobalt blueprint bars) that belongs specifically to Hyperliquid traders auditing missing tax history and stands clearly apart from the USDC statement and x402 B.

---

## Direction B — "Hyperliquid native" (Dark, Dense)

- **Preview URL:** https://preview-dir-b.cipherhouse-tax-history.pages.dev
- **Color derivation (G5):** Derived directly from Hyperliquid's own trading UI (`#0F1A1F` green-tinted dark ground deepened to `#0A1110` canvas, `#0F1817` surface band, `#1C2B28` 1px hairlines, `#E4EFEA` ink, `#8CA49D` muted ink, `#3D544F` hatch), with Hyperliquid's signature `#97FCE4` mint reserved strictly for live returned data and the primary search button (`#071411` dark ink); zero Tailwind teal (`#5eead4` / `#14b8a6` / `#0d9488`).
- **Rendered measurements (Playwright):**
  - `1440×900`: `hScroll=false`, `sizeN=5` (`36/24/20/14/12px`), `h1=36px/500` Space Grotesk (`-0.9px`), `h1Ratio=2.57×`, `monoPct=2.2%`, `foldBoxes=0`, `pills=0`, `shadows=0`, `gradients=0`, `lowContrast=0`, `foldSvgs=2`, `foldPrimaryBtns=1`.
  - `390×844`: `hScroll=false`, `sizeN=5` (`36/24/20/14/12px`), `h1=36px/500` Space Grotesk (`-0.9px`), `h1Ratio=2.57×`, `monoPct=2.4%`, `foldBoxes=0`, `pills=0`, `lowContrast=0`, `foldSvgs=2`, `foldPrimaryBtns=1`.

### Anti-Slop Gate & Gestalt Judge Checklist — Direction B

| ID | Check | 1440px | 390px | Evidence |
| --- | --- | --- | --- | --- |
| G1 | No generic AI glow/orb hero | PASS | PASS | Flat green-tinted dark explorer canvas, zero orbs |
| G2 | No equal 3+ icon-card feature grid | PASS | PASS | Zero icon cards |
| G3 | No 2–6px left accent stripe on cards | PASS | PASS | `leftStripes=0` |
| G4 | No accordion crutch (`<details>`) | PASS | PASS | `detailsCount=0` |
| G5 | Non-framework color derivation | PASS | PASS | Hyperliquid `#0A1110` + `#97FCE4` derivation; zero Tailwind teal |
| G6 | Loaded, deliberate fonts | PASS | PASS | `Space Grotesk`, `Plus Jakarta Sans`, `JetBrains Mono` verified loaded |
| G7 | No filler badges/pills | PASS | PASS | `pills=0` |
| G8 | Render integrity & contrast | PASS | PASS | `hScroll=false`, `lowContrastCount=0`, `W52 Dec` flush right |
| G9 | Cross-product distinctness | PASS | PASS | Differs on font (`Space Grotesk`), explorer skeleton, and `0px` radius (3/4 axes) |
| G10 | No hollow copy | PASS | PASS | `hollowWords=[]` |
| G11 | No defensive/vouching copy | PASS | PASS | `selfPraise=[]`, `notTaxAdviceCount=1` |
| T1 | h1 weight ≤ 500 | PASS | PASS | `500` |
| T2 | h1/body ratio 2.5×–4× | PASS | PASS | `2.57×` (1440 & 390) |
| T3 | ≤ 6 rendered font sizes | PASS | PASS | `5` sizes (`36, 24, 20, 14, 12px`) |
| T4 | No tracked uppercase eyebrow/brand | PASS | PASS | `upperTracked=0` |
| T5 | Monospace ≤ 15% of text elements | PASS | PASS | `2.2%` (1440), `2.4%` (390) |
| T6 | Sentence-case headings, no stacking | PASS | PASS | 2 headings, sentence case, clean |
| T7 | No italic/colored span in h1 | PASS | PASS | Plain white Space Grotesk h1 |
| T8 | Negative tracking on ≥32px headline | PASS | PASS | `-0.025em` (`-0.9px`) |
| L1 | Real subject visual in first viewport | PASS | PASS | 52-week fills bar chart + live export rows visible in fold |
| L2 | No numbered section headings | PASS | PASS | `numberedHeads=0` |
| L3 | ≤ 3 bordered boxes in fold, no stat cards | PASS | PASS | `foldBoxes=0`, zero cards (1px hairlines only) |
| L4 | No decorative chips/key:value hero pills | PASS | PASS | `pills=0` |
| L5 | Exactly 1 primary filled button in fold | PASS | PASS | `foldPrimaryBtns=1` (`Run free preview`) |
| L6 | No disclaimer above first value | PASS | PASS | Footer + pay box only |
| L7 | Headings not all centered | PASS | PASS | Left-aligned (`start`) |
| L8 | No tilted cards or →/↗ spam | PASS | PASS | `arrows=0` |
| C1 | One saturated accent hue | PASS | PASS | `#97FCE4` mint reserved for live data & search submit |
| C2 | No background/text gradients or glows | PASS | PASS | `gradients=0`, `glows=0` |
| K1 | Factual h1 ≤ 12 words | PASS | PASS | 4 words: "Hyperliquid tax history explorer." |
| K2 | 3+ specific product details in fold | PASS | PASS | `11,449`, `944`, `428`, `843`, `2024-01-30 to 2026-05-22`, live funding rows |
| K3 | No unproved self-praise | PASS | PASS | `selfPraise=[]` |
| K4 | No slogan triples / benefit-only copy | PASS | PASS | Zero marketing fluff; straight into telemetry |
| K5 | No filler icons/images | PASS | PASS | Data chart + motif rule only |
| Pairwise | Beats prior live `cipherhouse-tax-history` | PASS | PASS | Color, density & brief fit: immediate Hyperliquid/HypurrScan native trust |

**Critique pass (Dir B):**
1. **Squint:** Yes — the mint search CTA, mint `11,449` lead stat, and W21 mint bar beside the hatched pruned weeks create an unmistakable dark-explorer hierarchy.
2. **Delete test:** Yes — zero cards or shadows; only structural 1px hairlines separating stats, chart, and table rows.
3. **Real content stress:** Yes — real 42-char address, tabular USDC funding deltas, and 52-week chart fit cleanly at both 1440 and 390.
4. **Domain:** Yes — immediately recognizable as a native Hyperliquid / HypurrScan trader tool.

---

## Direction C — "Your report, building" (The CoinTracker Pattern)

- **Preview URL:** https://preview-dir-c.cipherhouse-tax-history.pages.dev
- **Color derivation (G5):** Derived from bound archival tax ledgers — cool cotton-paper `#F6F7F9` outer canvas, pure `#FFFFFF` report sheet, charcoal ink `#16181D`, muted stone `#525866`, diagonal hatch `#9BA1AE` over `#F3F4F7`, and archival violet-ink `#52358A` (hue 261°, 9.5:1 contrast on white) for returned monthly bars and primary CTA; zero Tailwind palette defaults.
- **Rendered measurements (Playwright):**
  - `1440×900`: `hScroll=false`, `sizeN=5` (`40/28/20/15/13px`), `h1=40px/400` Fraunces (`-1px`), `h1Ratio=3.08×`, `monoPct=0%` (text nodes; input uses `IBM Plex Mono`), `foldBoxes=1` (the single report sheet), `pills=0`, `shadows=0`, `gradients=0`, `lowContrast=0`, `foldSvgs=2`, `foldPrimaryBtns=1`.
  - `390×844`: `hScroll=false`, `sizeN=4` (`34/20/15/13px`), `h1=34px/400` Fraunces (`-0.85px`), `h1Ratio=2.62×`, `foldBoxes=1`, `pills=0`, `lowContrast=0`, `foldSvgs=2`, `foldPrimaryBtns=1`.

### Anti-Slop Gate & Gestalt Judge Checklist — Direction C

| ID | Check | 1440px | 390px | Evidence |
| --- | --- | --- | --- | --- |
| G1 | No generic AI glow/orb hero | PASS | PASS | Split form-left / live report-right workspace |
| G2 | No equal 3+ icon-card feature grid | PASS | PASS | Zero icon cards |
| G3 | No 2–6px left accent stripe on cards | PASS | PASS | `leftStripes=0` |
| G4 | No accordion crutch (`<details>`) | PASS | PASS | `detailsCount=0` |
| G5 | Non-framework color derivation | PASS | PASS | Cotton paper `#F6F7F9` + archival violet-ink `#52358A` (hue 261°) |
| G6 | Loaded, deliberate fonts | PASS | PASS | `Fraunces`, `DM Sans`, `IBM Plex Mono` verified loaded |
| G7 | No filler badges/pills | PASS | PASS | `pills=0` |
| G8 | Render integrity & contrast | PASS | PASS | `hScroll=false`, `lowContrastCount=0`, zero clipping |
| G9 | Cross-product distinctness | PASS | PASS | Distinct hue (261°), font (`Fraunces`), split-workspace skeleton, `10px` radius |
| G10 | No hollow copy | PASS | PASS | `hollowWords=[]` |
| G11 | No defensive/vouching copy | PASS | PASS | `selfPraise=[]`, `notTaxAdviceCount=1` |
| T1 | h1 weight ≤ 500 | PASS | PASS | `400` |
| T2 | h1/body ratio 2.5×–4× | PASS | PASS | `3.08×` (1440), `2.62×` (390) |
| T3 | ≤ 6 rendered font sizes | PASS | PASS | `5` sizes (1440), `4` sizes (390) |
| T4 | No tracked uppercase eyebrow/brand | PASS | PASS | `upperTracked=0` |
| T5 | Monospace ≤ 15% of text elements | PASS | PASS | `0%` prose mono (address input only) |
| T6 | Sentence-case headings, no stacking | PASS | PASS | 2 headings, sentence case, clean |
| T7 | No italic/colored span in h1 | PASS | PASS | Plain single-tone Fraunces h1 |
| T8 | Negative tracking on ≥32px headline | PASS | PASS | `-0.025em` (`-1px` / `-0.85px`) |
| L1 | Real subject visual in first viewport | PASS | PASS | Monthly fills SVG chart with hatched gap visible in both 1440 and 390 folds |
| L2 | No numbered section headings | PASS | PASS | `numberedHeads=0` |
| L3 | ≤ 3 bordered boxes in fold, no stat cards | PASS | PASS | `foldBoxes=1` (report sheet only); stats hairline-divided |
| L4 | No decorative chips/key:value hero pills | PASS | PASS | `pills=0` |
| L5 | Exactly 1 primary filled button in fold | PASS | PASS | `foldPrimaryBtns=1` (`Run free preview`) |
| L6 | No disclaimer above first value | PASS | PASS | Footer + pay box only |
| L7 | Headings not all centered | PASS | PASS | Left-aligned (`start`) |
| L8 | No tilted cards or →/↗ spam | PASS | PASS | `arrows=0` |
| C1 | One saturated accent hue | PASS | PASS | Violet-ink `#52358A` for returned bars, CTA, and download icons |
| C2 | No background/text gradients or glows | PASS | PASS | `gradients=0`, `glows=0` |
| K1 | Factual h1 ≤ 12 words | PASS | PASS | 5 words: "Build your Hyperliquid tax report." |
| K2 | 3+ specific product details in fold | PASS | PASS | `11,449`, `$707.10`, `843 days`, `2024-01-30 to 2026-05-22`, 5 files with exact row counts |
| K3 | No unproved self-praise | PASS | PASS | `selfPraise=[]` |
| K4 | No slogan triples / benefit-only copy | PASS | PASS | One concrete sentence describing the in-place swap |
| K5 | No filler icons/images | PASS | PASS | Functional download icons per CSV row + data chart only |
| Pairwise | Beats prior live `cipherhouse-tax-history` | PASS | PASS | Usability & layout: empty state IS the product report, swapping in place on submit |

**Critique pass (Dir C):**
1. **Squint:** Yes — the right-hand white report sheet with large numbers, hatched monthly chart, and 5 export rows is the clear focal object beside the compact left form rail.
2. **Delete test:** Yes — only one container border (the report sheet) plus functional hairlines and download buttons.
3. **Real content stress:** Yes — 5 real files with exact row counts (`21,892` to `456`), real monthly gap chart, and responsive 390px fold all render cleanly.
4. **Domain:** Yes — reads like a dedicated crypto tax report builder (CoinTracker pattern), not a generic SaaS template.
