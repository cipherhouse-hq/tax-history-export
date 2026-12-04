import { isSpotFill, resolveSpotCoin } from "./hyperliquid.mjs";

export const EXPORT_FORMATS = Object.freeze(["koinly", "awaken", "cointracker", "generic"]);

function toNum(val) {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function fmtNum(n, maxDecimals = 8) {
  if (!Number.isFinite(n) || Math.abs(n) < 1e-12) return "0";
  return Number(n.toFixed(maxDecimals)).toString();
}

function fmtOptNum(n, maxDecimals = 8) {
  if (!Number.isFinite(n) || Math.abs(n) < 1e-12) return "";
  return Number(n.toFixed(maxDecimals)).toString();
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

/**
 * Koinly & Generic UTC format: YYYY-MM-DD HH:mm:ss
 */
export function formatDateYmdHmsUtc(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
}

/**
 * Awaken & CoinTracker UTC format: MM/DD/YYYY HH:MM:SS
 */
export function formatDateMdyHmsUtc(ms) {
  const d = new Date(ms);
  return `${pad2(d.getUTCMonth() + 1)}/${pad2(d.getUTCDate())}/${d.getUTCFullYear()} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
}

export function csvEscape(value) {
  const s = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function rowsToCsv(headers, rows) {
  const lines = [headers.map(csvEscape).join(",")];
  for (const row of rows) {
    lines.push(row.map(csvEscape).join(","));
  }
  return `${lines.join("\n")}\n`;
}

function isOpenDirection(dir) {
  const d = String(dir || "").toLowerCase();
  return d === "open long" || d === "open short";
}

function cleanTxHash(hash) {
  const s = String(hash || "").trim();
  if (!s || /^0x0+$/.test(s)) return "";
  return s;
}

/**
 * Builds a unified chronological timeline of raw events so every exporter
 * processes fills, funding, and ledger updates in deterministic UTC order.
 */
function buildChronologicalEvents(history) {
  const events = [];
  for (const f of history.fills || []) {
    events.push({ kind: "fill", time: f.time, tie: Number(f.tid || 0), data: f });
  }
  for (const fn of history.funding || []) {
    events.push({ kind: "funding", time: fn.time, tie: 0, data: fn });
  }
  for (const lg of history.ledger || []) {
    events.push({ kind: "ledger", time: lg.time, tie: 0, data: lg });
  }
  events.sort((a, b) => a.time - b.time || a.tie - b.tie);
  return events;
}

/**
 * 1. Koinly Universal CSV
 * Spec: https://support.koinly.io/en/articles/9489976-how-to-create-a-custom-csv-file-with-your-data
 * Date: YYYY-MM-DD HH:mm:ss (UTC)
 * Headers: Date,Sent Amount,Sent Currency,Received Amount,Received Currency,Fee Amount,Fee Currency,Net Worth Amount,Net Worth Currency,Label,Description,TxHash
 */
export const KOINLY_HEADERS = Object.freeze([
  "Date",
  "Sent Amount",
  "Sent Currency",
  "Received Amount",
  "Received Currency",
  "Fee Amount",
  "Fee Currency",
  "Net Worth Amount",
  "Net Worth Currency",
  "Label",
  "Description",
  "TxHash"
]);

export function buildKoinlyRows(history) {
  const spotCoinMap = history.spotCoinMap || new Map();
  const events = buildChronologicalEvents(history);
  const rows = [];

  for (const ev of events) {
    const date = formatDateYmdHmsUtc(ev.time);

    if (ev.kind === "fill") {
      const f = ev.data;
      const px = toNum(f.px);
      const sz = Math.abs(toNum(f.sz));
      const closedPnl = toNum(f.closedPnl);
      const fee = toNum(f.fee);
      const feeToken = String(f.feeToken || "USDC").trim().toUpperCase();
      const txHash = cleanTxHash(f.hash);
      const dir = String(f.dir || "");

      if (isSpotFill(f)) {
        const pair = resolveSpotCoin(f.coin, spotCoinMap);
        const notional = px * sz;
        const feeAmt = fee > 0 ? fmtOptNum(fee) : "";
        const feeCur = fee > 0 ? feeToken : "";
        if (dir === "Buy") {
          rows.push([
            date,
            fmtNum(notional),
            pair.quote,
            fmtNum(sz),
            pair.base,
            feeAmt,
            feeCur,
            "",
            "",
            "",
            `Hyperliquid Spot Buy ${pair.base}/${pair.quote} @ ${px}`,
            txHash
          ]);
        } else {
          rows.push([
            date,
            fmtNum(sz),
            pair.base,
            fmtNum(notional),
            pair.quote,
            feeAmt,
            feeCur,
            "",
            "",
            "",
            `Hyperliquid Spot Sell ${pair.base}/${pair.quote} @ ${px}`,
            txHash
          ]);
        }
        if (fee < 0) {
          rows.push([
            date,
            "",
            "",
            fmtNum(Math.abs(fee)),
            feeToken,
            "",
            "",
            "",
            "",
            "fee refund",
            `Hyperliquid Spot Maker Rebate ${pair.base}/${pair.quote}`,
            txHash
          ]);
        }
        continue;
      }

      // Perpetual fill
      if (closedPnl > 0) {
        rows.push([
          date,
          "",
          "",
          fmtNum(closedPnl),
          "USDC",
          fee > 0 ? fmtOptNum(fee) : "",
          fee > 0 ? feeToken : "",
          "",
          "",
          "realized gain",
          `Hyperliquid Perp ${dir} ${f.coin} sz=${sz} px=${px}`,
          txHash
        ]);
      } else if (closedPnl < 0) {
        rows.push([
          date,
          fmtNum(Math.abs(closedPnl)),
          "USDC",
          "",
          "",
          fee > 0 ? fmtOptNum(fee) : "",
          fee > 0 ? feeToken : "",
          "",
          "",
          "realized gain",
          `Hyperliquid Perp ${dir} ${f.coin} sz=${sz} px=${px}`,
          txHash
        ]);
      } else if (fee > 0) {
        // Opening fill or zero-PnL fill with trading fee paid
        rows.push([
          date,
          fmtNum(fee),
          feeToken,
          "",
          "",
          "",
          "",
          "",
          "",
          "cost",
          `Hyperliquid Perp Fee (${dir} ${f.coin} sz=${sz} px=${px})`,
          txHash
        ]);
      }

      if (fee < 0) {
        // Maker rebate (negative fee) -> separate positive receive row; Koinly rejects negative Fee Amount
        rows.push([
          date,
          "",
          "",
          fmtNum(Math.abs(fee)),
          feeToken,
          "",
          "",
          "",
          "",
          "fee refund",
          `Hyperliquid Perp Maker Rebate (${dir} ${f.coin} sz=${sz} px=${px})`,
          txHash
        ]);
      }
      continue;
    }

    if (ev.kind === "funding") {
      const d = ev.data.delta || {};
      const usdc = toNum(d.usdc);
      if (Math.abs(usdc) < 1e-12) continue;
      const desc = `Hyperliquid Funding ${d.coin || ""} rate=${d.fundingRate || ""}`.trim();
      if (usdc > 0) {
        rows.push([
          date,
          "",
          "",
          fmtNum(usdc),
          "USDC",
          "",
          "",
          "",
          "",
          "income",
          desc,
          cleanTxHash(ev.data.hash)
        ]);
      } else {
        rows.push([
          date,
          fmtNum(Math.abs(usdc)),
          "USDC",
          "",
          "",
          "",
          "",
          "",
          "",
          "cost",
          desc,
          cleanTxHash(ev.data.hash)
        ]);
      }
      continue;
    }

    if (ev.kind === "ledger") {
      const d = ev.data.delta || {};
      const type = String(d.type || "");
      const txHash = cleanTxHash(ev.data.hash);

      if (type === "deposit") {
        const amt = Math.abs(toNum(d.usdc));
        if (amt > 0) {
          rows.push([date, "", "", fmtNum(amt), "USDC", "", "", "", "", "", "Hyperliquid Deposit", txHash]);
        }
      } else if (type === "withdraw") {
        const amt = Math.abs(toNum(d.usdc));
        const fee = Math.abs(toNum(d.fee));
        if (amt > 0) {
          rows.push([
            date,
            fmtNum(amt),
            "USDC",
            "",
            "",
            fee > 0 ? fmtOptNum(fee) : "",
            fee > 0 ? "USDC" : "",
            "",
            "",
            "",
            "Hyperliquid Withdrawal",
            txHash
          ]);
        }
      } else if (type === "rewardsClaim") {
        const amt = Math.abs(toNum(d.amount || d.usdc));
        const token = String(d.token || "USDC").toUpperCase();
        if (amt > 0) {
          rows.push([
            date,
            "",
            "",
            fmtNum(amt),
            token,
            "",
            "",
            "",
            "",
            "reward",
            "Hyperliquid Rewards Claim",
            txHash
          ]);
        }
      }
      // Note: accountClassTransfer (Perp <-> Spot internal move) is intentionally excluded
      // from Koinly taxable deposit/withdrawal rows to avoid double-counting.
    }
  }

  return rows;
}

/**
 * 2. Awaken Tax Perpetuals CSV
 * Spec: https://help.awaken.tax/en/articles/10453931-formatting-perpetuals-futures-csvs
 * Date: MM/DD/YYYY HH:MM:SS (UTC)
 * Headers: Date,Asset,Amount,Fee,P&L,Payment Token,Notes,Transaction Hash,Tag
 * Tags: open_position, close_position, funding_payment
 */
export const AWAKEN_HEADERS = Object.freeze([
  "Date",
  "Asset",
  "Amount",
  "Fee",
  "P&L",
  "Payment Token",
  "Notes",
  "Transaction Hash",
  "Tag"
]);

export function buildAwakenRows(history) {
  const events = buildChronologicalEvents(history);
  const rows = [];

  for (const ev of events) {
    const date = formatDateMdyHmsUtc(ev.time);

    if (ev.kind === "fill") {
      const f = ev.data;
      if (isSpotFill(f)) continue; // Awaken Perpetuals CSV is strictly for perp positions & funding

      const px = toNum(f.px);
      const sz = Math.abs(toNum(f.sz));
      const closedPnl = toNum(f.closedPnl);
      const fee = toNum(f.fee);
      const dir = String(f.dir || "");
      const txHash = cleanTxHash(f.hash);

      const isOpen = isOpenDirection(dir) && Math.abs(closedPnl) < 1e-12;
      const tag = isOpen ? "open_position" : "close_position";

      // Awaken expects non-negative Fee; if maker rebate (fee < 0), fold rebate into P&L and note it
      const feePaid = fee > 0 ? fee : 0;
      const rebate = fee < 0 ? Math.abs(fee) : 0;
      const effectivePnl = closedPnl + rebate;
      const notes = rebate > 0
        ? `${dir} @ ${px} (includes maker rebate +${fmtNum(rebate)} USDC)`
        : `${dir} @ ${px}`;

      rows.push([
        date,
        String(f.coin || ""),
        fmtNum(sz),
        fmtNum(feePaid),
        fmtNum(effectivePnl),
        "USDC",
        notes,
        txHash,
        tag
      ]);
      continue;
    }

    if (ev.kind === "funding") {
      const d = ev.data.delta || {};
      const usdc = toNum(d.usdc);
      if (Math.abs(usdc) < 1e-12) continue;
      rows.push([
        date,
        "USDC",
        fmtNum(Math.abs(usdc)),
        "0",
        fmtNum(usdc),
        "USDC",
        `Funding ${d.coin || ""} rate=${d.fundingRate || ""}`.trim(),
        cleanTxHash(ev.data.hash),
        "funding_payment"
      ]);
    }
  }

  return rows;
}

/**
 * 3. CoinTracker CSV
 * Spec: https://support.cointracker.io/hc/en-us/articles/4413071299729-How-to-Convert-Your-Transaction-History-into-CoinTracker-Compatible-CSV-Format
 * Date: MM/DD/YYYY HH:MM:SS (UTC)
 * Strict 8-column header: Date,Received Quantity,Received Currency,Sent Quantity,Sent Currency,Fee Amount,Fee Currency,Tag
 */
export const COINTRACKER_HEADERS = Object.freeze([
  "Date",
  "Received Quantity",
  "Received Currency",
  "Sent Quantity",
  "Sent Currency",
  "Fee Amount",
  "Fee Currency",
  "Tag"
]);

export function buildCoinTrackerRows(history) {
  const spotCoinMap = history.spotCoinMap || new Map();
  const events = buildChronologicalEvents(history);
  const rows = [];

  for (const ev of events) {
    const date = formatDateMdyHmsUtc(ev.time);

    if (ev.kind === "fill") {
      const f = ev.data;
      const px = toNum(f.px);
      const sz = Math.abs(toNum(f.sz));
      const closedPnl = toNum(f.closedPnl);
      const fee = toNum(f.fee);
      const feeToken = String(f.feeToken || "USDC").trim().toUpperCase();
      const dir = String(f.dir || "");

      if (isSpotFill(f)) {
        const pair = resolveSpotCoin(f.coin, spotCoinMap);
        const notional = px * sz;
        const feeAmt = fee > 0 ? fmtOptNum(fee) : "";
        const feeCur = fee > 0 ? feeToken : "";
        if (dir === "Buy") {
          rows.push([date, fmtNum(sz), pair.base, fmtNum(notional), pair.quote, feeAmt, feeCur, ""]);
        } else {
          rows.push([date, fmtNum(notional), pair.quote, fmtNum(sz), pair.base, feeAmt, feeCur, ""]);
        }
        if (fee < 0) {
          rows.push([date, fmtNum(Math.abs(fee)), feeToken, "", "", "", "", "interest"]);
        }
        continue;
      }

      if (closedPnl > 0) {
        rows.push([
          date,
          fmtNum(closedPnl),
          "USDC",
          "",
          "",
          fee > 0 ? fmtOptNum(fee) : "",
          fee > 0 ? feeToken : "",
          "margin gain"
        ]);
      } else if (closedPnl < 0) {
        rows.push([
          date,
          "",
          "",
          fmtNum(Math.abs(closedPnl)),
          "USDC",
          fee > 0 ? fmtOptNum(fee) : "",
          fee > 0 ? feeToken : "",
          "margin loss"
        ]);
      } else if (fee > 0) {
        rows.push([date, "", "", fmtNum(fee), feeToken, "", "", "margin fee"]);
      }

      if (fee < 0) {
        rows.push([date, fmtNum(Math.abs(fee)), feeToken, "", "", "", "", "interest"]);
      }
      continue;
    }

    if (ev.kind === "funding") {
      const d = ev.data.delta || {};
      const usdc = toNum(d.usdc);
      if (Math.abs(usdc) < 1e-12) continue;
      if (usdc > 0) {
        rows.push([date, fmtNum(usdc), "USDC", "", "", "", "", "interest"]);
      } else {
        rows.push([date, "", "", fmtNum(Math.abs(usdc)), "USDC", "", "", "margin fee"]);
      }
      continue;
    }

    if (ev.kind === "ledger") {
      const d = ev.data.delta || {};
      const type = String(d.type || "");
      if (type === "deposit") {
        const amt = Math.abs(toNum(d.usdc));
        if (amt > 0) rows.push([date, fmtNum(amt), "USDC", "", "", "", "", ""]);
      } else if (type === "withdraw") {
        const amt = Math.abs(toNum(d.usdc));
        const fee = Math.abs(toNum(d.fee));
        if (amt > 0) {
          rows.push([
            date,
            "",
            "",
            fmtNum(amt),
            "USDC",
            fee > 0 ? fmtOptNum(fee) : "",
            fee > 0 ? "USDC" : "",
            ""
          ]);
        }
      } else if (type === "rewardsClaim") {
        const amt = Math.abs(toNum(d.amount || d.usdc));
        const token = String(d.token || "USDC").toUpperCase();
        if (amt > 0) rows.push([date, fmtNum(amt), token, "", "", "", "", "airdrop"]);
      }
    }
  }

  return rows;
}

/**
 * 4. Generic Normalized CSV (CPA & Audit Ready)
 */
export const GENERIC_HEADERS = Object.freeze([
  "timestamp_utc",
  "event_type",
  "venue",
  "coin",
  "direction",
  "side",
  "size",
  "price",
  "notional_usd",
  "closed_pnl_usdc",
  "fee_amount",
  "fee_currency",
  "funding_usdc",
  "ledger_usdc",
  "net_usdc_delta",
  "tx_hash",
  "trade_id",
  "order_id",
  "notes"
]);

export function buildGenericRows(history) {
  const spotCoinMap = history.spotCoinMap || new Map();
  const events = buildChronologicalEvents(history);
  const rows = [];

  for (const ev of events) {
    const ts = new Date(ev.time).toISOString();

    if (ev.kind === "fill") {
      const f = ev.data;
      const px = toNum(f.px);
      const sz = Math.abs(toNum(f.sz));
      const notional = px * sz;
      const closedPnl = toNum(f.closedPnl);
      const fee = toNum(f.fee);
      const feeToken = String(f.feeToken || "USDC").trim().toUpperCase();
      const spot = isSpotFill(f);
      const coinLabel = spot ? resolveSpotCoin(f.coin, spotCoinMap).base : String(f.coin || "");
      const netUsdc = spot
        ? (f.dir === "Buy" ? -notional : notional) - (feeToken === "USDC" ? fee : 0)
        : closedPnl - (feeToken === "USDC" ? fee : 0);

      rows.push([
        ts,
        spot ? "spot_fill" : "perp_fill",
        "hyperliquid",
        coinLabel,
        String(f.dir || ""),
        String(f.side || ""),
        fmtNum(sz),
        fmtNum(px),
        fmtNum(notional),
        fmtNum(closedPnl),
        fmtNum(fee),
        feeToken,
        "0",
        "0",
        fmtNum(netUsdc),
        cleanTxHash(f.hash),
        f.tid !== undefined && f.tid !== null ? String(f.tid) : "",
        f.oid !== undefined && f.oid !== null ? String(f.oid) : "",
        fee < 0 ? "maker_rebate" : ""
      ]);
      continue;
    }

    if (ev.kind === "funding") {
      const d = ev.data.delta || {};
      const usdc = toNum(d.usdc);
      rows.push([
        ts,
        "funding",
        "hyperliquid",
        String(d.coin || ""),
        usdc >= 0 ? "funding_received" : "funding_paid",
        "",
        fmtOptNum(toNum(d.szi)),
        "",
        "",
        "0",
        "0",
        "USDC",
        fmtNum(usdc),
        "0",
        fmtNum(usdc),
        cleanTxHash(ev.data.hash),
        "",
        "",
        `rate=${d.fundingRate || ""}`
      ]);
      continue;
    }

    if (ev.kind === "ledger") {
      const d = ev.data.delta || {};
      const type = String(d.type || "ledger");
      const rawUsdc = toNum(d.usdc || d.amount);
      const signedUsdc =
        type === "withdraw"
          ? -Math.abs(rawUsdc)
          : type === "deposit" || type === "rewardsClaim"
            ? Math.abs(rawUsdc)
            : rawUsdc;
      const fee = Math.abs(toNum(d.fee));
      rows.push([
        ts,
        `ledger_${type}`,
        "hyperliquid",
        String(d.token || "USDC"),
        type,
        "",
        "",
        "",
        "",
        "0",
        fmtNum(fee),
        "USDC",
        "0",
        fmtNum(signedUsdc),
        type === "accountClassTransfer" ? "0" : fmtNum(signedUsdc - fee),
        cleanTxHash(ev.data.hash),
        "",
        "",
        type === "accountClassTransfer" ? "internal_perp_spot_transfer" : ""
      ]);
    }
  }

  return rows;
}

export function buildExportForFormat(history, format) {
  const clean = String(format || "").trim().toLowerCase();
  if (clean === "koinly") {
    const rows = buildKoinlyRows(history);
    return { format: "koinly", headers: [...KOINLY_HEADERS], rows, csv: rowsToCsv(KOINLY_HEADERS, rows) };
  }
  if (clean === "awaken") {
    const rows = buildAwakenRows(history);
    return { format: "awaken", headers: [...AWAKEN_HEADERS], rows, csv: rowsToCsv(AWAKEN_HEADERS, rows) };
  }
  if (clean === "cointracker") {
    const rows = buildCoinTrackerRows(history);
    return { format: "cointracker", headers: [...COINTRACKER_HEADERS], rows, csv: rowsToCsv(COINTRACKER_HEADERS, rows) };
  }
  if (clean === "generic") {
    const rows = buildGenericRows(history);
    return { format: "generic", headers: [...GENERIC_HEADERS], rows, csv: rowsToCsv(GENERIC_HEADERS, rows) };
  }
  throw new Error(`Unsupported export format '${format}'. Expected koinly, awaken, cointracker, or generic.`);
}

export function buildPreviewExports(history, previewLimit = 25) {
  const out = {};
  for (const fmt of EXPORT_FORMATS) {
    const built = buildExportForFormat(history, fmt);
    const previewRows = built.rows.slice(0, previewLimit);
    out[fmt] = {
      format: fmt,
      headers: built.headers,
      totalRows: built.rows.length,
      previewRowCount: previewRows.length,
      truncatedForPreview: built.rows.length > previewLimit,
      rows: previewRows,
      previewCsv: rowsToCsv(built.headers, previewRows)
    };
  }
  return out;
}
