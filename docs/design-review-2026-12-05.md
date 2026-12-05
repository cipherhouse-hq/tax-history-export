# Design Review r1 — CipherHouse Tax History Export (2026-12-05)

- **Preview URL (preview-design only, no production deploy):** https://preview-design.cipherhouse-tax-history.pages.dev (and `/diff`)
- **Branch:** `preview-design` (`main` untouched)
- **Direction:** Implemented `bot:designer` r1 direction + r1 additions + r1 amendment (`msg_ac8175c6e299`), targeting Koinly / Awaken / Etherscan / rotki / Stripe dashboard table restraint.

## Measured Hard-Checklist Table (1440px and 390px)

Measured via Playwright `page.evaluate()` on `https://preview-design.cipherhouse-tax-history.pages.dev/` and `/diff`.

| ID | Result | Measured Evidence (1440px / 390px) |
| --- | --- | --- |
| T1 | PASS | `h1` weight `500` on both 1440px and 390px (`<= 500`). |
| T2 | PASS | `h1/body` ratio `2.75x` (`44px / 16px`) at 1440px; `2.57x` (`36px / 14px`) at 390px (both within `2.5–4x`). |
| T3 | PASS | `3` distinct rendered font sizes on initial load (`14px, 16px, 44px` at 1440px; `14px, 16px, 36px` at 390px; `20px` added on results/payment -> max `4 <= 6`). |
| T4 | PASS | Zero uppercase/tracked labels above headings; no spaced-caps brand pill; square icon dropped. |
| T5 | PASS | Tables and metrics use sans with `font-variant-numeric: tabular-nums`; mono only on `0x` addresses/hashes (`6.4%` of text elements on `/`, `0%` on `/diff`, well under `15%`). |
| T6 | PASS | All headings and buttons in sentence case (`Hyperliquid tax export`, `2026 Form 1099-DA diff`, `Run free preview`, `Download sample`, `Unlock full export`); zero stacked `&`/em-dash/parenthetical titles. |
| T7 | PASS | No italic word or highlighted span inside any headline. |
| T8 | PASS | `h1` letter-spacing `-1.32px` (`-0.03em`) at 1440px and `-1.08px` (`-0.03em`) at 390px (`< 0`). |
| L1 | PASS | First viewport shows the real 3-row Koinly Universal CSV table from public wallet `0x6f19ef62facdfde5a96be1fafe82a8a5ba6fa71b` (`top: 339px, bottom: 506px` at 1440px; `top: 378px, bottom: 529px` at 390px — all 3 rows visible above the fold). |
| L2 | PASS | Zero numbered section titles (`1.`/`01`). Numbers used only for the 2-step payment sequence inside the opened payment panel. |
| L3 | PASS | `1` non-control bordered container in the first viewport (`<= 3`); stats grouped in one hairline-divided `.metrics-strip`. |
| L4 | PASS | Zero decorative pills or key:value hero chips; format tabs are real interactive tabs. |
| L5 | PASS | Exactly `1` filled primary button (`Run free preview`) in the first viewport. |
| L6 | PASS | Zero disclaimers above the first piece of value; `not tax advice` appears once next to the pay button and once in the footer (`2` total after preview, `1` on initial load). |
| L7 | PASS | All headings left-aligned. |
| L8 | PASS | Zero tilted cards/stickers and zero `→`/`↗` arrows on buttons/links. |
| C1 | PASS | Single saturated accent (`#1f5fd1`) used only on primary action buttons and links; amber (`#b45309`) and red (`#b91c1c`) used only as text color on status/error sentences. |
| C2 | PASS | `shadowCount: 0`, `gradientCount: 0`, `maxRadius: 4px`. |
| K1 | PASS | `h1` is 3 words (`Hyperliquid tax export`) on 1 line at both 1440px and 390px. |
| K2 | PASS | First viewport names real public wallet `0x6f19ef62facdfde5a96be1fafe82a8a5ba6fa71b`, real `2026-11-19` UTC rows (`7.024899 USDC` funding, `0.00996956 BTC` Hyperunit UBTC transfer, `1.532615 USDC` perp fee), and `253 rows total`. |
| K3 | PASS | Zero self-praise or vouching copy (`Privacy Guarantee`, `100%`, `strictly`, `robust`, `zero X` removed); `/diff` states `Your CSV never leaves this tab.` with DevTools Network verification note. |
| K4 | PASS | Plain single-phrase headline; lead sentence states exact mechanism (fills, funding, transfers, and missing dates). |
| K5 | PASS | Zero decorative icons, filler graphics, or icon-in-circle cards. |
| G1 | PASS | White `#ffffff` canvas, no dark glow-blob hero. |
| G2 | PASS | Equal 3-card feature grid removed; replaced by plain bottom list. |
| G3 | PASS | `leftStripeCount: 0` across all pages. |
| G4 | PASS | Zero `<details>`/`<summary>` accordions. |
| G5 | PASS | Custom restrained white/near-black/hairline `#e5e5e5`/plain blue `#1f5fd1` utility palette derived from tax/accounting table tools (Koinly/Etherscan/Stripe tables). |
| G6 | PASS | System stack declared honestly (`-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`), `loadedFonts: []` (zero phantom/unloaded webfonts). |
| G7 | PASS | Zero filler badges (`BETA`, `NEW`, etc.). |
| G8 | PASS | `overflowX: false` at 1440px and 390px; `#111111` and `#595959` on `#ffffff` exceed 4.5:1; `#ffffff` on `#1f5fd1` exceeds 4.5:1; zero clipping or label/value collisions. |
| G9 | PASS | Distinct white canvas + `#1f5fd1` blue accent + `4px` radius + flat table-first skeleton (diverges from dark/teal/parchment siblings). |
| G10 | PASS | Zero banned hollow words (`seamless`, `elevate`, `unleash`, etc.). |
| G11 | PASS | `not tax advice` appears only beside the pay button and in the footer; no `Privacy Guarantee` or vouching copy. |

## 4 Critique Answers (Anti-Slop Gate §5)
1. **Squint:** Yes — the `Hyperliquid tax export` form and the full-width real Koinly CSV table beneath it form one clear focal sequence with zero competing decoration.
2. **Delete test:** Yes — every remaining 1px `#e5e5e5` border separates either an input, the data table, the hairline metric strip, or a major page boundary; there are no shadows, gradients, badges, or tinted boxes left to cut.
3. **Real content stress:** Yes — real long Hyperliquid descriptions, 42-character `0x` addresses, `21,892`-row truncated previews, and 390px mobile all render without horizontal page overflow or shrunk/clipped text.
4. **Domain:** Yes — it reads as a flat, data-first crypto tax/accounting utility alongside Etherscan CSV export and Stripe dashboard tables, not a SaaS marketing template.

## Screenshots (`docs/screenshots/designer-r1/`)
- `(a)` First load: `a-load-1280-fold.png`, `a-load-1280-full.png`, `a-load-390-fold.png`, `a-load-390-full.png`
- `(b)` Truncated wallet (`0xff4cd3826ecee12acd4329aada4a2d3419fc463c`): `b-truncated-1280-fold.png`, `b-truncated-1280-full.png`, `b-truncated-390-fold.png`, `b-truncated-390-full.png`
- `(c)` Payment step opened: `c-payment-1280-fold.png`, `c-payment-1280-full.png`, `c-payment-390-fold.png`, `c-payment-390-full.png`
- `(d)` `/diff` with sample CSV pair loaded: `d-diff-1280-fold.png`, `d-diff-1280-full.png`, `d-diff-390-fold.png`, `d-diff-390-full.png`
