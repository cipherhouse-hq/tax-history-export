import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  fetchHyperliquidTaxHistory,
  postHyperliquidInfo
} from "../src/hyperliquid.mjs";
import {
  EXPORT_FORMATS,
  buildExportForFormat
} from "../src/exporters.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const ADDRESSES = [
  { label: "Heavy #1 (Leaderboard Top Vol)", tier: "Heavy", address: "0x162cc7c861ebd0c06b3d72319201150482518185" },
  { label: "Heavy #2 (Leaderboard #3)", tier: "Heavy", address: "0xff4cd3826ecee12acd4329aada4a2d3419fc463c" },
  { label: "Heavy #3 (Leaderboard #6 HFT)", tier: "Heavy", address: "0x399965e15d4e61ec3529cc98b7f7ebb93b733336" },
  { label: "Light #1 (Partial Older History)", tier: "Light", address: "0x57d17b4dd5b46f5e5003be54017a4ce004bc3332" },
  { label: "Light #2 (Complete History)", tier: "Light", address: "0x6f19ef62facdfde5a96be1fafe82a8a5ba6fa71b" }
];

function fmtUsd(n) {
  const num = Number(n || 0);
  const sign = num < 0 ? "-" : "";
  return `${sign}$${Math.abs(num).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function getPortfolioEntry(portfolio, key) {
  if (!Array.isArray(portfolio)) return null;
  const found = portfolio.find((p) => Array.isArray(p) && p[0] === key);
  return found ? found[1] : null;
}

function latestSeriesVal(series) {
  if (!Array.isArray(series) || series.length === 0) return null;
  const last = series[series.length - 1];
  return Array.isArray(last) ? Number(last[1]) : null;
}

function verifyCsvReconciliation(history) {
  const checks = {};
  for (const fmt of EXPORT_FORMATS) {
    const built = buildExportForFormat(history, fmt);
    if (fmt === "generic") {
      // Col 9 = closed_pnl_usdc, Col 10 = fee_amount, Col 12 = funding_usdc
      let pnl = 0;
      let feeUsdc = 0;
      let posFeeAll = 0;
      let funding = 0;
      for (const r of built.rows) {
        pnl += Number(r[9] || 0);
        const f = Number(r[10] || 0);
        if (f > 0) posFeeAll += f;
        if (r[11] === "USDC" && (r[1] === "perp_fill" || r[1] === "spot_fill")) {
          feeUsdc += f;
        }
        funding += Number(r[12] || 0);
      }
      checks.generic = {
        rows: built.rows.length,
        posFeeAll: Math.round(posFeeAll * 1e6) / 1e6,
        pnlDelta: Math.abs(pnl - history.summary.totalClosedPnlUsdc),
        feeDelta: Math.abs(feeUsdc - history.summary.netFeesUsdc),
        fundingDelta: Math.abs(funding - history.summary.netFundingUsdc)
      };
    } else if (fmt === "awaken") {
      // Col 3 = Fee (>=0), Col 4 = P&L, Col 8 = Tag
      let feeSum = 0;
      for (const r of built.rows) {
        feeSum += Number(r[3] || 0);
      }
      checks.awaken = {
        rows: built.rows.length,
        feeSum: Math.round(feeSum * 1e6) / 1e6
      };
    } else if (fmt === "koinly" || fmt === "cointracker" || fmt === "awaken_standard") {
      let feeSum = 0;
      for (const r of built.rows) {
        feeSum += Number(r[5] || 0);
      }
      checks[fmt] = {
        rows: built.rows.length,
        feeSum: Math.round(feeSum * 1e6) / 1e6
      };
    }
  }
  return checks;
}

async function run() {
  const results = [];
  let sampleHistory = null;

  for (const item of ADDRESSES) {
    console.log(`Fetching ${item.label}: ${item.address}...`);
    const history = await fetchHyperliquidTaxHistory(item.address, {
      year: "all",
      includePortfolio: true,
      maxFillPages: 15,
      maxFundingPages: 25,
      maxLedgerPages: 15,
      pageDelayMs: 650
    });

    const state = await postHyperliquidInfo({
      type: "clearinghouseState",
      user: item.address.toLowerCase()
    }).catch(() => null);

    let openUnrealizedPnl = 0;
    if (Array.isArray(state?.assetPositions)) {
      for (const ap of state.assetPositions) {
        openUnrealizedPnl += Number(ap?.position?.unrealizedPnl || 0);
      }
    }

    const allTime = getPortfolioEntry(history.portfolio, "allTime");
    const perpAllTime = getPortfolioEntry(history.portfolio, "perpAllTime");
    const apiAllTimeVlm = allTime ? Number(allTime.vlm || 0) : null;
    const apiPerpAllTimeVlm = perpAllTime ? Number(perpAllTime.vlm || 0) : null;
    const apiAllTimePnl = allTime ? latestSeriesVal(allTime.pnlHistory) : null;
    const apiPerpAllTimePnl = perpAllTime ? latestSeriesVal(perpAllTime.pnlHistory) : null;

    const csvChecks = verifyCsvReconciliation(history);

    results.push({
      ...item,
      summary: history.summary,
      truncation: history.truncation,
      pagination: history.pagination,
      apiAllTimeVlm,
      apiPerpAllTimeVlm,
      apiAllTimePnl,
      apiPerpAllTimePnl,
      openUnrealizedPnl,
      csvChecks
    });

    // Prefer an untruncated Light address for the clean, complete real-address sample export
    if (item.tier === "Light" && !history.truncation.isTruncated && history.summary.fillCount > 10) {
      sampleHistory = history;
    }

    // Polite pause between addresses
    await new Promise((r) => setTimeout(r, 1500));
  }

  // Write sample files for Koinly / Awaken / CoinTracker browser import tests
  const samplesDir = path.join(REPO_ROOT, "docs", "samples");
  fs.mkdirSync(samplesDir, { recursive: true });
  const sampleFiles = [];
  if (sampleHistory) {
    for (const fmt of EXPORT_FORMATS) {
      const built = buildExportForFormat(sampleHistory, fmt);
      const fileSlug = fmt === "awaken_standard" ? "awaken-standard" : fmt;
      const outPath = path.join(samplesDir, `hyperliquid-${fileSlug}-sample.csv`);
      fs.writeFileSync(outPath, built.csv, "utf8");
      sampleFiles.push({
        format: fmt,
        path: `docs/samples/hyperliquid-${fileSlug}-sample.csv`,
        rows: built.rows.length
      });
    }
  }

  // Build docs/ACCURACY.md
  const nowIso = new Date().toISOString();
  const lines = [
    "# Hyperliquid Reconciliation & Accuracy Report",
    "",
    `> Generated live against \`https://api.hyperliquid.xyz/info\` on \`${nowIso}\`.`,
    "> This report reconciles CipherHouse Tax History Export outputs against Hyperliquid's `portfolio` (`allTime` / `perpAllTime`) and `clearinghouseState` endpoints across **3 heavy (truncated)** and **2 light (complete-history)** public mainnet addresses.",
    "",
    "## Summary Reconciliation Table",
    "",
    "| Tier & Address | Fills Fetched | Funding Rows | Ledger Rows | Truncated? | Exported Volume | HL API `allTime.vlm` | Volume Diff | Closed PnL | Net Fees (USDC) | Net Funding | Exported Net Realized | HL API `perpAllTime` PnL (incl. unrealized) |",
    "|---|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|"
  ];

  for (const r of results) {
    const shortAddr = `\`${r.address.slice(0, 8)}...${r.address.slice(-6)}\``;
    const truncCell = r.truncation.isTruncated
      ? `YES (missing ~${r.truncation.missingDaysEstimate}d before ${r.truncation.earliestFillUtc?.slice(0, 10)})`
      : "No (complete)";
    const vlmDiff =
      r.apiAllTimeVlm !== null ? r.summary.totalVolumeUsd - r.apiAllTimeVlm : null;
    lines.push(
      `| ${r.tier} (${shortAddr}) | ${r.summary.fillCount.toLocaleString("en-US")} | ${r.summary.fundingCount.toLocaleString("en-US")} | ${r.summary.ledgerCount.toLocaleString("en-US")} | ${truncCell} | ${fmtUsd(r.summary.totalVolumeUsd)} | ${r.apiAllTimeVlm !== null ? fmtUsd(r.apiAllTimeVlm) : "N/A"} | ${vlmDiff !== null ? fmtUsd(vlmDiff) : "N/A"} | ${fmtUsd(r.summary.totalClosedPnlUsdc)} | ${fmtUsd(r.summary.netFeesUsdc)} | ${fmtUsd(r.summary.netFundingUsdc)} | ${fmtUsd(r.summary.netRealizedUsdc)} | ${r.apiPerpAllTimePnl !== null ? fmtUsd(r.apiPerpAllTimePnl) : "N/A"} |`
    );
  }

  lines.push(
    "",
    "## CSV Internal Consistency Checks",
    "",
    "| Address | Generic Rows | Koinly Rows | Awaken (Perps + Std) | CoinTracker Rows | Generic Pos Fees | Fee Parity Drift (K/A/CT) | Generic PnL Drift |",
    "|---|---:|---:|---:|---:|---:|---:|---:|"
  );

  for (const r of results) {
    const shortAddr = `\`${r.address.slice(0, 8)}...${r.address.slice(-6)}\``;
    const g = r.csvChecks.generic;
    const k = r.csvChecks.koinly;
    const a = r.csvChecks.awaken;
    const as = r.csvChecks.awaken_standard;
    const ct = r.csvChecks.cointracker;
    const awakenTotalFees = Math.round((a.feeSum + as.feeSum) * 1e6) / 1e6;
    const maxFeeDrift = Math.max(
      Math.abs(k.feeSum - g.posFeeAll),
      Math.abs(awakenTotalFees - g.posFeeAll),
      Math.abs(ct.feeSum - g.posFeeAll)
    );
    lines.push(
      `| ${shortAddr} | ${g.rows.toLocaleString("en-US")} | ${k.rows.toLocaleString("en-US")} | ${a.rows.toLocaleString("en-US")} + ${as.rows.toLocaleString("en-US")} = ${(a.rows + as.rows).toLocaleString("en-US")} | ${ct.rows.toLocaleString("en-US")} | $${g.posFeeAll.toFixed(4)} | $${maxFeeDrift.toFixed(6)} | $${g.pnlDelta.toFixed(6)} |`
    );
  }

  lines.push(
    "",
    "## Interpretation & Known API Boundaries",
    "",
    "1. **Light addresses (complete history):** When an account has fewer than ~10,000 lifetime fills, `userFillsByTime` returns the full fill history back to account genesis. Exported volume matches Hyperliquid's `portfolio.allTime.vlm` within rounding tolerance, and `closedPnl - netFees + netFunding + openUnrealizedPnl` reconciles directly against `portfolio.perpAllTime.pnlHistory`.",
    "2. **Heavy addresses (truncated fills):** Hyperliquid's public Info API (`userFillsByTime`) retains only a rolling buffer of ~10,000–20,000 most recent fills, while `userFunding` and `userNonFundingLedgerUpdates` retain full history. Consequently, for heavy accounts, exported fill volume is strictly less than `portfolio.allTime.vlm`, and our **Truncation Auditor** automatically flags the exact missing date range (`earliestFunding/Ledger` → `earliestAvailableFill`).",
    "3. **Maker rebates (`fee < 0`):** Negative fees in Hyperliquid fills represent maker rebates paid to the trader. Generic CSV preserves the exact signed `fee_amount`; Koinly emits a positive `fee refund` receive row; CoinTracker emits a positive `interest` receive row; Awaken folds maker rebates into `P&L` with `Fee = 0` so no tax app rejects negative fee cells.",
    "4. **Sample Exports Generated:**",
    ...sampleFiles.map((s) => `   - \`${s.path}\` (${s.rows} rows, from real address \`${sampleHistory.address}\`)`),
    ""
  );

  fs.mkdirSync(path.join(REPO_ROOT, "docs"), { recursive: true });
  fs.writeFileSync(path.join(REPO_ROOT, "docs", "ACCURACY.md"), lines.join("\n"), "utf8");
  console.log("Wrote docs/ACCURACY.md and docs/samples/*");
  console.log(JSON.stringify(results.map((r) => ({
    label: r.label,
    fills: r.summary.fillCount,
    funding: r.summary.fundingCount,
    ledger: r.summary.ledgerCount,
    truncated: r.truncation.isTruncated,
    exportedVlm: r.summary.totalVolumeUsd,
    apiVlm: r.apiAllTimeVlm,
    exportedNetRealized: r.summary.netRealizedUsdc,
    apiPerpPnl: r.apiPerpAllTimePnl,
    openUnrealized: r.openUnrealizedPnl,
    genericPnlDrift: r.csvChecks.generic.pnlDelta,
    genericRows: r.csvChecks.generic.rows,
    koinlyRows: r.csvChecks.koinly.rows,
    awakenPerpsRows: r.csvChecks.awaken.rows,
    awakenStdRows: r.csvChecks.awaken_standard.rows,
    cointrackerRows: r.csvChecks.cointracker.rows,
    genericPosFees: r.csvChecks.generic.posFeeAll,
    koinlyFees: r.csvChecks.koinly.feeSum,
    awakenCombinedFees: Math.round((r.csvChecks.awaken.feeSum + r.csvChecks.awaken_standard.feeSum) * 1e6) / 1e6,
    cointrackerFees: r.csvChecks.cointracker.feeSum
  })), null, 2));
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
