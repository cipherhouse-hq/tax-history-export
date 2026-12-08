import { reconcile1099DaDiff } from "./diff-1099da.mjs";
import {
  applySampleBannerState,
  decidePreviewOutcome,
  formatCount,
  getHeroHeadline,
  getInitialPreviewIntent,
  trackSampleViewOnce
} from "./funnel.mjs";

const state = {
  previewData: null,
  activeFormat: "koinly",
  selectedPayChain: "base",
  sampleViewTracked: false,
  payStepTracked: false,
  preferArbitrumTracked: false,
  preferCardTracked: false,
  unlockedBundle: null,
  diffReport: null,
  diffUploadedOwnCsv: false,
  csv1099DaText: "",
  csvTaxAppText: ""
};

const DEFAULT_PAY_CHAINS = {
  base: {
    chain: "base",
    chainLabel: "Base Mainnet",
    shortLabel: "Base",
    network: "eip155:8453",
    asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    payTo: "0x9bf9be52795B16B15984Cb031bA26A8718a05737",
    explorerBaseUrl: "https://basescan.org",
    supportsX402: true
  },
  arbitrum: {
    chain: "arbitrum",
    chainLabel: "Arbitrum One",
    shortLabel: "Arbitrum",
    network: "eip155:42161",
    asset: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    payTo: "0x9bf9be52795B16B15984Cb031bA26A8718a05737",
    explorerBaseUrl: "https://arbiscan.io",
    supportsX402: false
  }
};

const $ = (id) => document.getElementById(id);

