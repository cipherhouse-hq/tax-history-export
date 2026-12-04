import { reconcile1099DaDiff } from "./diff-1099da.mjs";

const state = {
  previewData: null,
  activeFormat: "koinly",
  payStepTracked: false,
  unlockedBundle: null,
  diffReport: null,
  csv1099DaText: "",
  csvTaxAppText: ""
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
  el.textContent = msg;
  el.classList.remove("hidden");
}

function hideEl(el) {
  el.classList.add("hidden");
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

function renderSummaryMetrics(summary) {
  const container = $("summary-metrics");
  const dateRange =
    summary.dateRangeStartUtc && summary.dateRangeEndUtc
      ? `${summary.dateRangeStartUtc.slice(0, 10)} → ${summary.dateRangeEndUtc.slice(0, 10)}`
      : "No events in range";

  const cards = [
    {
      label: "Fills Fetched",
      value: fmtInt(summary.fillCount),
      sub: `${fmtInt(summary.perpFillCount)} perp · ${fmtInt(summary.spotFillCount)} spot`
    },
    {
      label: "Funding & Ledger Rows",
      value: `${fmtInt(summary.fundingCount)} / ${fmtInt(summary.ledgerCount)}`,
      sub: `Range: ${dateRange}`
    },
    {
      label: "Closed Realized PnL",
      value: fmtUsd(summary.totalClosedPnlUsdc),
      sub: `Volume: ${fmtUsd(summary.totalVolumeUsd)}`
    },
    {
      label: "Net Funding (USDC)",
      value: fmtUsd(summary.netFundingUsdc),
      sub: `+${fmtUsd(summary.totalFundingReceivedUsdc)} / -${fmtUsd(summary.totalFundingPaidUsdc)}`
    },
    {
      label: "Net Fees (USDC)",
      value: fmtUsd(summary.netFeesUsdc),
      sub: `Paid ${fmtUsd(summary.totalFeesPaidUsdc)} · Rebates ${fmtUsd(summary.totalMakerRebatesUsdc)}`
    },
    {
      label: "Net Realized (PnL - Fees + Funding)",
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

function renderTruncationBanner(truncation) {
  const banner = $("truncation-banner");
  banner.className = "banner";
  if (truncation.isTruncated) {
    banner.classList.add("banner-warn");
    banner.innerHTML = `
      <strong>Truncation Warning — Incomplete Public Fill History</strong>
      ${truncation.warningMessage}
      <div class="mono" style="margin-top:6px;font-size:12.5px;">
        Earliest available fill: ${truncation.earliestFillUtc?.slice(0, 10) || "none"} ·
        Earliest funding: ${truncation.earliestFundingUtc?.slice(0, 10) || "none"} ·
        Earliest ledger: ${truncation.earliestLedgerUtc?.slice(0, 10) || "none"}
      </div>
    `;
  } else {
    banner.classList.add("banner-ok");
    banner.innerHTML = `
      <strong>Truncation Audit Passed — Complete Public Fill History</strong>
      No missing fill gap detected between your earliest funding/ledger entry (${truncation.earliestAccountActivityUtc?.slice(0, 10) || "n/a"}) and your earliest available fill (${truncation.earliestFillUtc?.slice(0, 10) || "n/a"}).
    `;
  }
}

const AWAKEN_REFERRAL_URL = "https://awaken.tax/signup?ref=rluas1e7";
const AWAKEN_REFERRAL_HTML =
  `Need an Awaken account? <a href="${AWAKEN_REFERRAL_URL}" target="_blank" rel="sponsored noopener" data-awaken-ref>Sign up for Awaken</a>. Referral link: if you sign up for a paid Awaken plan through it, CipherHouse earns a commission and you get $30 off (Fish tier or above). Our export works the same with or without it.`;

const FORMAT_IMPORT_HINTS = {
  koinly:
    "<strong>Koinly import path:</strong> Create a custom Exchange wallet named Hyperliquid → Import from file. Hyperunit 1:1 wrapped tokens (e.g. UBTC → BTC) are mapped with Hyperliquid USD Net Worth populated.",
  awaken:
    `<strong>Awaken Perpetuals import path:</strong> Import this file via <strong>General Perpetuals</strong> (not "Hyperliquid"). Upload the separate <strong>Awaken Transfers</strong> file below for spot trades and ledger transfers. ${AWAKEN_REFERRAL_HTML}`,
  awaken_standard:
    `<strong>Awaken Transfers (Standard) import path:</strong> Import this second file via <strong>Hyperliquid CSV</strong> (or General Exchange/Blockchain CSV) so spot trades, deposits, withdrawals, and transfers are recorded alongside your perpetuals. ${AWAKEN_REFERRAL_HTML}`,
  cointracker:
    "<strong>CoinTracker import path:</strong> Add wallet → CSV (CSV-Only) and upload this 8-column file. Hyperunit 1:1 wrapped tokens (e.g. UBTC → BTC) are mapped so CoinTracker prices them accurately.",
  generic:
    "<strong>Generic Audit CSV:</strong> Raw CPA/spreadsheet ledger preserving original Hyperliquid tickers (e.g. UBTC), signed fees/rebates, split flip legs, and exact net USDC deltas."
};

function renderPreviewTable(format) {
  if (!state.previewData) return;
  const preview = state.previewData.previews[format];
  if (!preview) return;

  $("preview-row-meta").textContent = `Showing ${preview.previewRowCount} of ${fmtInt(preview.totalRows)} rows`;
  const hintEl = $("format-import-hint");
  if (hintEl) {
    hintEl.innerHTML = FORMAT_IMPORT_HINTS[format] || "";
  }

  const table = $("preview-table");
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

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function updatePayPanelPricing(pricing) {
  if (!pricing) return;
  $("pay-network-label").textContent = `${pricing.chainLabel} (${pricing.network})`;
  $("pay-to-addr").textContent = pricing.payTo;
  $("pay-asset-addr").textContent = pricing.asset;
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
    hideEl($("unlocked-downloads"));
    hideEl($("pay-status-banner"));

    renderTruncationBanner(data.truncation);
    renderSummaryMetrics(data.summary);
    renderPreviewTable(state.activeFormat);
    updatePayPanelPricing(data.pricing);

    $("preview-results").classList.remove("hidden");
  } catch (err) {
    showError(errEl, err instanceof Error ? err.message : String(err));
  } finally {
    btn.disabled = false;
    btn.textContent = "Run Free Preview";
  }
}

async function fetchPaidBundle(paymentHeaderValue) {
  if (!state.previewData) return;
  const statusEl = $("pay-status-banner");
  statusEl.className = "banner banner-info";
  statusEl.textContent = "Verifying Base USDC payment and generating all 5 full CSV files...";
  statusEl.classList.remove("hidden");

  const { address, year } = state.previewData;
  try {
    const res = await fetch(
      `/api/export?address=${encodeURIComponent(address)}&year=${encodeURIComponent(year)}&format=all`,
      {
        headers: {
          "X-PAYMENT": paymentHeaderValue
        }
      }
    );
    const data = await res.json();
    if (!res.ok) {
      statusEl.className = "banner banner-error";
      statusEl.textContent = data.error || data.reason || `Payment verification failed (HTTP ${res.status})`;
      return;
    }

    state.unlockedBundle = data;
    hideEl(statusEl);

    const basescan = state.previewData.pricing?.basescanBaseUrl || "https://basescan.org";
    const txHash = data.payment?.txHash || "";
    const txLink = txHash
      ? `<a href="${basescan}/tx/${txHash}" target="_blank" rel="noopener noreferrer">${txHash.slice(0, 14)}...${txHash.slice(-8)}</a>`
      : "confirmed";

    $("unlocked-receipt-banner").innerHTML = `
      <strong>Payment Confirmed — All 5 Full CSV Files Ready</strong>
      Verified 5.00 USDC payment (${txLink}). For Awaken, import <strong>Awaken Perpetuals</strong> via "General Perpetuals" and <strong>Awaken Transfers</strong> via "Hyperliquid CSV".
    `;

    const labels = {
      koinly: "Download Koinly Universal CSV",
      awaken: "Download Awaken Perpetuals CSV (General Perpetuals)",
      awaken_standard: "Download Awaken Transfers CSV (Standard / Hyperliquid)",
      cointracker: "Download CoinTracker CSV",
      generic: "Download Generic Audit CSV"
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
      refEl.style.margin = "12px 0 0";
      refEl.style.fontSize = "14px";
      unlockedEl.appendChild(refEl);
    }
    refEl.innerHTML = AWAKEN_REFERRAL_HTML;

    unlockedEl.classList.remove("hidden");
  } catch (err) {
    statusEl.className = "banner banner-error";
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

function renderDiffReport(report) {
  state.diffReport = report;
  const t = report.totals;

  $("diff-summary-metrics").innerHTML = [
    { label: "1099-DA Total Proceeds", value: fmtUsd(t.proceeds1099Da), sub: `${t.lots1099Da} rows` },
    { label: "Tax-App Total Proceeds", value: fmtUsd(t.proceedsTaxApp), sub: `${t.lotsTaxApp} rows` },
    { label: "Proceeds Delta", value: fmtUsd(t.proceedsDelta), sub: `Basis delta: ${fmtUsd(t.basisDelta)}` },
    { label: "Matched Lots", value: fmtInt(t.matchedLots), sub: "Asset + Date (±1d) + Qty (±0.1%)" },
    { label: "Orphan 1099-DA Sales", value: fmtInt(t.orphan1099DaCount), sub: "High-priority CPA review" },
    { label: "Total Flags", value: fmtInt(report.flags.length), sub: `${t.flagCounts.high} high · ${t.flagCounts.warning} warn · ${t.flagCounts.info} info` }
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
    flagsEl.innerHTML = `<div class="banner banner-ok" style="margin-top:0;">No discrepancies flagged between these two files.</div>`;
  } else {
    flagsEl.innerHTML = report.flags
      .map((f) => {
        const cls = f.severity === "high" ? "flag-high" : f.severity === "warning" ? "flag-warning" : "flag-info";
        return `<div class="flag-item ${cls}"><strong>[${f.severity.toUpperCase()} · ${escapeHtml(f.code)}]</strong> ${escapeHtml(f.message)}</div>`;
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
   WIRE UP EVENTS
   =========================== */

$("preview-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const address = $("hl-address").value.trim();
  const year = $("hl-year").value;
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
    showError($("preview-error"), "Please enter a valid 42-character Hyperliquid 0x wallet address.");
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

$("open-pay-step-btn").addEventListener("click", () => {
  $("pay-step-panel").classList.remove("hidden");
  if (!state.payStepTracked) {
    state.payStepTracked = true;
    trackMetricEvent("pay_step_view");
  }
});

$("check-payer-btn").addEventListener("click", async () => {
  const payer = $("payer-address-input").value.trim();
  const statusEl = $("pay-status-banner");
  if (!/^0x[0-9a-fA-F]{40}$/.test(payer)) {
    statusEl.className = "banner banner-error";
    statusEl.textContent = "Enter a valid 42-character sending 0x wallet address.";
    statusEl.classList.remove("hidden");
    return;
  }

  statusEl.className = "banner banner-info";
  statusEl.textContent = "Checking Base RPC for a confirmed 5.00 USDC transfer from your wallet...";
  statusEl.classList.remove("hidden");

  try {
    const res = await fetch(`/api/payment/check?payer=${encodeURIComponent(payer)}`);
    const data = await res.json();
    if (!res.ok || !data.found) {
      statusEl.className = "banner banner-warn";
      statusEl.textContent = data.reason || data.error || "No matching 5.00 USDC transfer found yet.";
      return;
    }
    await fetchPaidBundle(`tx:${data.txHash}`);
  } catch (err) {
    statusEl.className = "banner banner-error";
    statusEl.textContent = err instanceof Error ? err.message : String(err);
  }
});

$("verify-tx-btn").addEventListener("click", async () => {
  const txHash = $("tx-hash-input").value.trim();
  const statusEl = $("pay-status-banner");
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    statusEl.className = "banner banner-error";
    statusEl.textContent = "Enter a valid 66-character Base transaction hash (0x...).";
    statusEl.classList.remove("hidden");
    return;
  }
  await fetchPaidBundle(`tx:${txHash}`);
});

$("file-1099da").addEventListener("change", async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  state.csv1099DaText = await f.text();
  const nameEl = $("file-1099da-name");
  if (nameEl) nameEl.textContent = f.name;
  $("diff-file-status").textContent = `Loaded 1099-DA: ${f.name}`;
});

$("file-taxapp").addEventListener("change", async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  state.csvTaxAppText = await f.text();
  const nameEl = $("file-taxapp-name");
  if (nameEl) nameEl.textContent = f.name;
  $("diff-file-status").textContent = `Loaded Tax-App CSV: ${f.name}`;
});

$("load-sample-diff-btn").addEventListener("click", () => {
  state.csv1099DaText = SAMPLE_1099DA_CSV;
  state.csvTaxAppText = SAMPLE_TAXAPP_CSV;
  const n1 = $("file-1099da-name");
  const n2 = $("file-taxapp-name");
  if (n1) n1.textContent = "sample-2026-1099da.csv";
  if (n2) n2.textContent = "sample-taxapp-8949.csv";
  $("diff-file-status").textContent = "Loaded built-in 2026 sample pair (4 broker lots vs 5 tax-app lots).";
  const errEl = $("diff-error");
  hideEl(errEl);
  const report = reconcile1099DaDiff(state.csv1099DaText, state.csvTaxAppText);
  renderDiffReport(report);
  trackMetricEvent("diff_runs");
});

$("run-diff-btn").addEventListener("click", () => {
  const errEl = $("diff-error");
  hideEl(errEl);
  if (!state.csv1099DaText.trim() || !state.csvTaxAppText.trim()) {
    showError(errEl, "Please select both CSV files (or click 'Load Sample CSV Pair' to test).");
    return;
  }
  try {
    const report = reconcile1099DaDiff(state.csv1099DaText, state.csvTaxAppText);
    renderDiffReport(report);
    trackMetricEvent("diff_runs");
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
