# Design Review — CipherHouse Tax History Export (2026-12-05)

Live URL: https://cipherhouse-tax-history.pages.dev
Scope: Full redesign using `gestalt-design` (judge checklist), `product-design` (anti-slop gate), `human-craft`, and `launch-ready`.

## BEFORE Audit (Gestalt Judge Checklist)

### 1. Pairwise Look
Against a purpose-built financial ledger / trading utility, the current page loses on hierarchy, typography, layout, and brief fit. It reads like a generic developer form template rather than a confident product built for Hyperliquid traders.

### 2. Model Tells Found (BEFORE)
- **Spaced-caps eyebrow pill above H1:** `DATA EXPORT & RECONCILIATION TOOL · NOT TAX ADVICE` (93% AI tell).
- **Numbered section headings:** `1. Hyperliquid Tax History Export & Truncation Auditor`, `2. Free 2026 Form 1099-DA vs. Tax-App CSV Diff Checker`, and `1.`/`2.` upload boxes (17% AI tell, 0% human).
- **Equal 3-card feature grid:** `What It Does`, `Who It Is For`, `What It Cannot Do` in three identical bordered white boxes (anti-slop hard fail).
- **Everything in bordered boxes / pill soup:** 5 bordered metadata pills stacked under the subhead, pushing the primary tool below the fold on 390px mobile.
- **Heavy display weight:** Bold/black H1 competing with dense copy rather than leading with medium weight and tight tracking.

### 3. Rubric Floor & Launch-Ready Issues Found (BEFORE)
- **Locale leak on file inputs:** Native `<input type="file">` rendered Korean OS labels (`파일 선택 선택된 파일 없음`) on an English site.
- **Copy contradiction:** Hero subhead said "unlock all four full CSV files" while the pill directly below said "all 5 files" (Koinly, Awaken Perpetuals, Awaken Transfers, CoinTracker, Generic).
- **Mobile 390px wrapping:** Inline `<code>` (`userFillsByTime`) broke mid-word (`userFillsByTim` / `e`); header nav wrapped `Terms & Privacy` onto an orphan second line; tool form was pushed off the first screen.
- **Focal point:** Hero was text + 5 pills instead of putting the Hyperliquid Export workbench front and center as the focal object.

### 4. Specific Test (BEFORE → AFTER)
Preserved and elevated real product-specific facts:
1. Hyperliquid public API ~10k–20k rolling fill retention cap audited against full-history `userFunding` and `userNonFundingLedgerUpdates`.
2. Five tested CSV outputs including split Awaken Perpetuals + Awaken Transfers (Standard) and Hyperunit 1:1 wrapped token mapping (`UBTC -> BTC`, `UETH -> ETH`, `USOL -> SOL`), verified Dec 2026.
3. Flat 5.00 USDC on Base (free 25-row preview first) plus a 100% browser-local 2026 Form 1099-DA diff checker.

## Reference Study (Human-Made Fintech & Tax Tool Pages)
Studied live renders of `stripe.com/payments`, `awaken.tax`, and `mercury.com` (`koinly.io` was behind Cloudflare verification and left untouched):
- **Stripe (`stripe.com/payments`):** Asymmetric two-column hero with restrained left-side typography (`-0.03em` tracking, concise lead, one primary button) paired against a crisp real-UI artifact on the right with a hairline border and soft layered shadow.
- **Awaken (`awaken.tax`):** Warm parchment/stone canvas (`#f6f3ec`) with deep charcoal ink (`#161513`) and medium-weight editorial headings — feels like real tax/accounting software for traders rather than a generic SaaS template.
- **Mercury (`mercury.com`):** Single unmistakable primary job above the fold (inline input + one high-contrast primary action) and a quiet, single-line disclosure without screaming banners.

## Redesign Changes Applied
- Adopted `IBM Plex Sans` + `IBM Plex Mono` on a warm parchment canvas (`#f6f3ec`) with `#161513` ink and a single deep pine accent (`#0c6252`) reserved for primary actions and verified status.
- Replaced the stacked vertical hero + 5-pill soup with an asymmetric two-column hero: inline Hyperliquid wallet input + year selector + primary action on the left, paired with a real sample CSV output & truncation audit specimen on the right (showing actual `UBTC -> BTC`, `funding`, `maker rebate`, and `flip close + open` rows).
- Removed the spaced-caps eyebrow pill, all `1.`/`2.` section numbering, and the equal 3-card feature grid (replaced with an editorial hairline specification ledger for scope, limits, and referral disclosure).
- Built custom English file-picker controls over the native file inputs so OS locale never leaks into the UI, and fixed the 4 vs 5 CSV copy contradiction.
- Tightened 390px mobile header, spacing, and code wrapping with zero horizontal overflow.