function fmtUsd(n) {
  const num = Number(n || 0);
  const sign = num < 0 ? "-" : "";
  return `${sign}$${Math.abs(num).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtInt(n) {
  return Number(n || 0).toLocaleString("en-US");
}

function downloadTextFile(filename, text, mimeType = "text/csv;charset=utf-8") {
  const blob = new Blob([text], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function showError(el, msg) {
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
}

function hideEl(el) {
  if (!el) return;
  el.classList.add("hidden");
}

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function trackMetricEvent(eventName) {
  try {
    await fetch("/api/metrics", {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: eventName })
    });
  } catch {
    // Non-blocking telemetry
  }
}

document.addEventListener("click", (event) => {
  const refLink = event.target?.closest?.("a[data-awaken-ref]");
  if (refLink) {
    trackMetricEvent("awaken_ref_clicks");
  }
});

/* ===========================
   MODULE 1: HYPERLIQUID EXPORT
   =========================== */

function fmtShortAddr(addr) {
  if (!addr || addr.length < 12) return addr || "";
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function fmtFetchedUtc(iso) {
  if (!iso) return "just now";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function fmtCompactInt(n) {
  if (n >= 1000) {
    const k = n / 1000;
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
  }
  return String(n);
}

function renderTimelineCharts(data) {
  const subjectEl = $("timeline-subject");
  const statsEl = $("timeline-stats");
  const mobileFindingEl = $("timeline-mobile-finding");
  const sourceEl = $("timeline-source");
  const desktopSvg = $("timeline-svg-desktop");
  const mobileSvg = $("timeline-svg-mobile");
  if (!desktopSvg || !mobileSvg) return;

  const { address, year, fetchedAtUtc, summary, truncation } = data;
  const dailyFills = Array.isArray(data.dailyFills) ? data.dailyFills : [];
  const shortAddr = fmtShortAddr(address);
  const fetchedLabel = fmtFetchedUtc(fetchedAtUtc);
  const isSpecificYear = /^\d{4}$/.test(String(year));
  const yrNum = isSpecificYear ? Number(year) : new Date().getUTCFullYear();

  const rangeStartMs = isSpecificYear
    ? Date.UTC(yrNum, 0, 1)
    : (() => {
        const candidates = [
          truncation?.earliestAccountActivityUtc,
          truncation?.earliestFillUtc,
          dailyFills[0]?.date ? `${dailyFills[0].date}T00:00:00Z` : null,
          summary?.dateRangeStartUtc
        ]
          .filter(Boolean)
          .map((s) => Date.parse(s))
          .filter(Number.isFinite);
        return candidates.length ? Math.min(...candidates) : Date.UTC(yrNum, 0, 1);
      })();

  const rangeEndMs = isSpecificYear
    ? Date.UTC(yrNum + 1, 0, 1)
    : (() => {
        const candidates = [
          dailyFills[dailyFills.length - 1]?.date
            ? Date.parse(`${dailyFills[dailyFills.length - 1].date}T00:00:00Z`) + 86400000
            : null,
          summary?.dateRangeEndUtc ? Date.parse(summary.dateRangeEndUtc) : null,
          Date.now()
        ].filter(Number.isFinite);
        const maxMs = candidates.length ? Math.max(...candidates) : Date.UTC(yrNum + 1, 0, 1);
        return Math.max(maxMs, rangeStartMs + 86400000 * 7);
      })();

  const totalSpanMs = Math.max(86400000, rangeEndMs - rangeStartMs);
  const toFrac = (ms) => Math.max(0, Math.min(1, (ms - rangeStartMs) / totalSpanMs));

  const missingDaysTotal = truncation?.missingDaysEstimate || 0;
  const gapStartStr =
    truncation?.earliestAccountActivityUtc?.slice(0, 10) ||
    truncation?.earliestFundingUtc?.slice(0, 10) ||
    truncation?.earliestLedgerUtc?.slice(0, 10) ||
    null;
  const gapEndStr = truncation?.earliestFillUtc?.slice(0, 10) || null;

  let gapX0Frac = 0;
  let gapX1Frac = 0;
  let gapDaysInRange = 0;
  if (truncation?.isTruncated && gapStartStr) {
    const gStartMs = Date.parse(`${gapStartStr}T00:00:00Z`);
    const gEndMs = gapEndStr ? Date.parse(`${gapEndStr}T00:00:00Z`) : rangeEndMs;
    const clippedStart = Math.max(rangeStartMs, gStartMs);
    const clippedEnd = Math.min(rangeEndMs, gEndMs);
    if (clippedEnd > clippedStart) {
      gapX0Frac = toFrac(clippedStart);
      gapX1Frac = toFrac(clippedEnd);
      gapDaysInRange = Math.max(1, Math.round((clippedEnd - clippedStart) / 86400000));
    }
  }

  const headlineEl = $("hero-headline");
  if (headlineEl) {
    headlineEl.textContent = getHeroHeadline(truncation);
  }
  if (subjectEl) {
    subjectEl.innerHTML = `Daily fills returned for <span class="mono">${escapeHtml(shortAddr)}</span> ${isSpecificYear ? `in ${escapeHtml(year)}` : "(all available)"}`;
  }
  if (statsEl) {
    const gapStat = truncation?.isTruncated
      ? ` · ${formatCount(missingDaysTotal, "missing day")}`
      : ` · ${formatCount(0, "missing day")}`;
    statsEl.textContent = `${formatCount(summary.fillCount, "fill")} · ${formatCount(summary.fundingCount, "funding", "funding")} · ${formatCount(summary.ledgerCount, "ledger", "ledger")}${gapStat}`;
  }
  if (sourceEl) {
    sourceEl.textContent = `source: Hyperliquid public API, fetched ${fetchedLabel}`;
  }

  const gapTitleText = truncation?.isTruncated
    ? `Gap: ${gapStartStr || "earlier"} to ${gapEndStr || "cutoff"} (${fmtInt(missingDaysTotal)}d${isSpecificYear && gapDaysInRange ? ` · ${fmtInt(gapDaysInRange)}d in ${year}` : ""})`
    : `No fill gap detected (${formatCount(summary.fillCount, "fill")} returned)`;

  if (mobileFindingEl) {
    mobileFindingEl.textContent = gapTitleText;
  }

  const maxCount = Math.max(1, ...dailyFills.map((d) => d.count));
  const yScaleMax = maxCount;
  const makeTicks = (maxVal) => {
    if (maxVal >= 2000) {
      const top = Math.floor(maxVal / 1000) * 1000;
      return [0, 100, 1000, top];
    }
    if (maxVal >= 200) {
      const top = Math.floor(maxVal / 100) * 100;
      return [0, 10, 100, top];
    }
    if (maxVal >= 20) {
      const top = Math.floor(maxVal / 10) * 10;
      return [0, Math.round(top / 4), top];
    }
    return maxVal <= 2 ? [0, maxVal] : [0, Math.ceil(maxVal / 2), maxVal];
  };
  const yTicks = [...new Set(makeTicks(maxCount))].sort((a, b) => a - b);

  // Desktop SVG (1032 x 236)
  {
    const plotL = 48;
    const plotR = 1024;
    const plotW = plotR - plotL;
    const plotT = 18;
    const plotB = 194;
    const plotH = plotB - plotT;
    const yOf = (v) => plotB - plotH * Math.sqrt(Math.max(0, v) / yScaleMax);

    const gridLines = yTicks
      .map((t) => {
        const y = yOf(t).toFixed(1);
        const stroke = t === 0 ? "#BFC4CE" : "#E8EAEE";
        return `<line x1="${plotL}" y1="${y}" x2="${plotR}" y2="${y}" stroke="${stroke}" stroke-width="1" />
                <text x="${plotL - 8}" y="${(Number(y) + 4).toFixed(1)}" text-anchor="end" class="svg-axis">${escapeHtml(fmtInt(t))}</text>`;
      })
      .join("");

    let gapSvg = "";
    if (gapX1Frac > gapX0Frac) {
      const gx = plotL + gapX0Frac * plotW;
      const gw = Math.max(2, (gapX1Frac - gapX0Frac) * plotW);
      const gxEnd = gx + gw;
      const boxW = Math.min(370, Math.max(280, gw - 16));
      const boxX = gw >= 300 ? gx + 8 : Math.min(plotR - boxW - 8, gxEnd + 10);
      gapSvg = `
        <rect x="${gx.toFixed(1)}" y="${plotT}" width="${gw.toFixed(1)}" height="${plotH}" fill="#F4F5F7" />
        <rect x="${gx.toFixed(1)}" y="${plotT}" width="${gw.toFixed(1)}" height="${plotH}" fill="url(#gap-hatch)" />
        <line x1="${gxEnd.toFixed(1)}" y1="14" x2="${gxEnd.toFixed(1)}" y2="${plotB}" stroke="#5A5E66" stroke-width="1.2" stroke-dasharray="4 3" />
        <rect x="${boxX.toFixed(1)}" y="72" width="${boxW.toFixed(1)}" height="50" fill="#FDFCFA" fill-opacity="0.96" stroke="#D4D8DF" stroke-width="1" />
        <text x="${(boxX + 10).toFixed(1)}" y="93" class="svg-gap-title">${escapeHtml(gapTitleText)}</text>
        <text x="${(boxX + 10).toFixed(1)}" y="111" class="svg-gap-sub">source: Hyperliquid public API, fetched ${escapeHtml(fetchedLabel)}</text>
      `;
    } else if (!truncation?.isTruncated) {
      gapSvg = `
        <text x="${plotL + 8}" y="34" class="svg-annot">${escapeHtml(gapTitleText)} · source: Hyperliquid public API, fetched ${escapeHtml(fetchedLabel)}</text>
      `;
    }

    const barsSvg = dailyFills
      .map((d) => {
        const ms = Date.parse(`${d.date}T00:00:00Z`);
        if (!Number.isFinite(ms)) return "";
        const x = (plotL + toFrac(ms) * plotW).toFixed(1);
        const h = Math.max(3, plotB - yOf(d.count));
        const y = (plotB - h).toFixed(1);
        return `<rect x="${x}" y="${y}" width="2.8" height="${h.toFixed(1)}" fill="#1C4ED8" />`;
      })
      .join("");

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const xTicksSvg = isSpecificYear
      ? monthNames
          .map((m, idx) => {
            const x = (plotL + toFrac(Date.UTC(yrNum, idx, 1)) * plotW).toFixed(1);
            return `<text x="${x}" y="214">${m}</text>`;
          })
          .join("")
      : [0, 0.25, 0.5, 0.75, 1]
          .map((frac, idx) => {
            const ms = rangeStartMs + frac * totalSpanMs;
            const label = new Date(ms).toISOString().slice(0, 7);
            const x = (plotL + frac * plotW).toFixed(1);
            const anchor = idx === 4 ? "end" : idx === 0 ? "start" : "middle";
            return `<text x="${x}" y="214" text-anchor="${anchor}">${label}</text>`;
          })
          .join("");

    desktopSvg.innerHTML = `
      <defs>
        <pattern id="gap-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="8" stroke="#9BA1AA" stroke-width="1.4" />
        </pattern>
      </defs>
      ${gridLines}
      ${gapSvg}
      ${barsSvg}
      <text x="${plotR}" y="184" text-anchor="end" class="svg-scale-note">Square-root y-axis</text>
      <g class="svg-axis">${xTicksSvg}</g>
    `;
  }

  // Mobile SVG (358 x 148, 1:1 on 390px, >= 11px labels, 3 ticks Jan/May/Dec)
  {
    const plotL = 42;
    const plotR = 350;
    const plotW = plotR - plotL;
    const plotT = 14;
    const plotB = 120;
    const plotH = plotB - plotT;
    const yOf = (v) => plotB - plotH * Math.sqrt(Math.max(0, v) / yScaleMax);

    const gridLines = yTicks
      .map((t) => {
        const y = yOf(t).toFixed(1);
        const stroke = t === 0 ? "#BFC4CE" : "#E8EAEE";
        return `<line x1="${plotL}" y1="${y}" x2="${plotR}" y2="${y}" stroke="${stroke}" stroke-width="1" />
                <text x="${plotL - 6}" y="${(Number(y) + 4).toFixed(1)}" text-anchor="end" class="svg-axis">${escapeHtml(fmtCompactInt(t))}</text>`;
      })
      .join("");

    let gapSvg = "";
    if (gapX1Frac > gapX0Frac) {
      const gx = plotL + gapX0Frac * plotW;
      const gw = Math.max(2, (gapX1Frac - gapX0Frac) * plotW);
      const gxEnd = gx + gw;
      gapSvg = `
        <rect x="${gx.toFixed(1)}" y="${plotT}" width="${gw.toFixed(1)}" height="${plotH}" fill="#F4F5F7" />
        <rect x="${gx.toFixed(1)}" y="${plotT}" width="${gw.toFixed(1)}" height="${plotH}" fill="url(#gap-hatch-mobile)" />
        <line x1="${gxEnd.toFixed(1)}" y1="10" x2="${gxEnd.toFixed(1)}" y2="${plotB}" stroke="#5A5E66" stroke-width="1.2" stroke-dasharray="4 3" />
      `;
    }

    const barsSvg = dailyFills
      .map((d) => {
        const ms = Date.parse(`${d.date}T00:00:00Z`);
        if (!Number.isFinite(ms)) return "";
        const x = (plotL + toFrac(ms) * plotW).toFixed(1);
        const h = Math.max(3, plotB - yOf(d.count));
        const y = (plotB - h).toFixed(1);
        return `<rect x="${x}" y="${y}" width="2.2" height="${h.toFixed(1)}" fill="#1C4ED8" />`;
      })
      .join("");

    const xTicksSvg = isSpecificYear
      ? `
        <text x="${plotL}" y="138" text-anchor="start">Jan</text>
        <text x="${(plotL + toFrac(Date.UTC(yrNum, 4, 1)) * plotW).toFixed(1)}" y="138" text-anchor="middle">May</text>
        <text x="${plotR}" y="138" text-anchor="end">Dec</text>
      `
      : `
        <text x="${plotL}" y="138" text-anchor="start">${new Date(rangeStartMs).toISOString().slice(0, 7)}</text>
        <text x="${(plotL + plotW * 0.5).toFixed(1)}" y="138" text-anchor="middle">${new Date(rangeStartMs + totalSpanMs * 0.5).toISOString().slice(0, 7)}</text>
        <text x="${plotR}" y="138" text-anchor="end">${new Date(rangeEndMs).toISOString().slice(0, 7)}</text>
      `;

    mobileSvg.innerHTML = `
      <defs>
        <pattern id="gap-hatch-mobile" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="7" stroke="#9BA1AA" stroke-width="1.3" />
        </pattern>
      </defs>
      ${gridLines}
      ${gapSvg}
      ${barsSvg}
      <g class="svg-axis">${xTicksSvg}</g>
    `;
  }
}

function renderSummaryMetrics(summary) {
  const container = $("summary-metrics");
  if (!container) return;
  const dateRange =
    summary.dateRangeStartUtc && summary.dateRangeEndUtc
      ? `${summary.dateRangeStartUtc.slice(0, 10)} to ${summary.dateRangeEndUtc.slice(0, 10)}`
      : "No events in range";

  const cards = [
    {
      label: "Fills fetched",
      value: fmtInt(summary.fillCount),
      sub: `${fmtInt(summary.perpFillCount)} perp · ${fmtInt(summary.spotFillCount)} spot`
    },
    {
      label: "Funding & ledger rows",
      value: `${fmtInt(summary.fundingCount)} / ${fmtInt(summary.ledgerCount)}`,
      sub: dateRange
    },
    {
      label: "Closed realized PnL",
      value: fmtUsd(summary.totalClosedPnlUsdc),
      sub: `Volume ${fmtUsd(summary.totalVolumeUsd)}`
    },
    {
      label: "Net funding (USDC)",
      value: fmtUsd(summary.netFundingUsdc),
      sub: `+${fmtUsd(summary.totalFundingReceivedUsdc)} / -${fmtUsd(summary.totalFundingPaidUsdc)}`
    },
    {
      label: "Net fees (USDC)",
      value: fmtUsd(summary.netFeesUsdc),
      sub: `Paid ${fmtUsd(summary.totalFeesPaidUsdc)} · Rebates ${fmtUsd(summary.totalMakerRebatesUsdc)}`
    },
    {
      label: "Net realized (PnL - fees + funding)",
      value: fmtUsd(summary.netRealizedUsdc),
      sub: `Deposits ${fmtUsd(summary.totalDepositsUsdc)} · Withdrawals ${fmtUsd(summary.totalWithdrawalsUsdc)}`
    }
  ];

  container.innerHTML = cards
    .map(
      (c) => `
      <div class="metric-box">
        <div class="metric-label">${c.label}</div>
        <div class="metric-value">${c.value}</div>
        <div class="metric-sub">${c.sub}</div>
      </div>`
    )
    .join("");
}

function renderTruncationBanner(truncation, summary) {
  const el = $("truncation-banner");
  if (!el) return;
  el.className = "audit-line";

  if (truncation.isTruncated) {
    el.classList.add("status-warn");
    const gapStart =
      truncation.earliestAccountActivityUtc?.slice(0, 10) ||
      truncation.earliestFundingUtc?.slice(0, 10) ||
      truncation.earliestLedgerUtc?.slice(0, 10) ||
      "earlier history";
    const gapEnd = truncation.earliestFillUtc?.slice(0, 10) || "recent fills";
    el.textContent = `Fills truncated: Hyperliquid no longer returns ${gapStart} to ${gapEnd}.`;
  } else {
    const start =
      truncation.earliestFillUtc?.slice(0, 10) ||
      summary?.dateRangeStartUtc?.slice(0, 10) ||
      "n/a";
    const end = summary?.dateRangeEndUtc?.slice(0, 10) || "present";
    el.textContent = `Fills complete from ${start} to ${end}.`;
  }
}

const AWAKEN_REFERRAL_URL = "https://awaken.tax/signup?ref=rluas1e7";
const AWAKEN_REFERRAL_HTML =
  `Need an Awaken account? <a href="${AWAKEN_REFERRAL_URL}" target="_blank" rel="sponsored noopener" data-awaken-ref>Sign up for Awaken</a> (referral link: CipherHouse earns a commission on paid plans and you get $30 off Fish tier or above; exports work identically without it).`;

const FORMAT_IMPORT_HINTS = {
  koinly:
    "Koinly: create a custom Exchange wallet named Hyperliquid and import this file. Hyperunit 1:1 wrapped tokens (UBTC to BTC, etc.) are mapped with USD Net Worth populated.",
  awaken:
    `Awaken Perpetuals: import via General Perpetuals (not Hyperliquid), and upload the separate Awaken Transfers file for spot trades and transfers. ${AWAKEN_REFERRAL_HTML}`,
  awaken_standard:
    `Awaken Transfers (Standard): import via Hyperliquid CSV (or General Exchange/Blockchain CSV) alongside your Perpetuals file. ${AWAKEN_REFERRAL_HTML}`,
  cointracker:
    "CoinTracker: add wallet -> CSV (CSV-Only) and upload this 8-column file. Hyperunit 1:1 wrapped tokens (UBTC to BTC, etc.) are mapped for pricing.",
  generic:
    "Generic CSV: raw CPA/spreadsheet ledger preserving original Hyperliquid tickers, signed fees/rebates, split flip legs, and net USDC deltas."
};

function renderPreviewTable(format) {
  if (!state.previewData) return;
  const preview = state.previewData.previews[format];
  if (!preview) return;

  const metaEl = $("preview-row-meta");
  if (metaEl) {
    metaEl.textContent = `Showing ${preview.previewRowCount} of ${fmtInt(preview.totalRows)} rows`;
  }

  const hintEl = $("format-import-hint");
  if (hintEl) {
    hintEl.innerHTML = FORMAT_IMPORT_HINTS[format] || "";
  }

  const table = $("preview-table");
  if (!table) return;
  const thead = table.querySelector("thead");
  const tbody = table.querySelector("tbody");

  thead.innerHTML = `<tr>${preview.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr>`;
  if (preview.rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${preview.headers.length}" class="muted">No rows in this format for the selected tax year.</td></tr>`;
  } else {
    tbody.innerHTML = preview.rows
      .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`)
      .join("");
  }
}

function getSelectedChainConfig(chain = state.selectedPayChain) {
  const pricing = state.previewData?.pricing;
  const fromApi = pricing?.chains?.[chain];
  const fallback = DEFAULT_PAY_CHAINS[chain] || DEFAULT_PAY_CHAINS.base;
  if (fromApi) {
    return { ...fallback, ...fromApi };
  }
  if (chain === "base" && pricing) {
    return {
      ...fallback,
      chainLabel: pricing.chainLabel || fallback.chainLabel,
      network: pricing.network || fallback.network,
      asset: pricing.asset || fallback.asset,
      payTo: pricing.payTo || fallback.payTo,
      explorerBaseUrl: pricing.basescanBaseUrl || fallback.explorerBaseUrl
    };
  }
  return fallback;
}

function updatePayPanelPricing(pricing) {
  const chain = state.selectedPayChain === "arbitrum" ? "arbitrum" : "base";
  const cfg = getSelectedChainConfig(chain);

  const tabsEl = $("pay-chain-tabs");
  if (tabsEl) {
    tabsEl.querySelectorAll("[data-pay-chain]").forEach((btn) => {
      const isSelected = btn.getAttribute("data-pay-chain") === chain;
      btn.classList.toggle("active", isSelected);
      btn.setAttribute("aria-checked", isSelected ? "true" : "false");
    });
  }

  const gasEl = $("pay-gas-notes");
  if (gasEl) {
    if (chain === "base") {
      gasEl.innerHTML =
        `<p class="pay-gas-line">Sending by hand: a small gas fee in ETH on Base.</p>` +
        `<p class="pay-gas-line">Paying from an x402 client: no ETH needed, you only sign (via /api/export for agents and x402 clients).</p>`;
    } else {
      gasEl.innerHTML =
        `<p class="pay-gas-line">Sending by hand: a small gas fee in ETH on Arbitrum One.</p>`;
    }
  }

  const step1El = $("pay-step-1-head");
  const netEl = $("pay-network-label");
  const toEl = $("pay-to-addr");
  const assetEl = $("pay-asset-addr");
  const optADesc = $("pay-option-a-desc");
  const optBDesc = $("pay-option-b-desc");
  const txInput = $("tx-hash-input");

  const displayName = chain === "arbitrum" ? "Arbitrum One" : (pricing?.isTestnet ? cfg.chainLabel : "Base");
  if (step1El) step1El.textContent = `Send exactly 5.00 USDC on ${displayName}`;
  if (netEl) netEl.textContent = `${cfg.chainLabel} (${cfg.network})`;
  if (toEl) toEl.textContent = cfg.payTo;
  if (assetEl) assetEl.textContent = cfg.asset;
  if (optADesc) {
    optADesc.textContent = `Enter the wallet address that sent 5.00 USDC on ${displayName} (detected within 60 minutes, no memo needed).`;
  }
  if (optBDesc) {
    optBDesc.textContent = `Paste a confirmed ${displayName} transaction hash to unlock all 5 full CSV files immediately.`;
  }
  if (txInput) {
    txInput.placeholder = chain === "arbitrum" ? "0x... Arbitrum tx hash" : "0x... Base tx hash";
  }
}

async function runPreview(address, year) {
  const btn = $("preview-btn");
  const errEl = $("preview-error");
  hideEl(errEl);
  btn.disabled = true;
  btn.textContent = "Fetching Hyperliquid...";

  try {
    const res = await fetch(
      `/api/preview?address=${encodeURIComponent(address)}&year=${encodeURIComponent(year)}`
    );
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || data.detail || `Request failed (${res.status})`);
    }

    state.previewData = data;
    state.unlockedBundle = null;
    hideEl($("empty-sample"));
    hideEl($("unlocked-downloads"));
    hideEl($("pay-status-banner"));
    hideEl($("pay-step-panel"));

    const outcome = decidePreviewOutcome(data.address || address);
    applySampleBannerState($("sample-banner"), outcome.showSampleBanner);
    if (outcome.trackOwnWalletPreview) {
      trackMetricEvent("own_wallet_preview");
    }

    renderTimelineCharts(data);
    renderTruncationBanner(data.truncation, data.summary);
    renderSummaryMetrics(data.summary);
    renderPreviewTable(state.activeFormat);
    updatePayPanelPricing(data.pricing);

    $("preview-results").classList.remove("hidden");
  } catch (err) {
    showError(errEl, err instanceof Error ? err.message : String(err));
    if (!state.previewData) {
      applySampleBannerState($("sample-banner"), true);
    }
  } finally {
    btn.disabled = false;
    btn.textContent = "Run free preview";
  }
}

async function fetchPaidBundle(paymentHeaderValue, chain = state.selectedPayChain) {
  if (!state.previewData) return;
  const cfg = getSelectedChainConfig(chain);
  const statusEl = $("pay-status-banner");
  statusEl.className = "status-line";
  statusEl.textContent = `Verifying ${cfg.chainLabel} USDC payment and generating all 5 full CSV files...`;
  statusEl.classList.remove("hidden");

  const { address, year } = state.previewData;
  try {
    const res = await fetch(
      `/api/export?address=${encodeURIComponent(address)}&year=${encodeURIComponent(year)}&format=all&chain=${encodeURIComponent(cfg.chain)}`,
      {
        headers: {
          "X-PAYMENT": paymentHeaderValue
        }
      }
    );
    const data = await res.json();
    if (!res.ok) {
      statusEl.className = "status-line status-error";
      statusEl.textContent = data.error || data.reason || `Payment verification failed (HTTP ${res.status})`;
      return;
    }

    state.unlockedBundle = data;
    hideEl(statusEl);

    const explorerBase = cfg.explorerBaseUrl || state.previewData.pricing?.basescanBaseUrl || "https://basescan.org";
    const txHash = data.payment?.txHash || "";
    const txLink = txHash
      ? `<a class="mono" href="${explorerBase}/tx/${txHash}" target="_blank" rel="noopener noreferrer">${txHash.slice(0, 14)}...${txHash.slice(-8)}</a>`
      : "confirmed";

    $("unlocked-receipt-banner").innerHTML =
      `Payment confirmed on ${escapeHtml(cfg.chainLabel)} (${txLink}). All 5 full CSV files are ready below. For Awaken, import Awaken Perpetuals via General Perpetuals and Awaken Transfers via Hyperliquid CSV.`;

    const labels = {
      koinly: "Download Koinly Universal CSV",
      awaken: "Download Awaken Perpetuals CSV",
      awaken_standard: "Download Awaken Transfers CSV",
      cointracker: "Download CoinTracker CSV",
      generic: "Download Generic CSV"
    };

    const grid = $("full-download-buttons");
    grid.innerHTML = Object.entries(data.files)
      .map(
        ([fmt, file]) => `
        <button type="button" class="btn btn-primary" data-download-full="${fmt}">
          ${labels[fmt] || fmt} (${fmtInt(file.rowCount)} rows)
        </button>`
      )
      .join("");

    grid.querySelectorAll("[data-download-full]").forEach((b) => {
      b.addEventListener("click", () => {
        const fmt = b.getAttribute("data-download-full");
        const f = state.unlockedBundle?.files?.[fmt];
        if (f) downloadTextFile(f.filename, f.csv);
      });
    });

    const unlockedEl = $("unlocked-downloads");
    let refEl = $("awaken-export-referral");
    if (!refEl) {
      refEl = document.createElement("p");
      refEl.id = "awaken-export-referral";
      refEl.className = "hint-line";
      refEl.style.marginTop = "12px";
      unlockedEl.appendChild(refEl);
    }
    refEl.innerHTML = AWAKEN_REFERRAL_HTML;

    unlockedEl.classList.remove("hidden");
  } catch (err) {
    statusEl.className = "status-line status-error";
    statusEl.textContent = err instanceof Error ? err.message : String(err);
  }
}

/* ===========================
   MODULE 2: 1099-DA DIFF TOOL
   =========================== */

const SAMPLE_1099DA_CSV = `1a Code,1b Name of Digital Asset,1c Number of Units,1d Date Acquired,1e Date Sold,1f Proceeds,1g Cost or Other Basis,9 Noncovered Security,11a Optional Reporting
BTC,Bitcoin (BTC),0.5,2026-01-10,2026-03-02,$45000.00,$40000.00,false,
ETH,Ethereum (ETH),2.0,,2026-04-15,$6000.00,,true,
USDC,USD Coin,15000,,Various,$15000.00,,true,Qualifying Stablecoin
SOL,Solana,10,2026-02-01,2026-05-20,$1800.00,$1500.00,false,`;

const SAMPLE_TAXAPP_CSV = `Description of Property,Date Acquired,Date Sold,Proceeds (USD),Cost Basis (USD)
0.5 BTC,01/10/2026,03/01/2026,45000.00,40000.00
2.0 ETH,05/01/2024,04/15/2026,5985.00,4200.00
5000 USDC,01/01/2026,02/01/2026,5000.00,5000.00
10000 USDC,02/01/2026,03/01/2026,10000.00,10000.00
100 HYPE,01/05/2026,06/01/2026,2500.00,1800.00`;

const DIFF_FLAG_LABELS = {
  box9_noncovered_zero_basis: "Basis missing on 1099-DA",
  orphan_1099da_disposal: "Sale on 1099-DA missing from tax-app CSV",
  fee_spread_proceeds_delta: "Proceeds mismatch",
  stablecoin_aggregate_gap: "Stablecoin aggregate mismatch"
};

function renderDiffReport(report) {
  state.diffReport = report;
  const t = report.totals;

  $("diff-summary-metrics").innerHTML = [
    { label: "1099-DA total proceeds", value: fmtUsd(t.proceeds1099Da), sub: `${t.lots1099Da} rows` },
    { label: "Tax-app total proceeds", value: fmtUsd(t.proceedsTaxApp), sub: `${t.lotsTaxApp} rows` },
    { label: "Proceeds delta", value: fmtUsd(t.proceedsDelta), sub: `Basis delta ${fmtUsd(t.basisDelta)}` },
    { label: "Matched lots", value: fmtInt(t.matchedLots), sub: "Asset + date (±1d) + qty (±0.1%)" },
    { label: "Orphan 1099-DA sales", value: fmtInt(t.orphan1099DaCount), sub: "CPA review recommended" },
    { label: "Total flags", value: fmtInt(report.flags.length), sub: `${t.flagCounts.high} high · ${t.flagCounts.warning} warn · ${t.flagCounts.info} info` }
  ]
    .map(
      (c) => `
      <div class="metric-box">
        <div class="metric-label">${c.label}</div>
        <div class="metric-value">${c.value}</div>
        <div class="metric-sub">${c.sub}</div>
      </div>`
    )
    .join("");

  const flagsEl = $("diff-flags-list");
  if (report.flags.length === 0) {
    flagsEl.innerHTML = `<li>No discrepancies flagged between these two files.</li>`;
  } else {
    flagsEl.innerHTML = report.flags
      .map((f) => {
        const cls = f.severity === "high" ? "flag-high" : f.severity === "warning" ? "flag-warning" : "flag-info";
        const label = DIFF_FLAG_LABELS[f.code] || f.code.replace(/_/g, " ");
        return `<li><span class="flag-label ${cls}">${escapeHtml(label)}</span> <span class="muted">${escapeHtml(f.code)}</span> — ${escapeHtml(f.message)}</li>`;
      })
      .join("");
  }

  const tbody = $("diff-asset-table").querySelector("tbody");
  tbody.innerHTML = report.byAsset
    .map(
      (a) => `
      <tr>
        <td>${escapeHtml(a.asset)}${a.isStablecoin ? " (stable)" : ""}</td>
        <td>${a.lots1099Da}</td>
        <td>${a.lotsTaxApp}</td>
        <td>${a.noncoveredLots1099Da}</td>
        <td>${fmtUsd(a.proceeds1099Da)}</td>
        <td>${fmtUsd(a.proceedsTaxApp)}</td>
        <td>${fmtUsd(a.proceedsDelta)}</td>
        <td>${fmtUsd(a.basis1099Da)}</td>
        <td>${fmtUsd(a.basisTaxApp)}</td>
      </tr>`
    )
    .join("");

  $("diff-results").classList.remove("hidden");
  $("download-diff-json-btn").classList.remove("hidden");
}

/* ===========================
   WIRE UP EVENTS (PAGE-AWARE)
   =========================== */

const previewForm = $("preview-form");
if (previewForm) {
  $("sample-banner-cta")?.addEventListener("click", () => {
    const addrInput = $("hl-address");
    if (!addrInput) return;
    addrInput.scrollIntoView({ behavior: "smooth", block: "center" });
    addrInput.focus({ preventScroll: true });
    if (addrInput.value) {
      addrInput.select();
    }
  });

  previewForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const address = $("hl-address").value.trim();
    const year = $("hl-year").value;
    if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
      showError($("preview-error"), "Enter a valid 42-character Hyperliquid 0x wallet address.");
      return;
    }
    runPreview(address, year);
  });

  document.querySelectorAll("[data-example-addr]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const addr = btn.getAttribute("data-example-addr");
      const yr = btn.getAttribute("data-example-year");
      $("hl-address").value = addr;
      $("hl-year").value = yr;
      runPreview(addr, yr);
    });
  });

  $("format-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-format]");
    if (!btn) return;
    state.activeFormat = btn.getAttribute("data-format");
    $("format-tabs").querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    renderPreviewTable(state.activeFormat);
  });

  $("download-preview-btn").addEventListener("click", () => {
    if (!state.previewData) return;
    const p = state.previewData.previews[state.activeFormat];
    if (!p) return;
    const shortAddr = state.previewData.address.slice(0, 10);
    downloadTextFile(
      `cipherhouse-preview-${shortAddr}-${state.previewData.year}-${state.activeFormat}.csv`,
      p.previewCsv
    );
  });

  document.querySelectorAll("[data-copy-target]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const targetId = btn.getAttribute("data-copy-target");
      const val = $(targetId)?.textContent?.trim();
      if (!val) return;
      try {
        await navigator.clipboard.writeText(val);
        btn.textContent = "Copied";
        setTimeout(() => {
          btn.textContent = "Copy";
        }, 1500);
      } catch {
        // Clipboard unavailable
      }
    });
  });

  $("open-pay-step-btn").addEventListener("click", () => {
    $("pay-step-panel").classList.remove("hidden");
    updatePayPanelPricing(state.previewData?.pricing);
    if (!state.payStepTracked) {
      state.payStepTracked = true;
      trackMetricEvent("pay_step_view");
    }
  });

  $("pay-chain-tabs")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pay-chain]");
    if (!btn) return;
    const nextChain = btn.getAttribute("data-pay-chain");
    if (nextChain !== "base" && nextChain !== "arbitrum") return;
    state.selectedPayChain = nextChain;
    updatePayPanelPricing(state.previewData?.pricing);
    hideEl($("pay-status-banner"));
    if (nextChain === "arbitrum" && !state.preferArbitrumTracked) {
      state.preferArbitrumTracked = true;
      trackMetricEvent("prefer_arbitrum_usdc");
    }
  });

  $("prefer-card-btn")?.addEventListener("click", () => {
    $("prefer-card-reply")?.classList.remove("hidden");
    if (!state.preferCardTracked) {
      state.preferCardTracked = true;
      trackMetricEvent("prefer_card_fiat");
    }
  });

  $("check-payer-btn").addEventListener("click", async () => {
    const payer = $("payer-address-input").value.trim();
    const statusEl = $("pay-status-banner");
    const cfg = getSelectedChainConfig(state.selectedPayChain);
    if (!/^0x[0-9a-fA-F]{40}$/.test(payer)) {
      statusEl.className = "status-line status-error";
      statusEl.textContent = "Enter a valid 42-character sending 0x wallet address.";
      statusEl.classList.remove("hidden");
      return;
    }

    statusEl.className = "status-line";
    statusEl.textContent = `Checking ${cfg.chainLabel} RPC for a confirmed 5.00 USDC transfer from your wallet...`;
    statusEl.classList.remove("hidden");

    try {
      const res = await fetch(
        `/api/payment/check?payer=${encodeURIComponent(payer)}&chain=${encodeURIComponent(cfg.chain)}`
      );
      const data = await res.json();
      if (!res.ok || !data.found) {
        statusEl.className = "status-line status-warn";
        statusEl.textContent = data.reason || data.error || "No matching 5.00 USDC transfer found yet.";
        return;
      }
      const headerPrefix = cfg.chain === "arbitrum" ? "arbitrum:tx:" : "tx:";
      await fetchPaidBundle(`${headerPrefix}${data.txHash}`, cfg.chain);
    } catch (err) {
      statusEl.className = "status-line status-error";
      statusEl.textContent = err instanceof Error ? err.message : String(err);
    }
  });

  $("verify-tx-btn").addEventListener("click", async () => {
    const txHash = $("tx-hash-input").value.trim();
    const statusEl = $("pay-status-banner");
    const cfg = getSelectedChainConfig(state.selectedPayChain);
    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
      statusEl.className = "status-line status-error";
      statusEl.textContent = `Enter a valid 66-character ${cfg.chainLabel} transaction hash (0x...).`;
      statusEl.classList.remove("hidden");
      return;
    }
    const headerPrefix = cfg.chain === "arbitrum" ? "arbitrum:tx:" : "tx:";
    await fetchPaidBundle(`${headerPrefix}${txHash}`, cfg.chain);
  });

  const initialIntent = getInitialPreviewIntent(window.location.search, $("hl-year")?.value || "2026");
  if ($("hl-year")) {
    $("hl-year").value = initialIntent.year;
  }
  if (initialIntent.address && $("hl-address")) {
    $("hl-address").value = initialIntent.address;
  }
  applySampleBannerState($("sample-banner"), initialIntent.showSampleBanner);
  if (initialIntent.shouldTrackSampleView) {
    trackSampleViewOnce({
      storage: window.sessionStorage,
      stateObj: state,
      trackFn: trackMetricEvent
    });
  }
  if (initialIntent.error) {
    showError($("preview-error"), initialIntent.error);
  } else if (initialIntent.shouldRunPreview) {
    runPreview(initialIntent.address, initialIntent.year);
  }
}

const runDiffBtn = $("run-diff-btn");
if (runDiffBtn) {
  $("file-1099da").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    state.csv1099DaText = await f.text();
    state.diffUploadedOwnCsv = true;
    const nameEl = $("file-1099da-name");
    if (nameEl) nameEl.textContent = f.name;
    $("diff-file-status").textContent = `Loaded 1099-DA: ${f.name}`;
  });

  $("file-taxapp").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    state.csvTaxAppText = await f.text();
    state.diffUploadedOwnCsv = true;
    const nameEl = $("file-taxapp-name");
    if (nameEl) nameEl.textContent = f.name;
    $("diff-file-status").textContent = `Loaded tax-app CSV: ${f.name}`;
  });

  $("load-sample-diff-btn").addEventListener("click", () => {
    state.csv1099DaText = SAMPLE_1099DA_CSV;
    state.csvTaxAppText = SAMPLE_TAXAPP_CSV;
    state.diffUploadedOwnCsv = false;
    const n1 = $("file-1099da-name");
    const n2 = $("file-taxapp-name");
    if (n1) n1.textContent = "sample-2026-1099da.csv";
    if (n2) n2.textContent = "sample-taxapp-8949.csv";
    $("diff-file-status").textContent = "Loaded built-in 2026 sample pair (4 broker lots vs 5 tax-app lots).";
    hideEl($("diff-error"));
    const report = reconcile1099DaDiff(state.csv1099DaText, state.csvTaxAppText);
    renderDiffReport(report);
    trackMetricEvent("diff_runs");
  });

  runDiffBtn.addEventListener("click", () => {
    const errEl = $("diff-error");
    hideEl(errEl);
    if (!state.csv1099DaText.trim() || !state.csvTaxAppText.trim()) {
      showError(errEl, "Select both CSV files (or click Load sample CSV pair to test).");
      return;
    }
    try {
      const report = reconcile1099DaDiff(state.csv1099DaText, state.csvTaxAppText);
      renderDiffReport(report);
      trackMetricEvent("diff_runs");
      if (state.diffUploadedOwnCsv) {
        trackMetricEvent("own_wallet_preview");
      }
    } catch (err) {
      showError(errEl, err instanceof Error ? err.message : String(err));
    }
  });

  $("download-diff-json-btn").addEventListener("click", () => {
    if (!state.diffReport) return;
    downloadTextFile(
      "cipherhouse-1099da-diff-report.json",
      JSON.stringify(state.diffReport, null, 2),
      "application/json;charset=utf-8"
    );
  });
}
