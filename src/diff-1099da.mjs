const STABLECOINS = new Set([
  "USDC",
  "USDT",
  "PYUSD",
  "USDP",
  "GUSD",
  "FDUSD",
  "DAI",
  "TUSD",
  "USDG",
  "RLUSD"
]);

const ASSET_NAME_MAP = Object.freeze({
  BITCOIN: "BTC",
  ETHEREUM: "ETH",
  ETHER: "ETH",
  SOLANA: "SOL",
  "USD COIN": "USDC",
  TETHER: "USDT",
  "TETHER USD": "USDT",
  "WRAPPED BITCOIN": "WBTC",
  "WRAPPED ETHER": "WETH",
  CHAINLINK: "LINK",
  ARBITRUM: "ARB",
  OPTIMISM: "OP",
  AVALANCHE: "AVAX",
  POLYGON: "POL",
  DOGECOIN: "DOGE",
  LITECOIN: "LTC",
  RIPPLE: "XRP",
  CARDANO: "ADA",
  HYPERLIQUID: "HYPE"
});

export function parseCsvText(text) {
  const clean = String(text || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n") {
      row.push(cell.trim());
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") {
      cell += ch;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c !== "")) rows.push(row);
  }

  if (rows.length === 0) return { headers: [], records: [] };
  const headers = rows[0];
  const records = rows.slice(1).map((r, idx) => {
    const obj = { _rowNumber: idx + 2 };
    for (let j = 0; j < headers.length; j += 1) {
      obj[headers[j]] = r[j] ?? "";
    }
    return obj;
  });
  return { headers, records };
}

export function parseNumber(raw) {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim();
  if (!s || s === "-" || s.toLowerCase() === "n/a" || s.toLowerCase() === "various") return null;
  let negative = false;
  if (s.startsWith("(") && s.endsWith(")")) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/[$,\s]/g, "");
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return negative ? -Math.abs(n) : n;
}

export function parseTruthyFlag(raw) {
  const s = String(raw || "").trim().toLowerCase();
  return s === "true" || s === "yes" || s === "y" || s === "1" || s === "x" || s === "checked" || s === "noncovered";
}

export function parseDateUtcDay(raw) {
  const s = String(raw || "").trim();
  if (!s || s.toLowerCase() === "various") return null;

  // YYYY-MM-DD (optional time)
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) {
    const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return Number.isFinite(ms) ? ms : null;
  }

  // MM/DD/YYYY or MM/DD/YY (optional time)
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (m) {
    let year = Number(m[3]);
    if (year < 100) year += 2000;
    const ms = Date.UTC(year, Number(m[1]) - 1, Number(m[2]));
    return Number.isFinite(ms) ? ms : null;
  }

  const parsed = Date.parse(s);
  if (Number.isFinite(parsed)) {
    const d = new Date(parsed);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }
  return null;
}

export function normalizeAsset(raw, fallbackQty = null) {
  let s = String(raw || "").trim();
  let extractedQty = fallbackQty;
  if (!s) return { asset: "UNKNOWN", quantity: extractedQty };

  // Handle Form 8949 style "0.25 BTC" or "1,000.5 USDC"
  const qtyPrefix = s.match(/^([0-9][0-9.,]*)\s+([A-Za-z][A-Za-z0-9._\-\s()]+)$/);
  if (qtyPrefix) {
    if (extractedQty === null) {
      extractedQty = parseNumber(qtyPrefix[1]);
    }
    s = qtyPrefix[2].trim();
  }

  // Handle "Bitcoin (BTC)" -> "BTC"
  const parenTicker = s.match(/\(([A-Za-z0-9]{2,10})\)/);
  if (parenTicker) {
    s = parenTicker[1].trim();
  }

  // Strip pair suffixes like "BTC-USD" or "BTC/USD"
  s = s.replace(/[-/](USD|USDC|USDT)$/i, "").trim();

  const upper = s.toUpperCase();
  if (ASSET_NAME_MAP[upper]) {
    return { asset: ASSET_NAME_MAP[upper], quantity: extractedQty };
  }
  return { asset: upper.replace(/[^A-Z0-9]/g, "") || "UNKNOWN", quantity: extractedQty };
}

function findColumn(headers, patterns) {
  for (const pat of patterns) {
    const found = headers.find((h) => pat.test(String(h || "").trim()));
    if (found) return found;
  }
  return null;
}

export function parse1099DaCsv(csvText) {
  const { headers, records } = parseCsvText(csvText);
  if (headers.length === 0) {
    throw new Error("1099-DA CSV is empty or missing a header row.");
  }

  const colAsset = findColumn(headers, [
    /^1b\b/i,
    /name of digital asset/i,
    /digital asset/i,
    /^1a\b/i,
    /^asset$/i,
    /^symbol$/i,
    /^ticker$/i,
    /^currency$/i,
    /property/i
  ]);
  const colCode = findColumn(headers, [/^1a\b/i, /code for digital asset/i, /dti/i]);
  const colQty = findColumn(headers, [/^1c\b/i, /number of units/i, /quantity/i, /units/i, /amount/i]);
  const colDateAcq = findColumn(headers, [/^1d\b/i, /date acquired/i, /acquired/i]);
  const colDateSold = findColumn(headers, [/^1e\b/i, /date sold/i, /date disposed/i, /disposition date/i, /^date$/i]);
  const colProceeds = findColumn(headers, [/^1f\b/i, /gross proceeds/i, /proceeds/i]);
  const colBasis = findColumn(headers, [/^1g\b/i, /cost or other basis/i, /cost basis/i, /basis/i]);
  const colBox9 = findColumn(headers, [/box\s*9/i, /^9\b.*noncovered/i, /noncovered/i]);
  const colBox11a = findColumn(headers, [/box\s*11a/i, /^11a\b/i, /optional reporting/i, /aggregate/i, /qualifying stablecoin/i]);
  const colBox11b = findColumn(headers, [/box\s*11b/i, /^11b\b/i, /number of transactions/i]);

  if (!colProceeds) {
    throw new Error(
      "Could not detect Proceeds (Box 1f) column in 1099-DA CSV. Expected a header like 'Proceeds' or '1f Proceeds'."
    );
  }

  const lots = [];
  for (const r of records) {
    const rawQty = colQty ? parseNumber(r[colQty]) : null;
    const rawAssetText = (colAsset && r[colAsset]) || (colCode && r[colCode]) || "";
    const { asset, quantity } = normalizeAsset(rawAssetText, rawQty);
    const proceeds = parseNumber(r[colProceeds]);
    if (proceeds === null && quantity === null) continue;

    const basisRaw = colBasis ? r[colBasis] : "";
    const basis = parseNumber(basisRaw);
    const dateSoldMs = colDateSold ? parseDateUtcDay(r[colDateSold]) : null;
    const dateAcqMs = colDateAcq ? parseDateUtcDay(r[colDateAcq]) : null;
    const box9Checked = colBox9 ? parseTruthyFlag(r[colBox9]) : false;
    const box11aRaw = colBox11a ? String(r[colBox11a] || "").trim() : "";
    const isAggregateRow = Boolean(
      box11aRaw && !["false", "no", "0", "none", "n/a"].includes(box11aRaw.toLowerCase())
    );
    const txCount = colBox11b ? parseNumber(r[colBox11b]) : null;

    lots.push({
      id: `1099da-${r._rowNumber}`,
      rowNumber: r._rowNumber,
      asset,
      rawAsset: rawAssetText,
      quantity: quantity !== null ? Math.abs(quantity) : null,
      dateAcquiredUtc: dateAcqMs ? new Date(dateAcqMs).toISOString().slice(0, 10) : null,
      dateSoldMs,
      dateSoldUtc: dateSoldMs ? new Date(dateSoldMs).toISOString().slice(0, 10) : null,
      proceeds: proceeds ?? 0,
      basis,
      basisBlank: basis === null,
      box9Noncovered: box9Checked,
      isAggregateRow,
      box11aReason: box11aRaw || null,
      txCount: txCount ?? 1,
      isStablecoin: STABLECOINS.has(asset)
    });
  }

  return {
    headers,
    detectedColumns: {
      asset: colAsset || colCode,
      quantity: colQty,
      dateAcquired: colDateAcq,
      dateSold: colDateSold,
      proceeds: colProceeds,
      basis: colBasis,
      box9: colBox9,
      box11a: colBox11a
    },
    lots
  };
}

export function parseTaxAppCsv(csvText) {
  const { headers, records } = parseCsvText(csvText);
  if (headers.length === 0) {
    throw new Error("Tax-app CSV is empty or missing a header row.");
  }

  const colAsset = findColumn(headers, [
    /^asset$/i,
    /description of property/i,
    /property/i,
    /^currency$/i,
    /^coin$/i,
    /^token$/i,
    /^symbol$/i,
    /sent currency/i
  ]);
  const colQty = findColumn(headers, [
    /^amount$/i,
    /disposed amount/i,
    /^quantity$/i,
    /^units$/i,
    /sent amount/i,
    /sent quantity/i
  ]);
  const colDateAcq = findColumn(headers, [/date acquired/i, /^acquired$/i]);
  const colDateSold = findColumn(headers, [/date sold/i, /date disposed/i, /date of sale/i, /disposal date/i, /^date$/i]);
  const colProceeds = findColumn(headers, [/proceeds/i, /sale proceeds/i, /gross proceeds/i]);
  const colBasis = findColumn(headers, [/cost basis/i, /cost or other basis/i, /^cost$/i, /^basis$/i]);
  const colFee = findColumn(headers, [/^fee/i, /fees/i]);

  if (!colProceeds) {
    throw new Error(
      "Could not detect Proceeds column in tax-app CSV. Upload a Form 8949 / Capital Gains / Disposals CSV with a Proceeds column."
    );
  }

  const lots = [];
  for (const r of records) {
    const rawQty = colQty ? parseNumber(r[colQty]) : null;
    const rawAssetText = colAsset ? r[colAsset] : "";
    const { asset, quantity } = normalizeAsset(rawAssetText, rawQty);
    const proceeds = parseNumber(r[colProceeds]);
    if (proceeds === null && quantity === null) continue;

    const basis = colBasis ? parseNumber(r[colBasis]) : null;
    const fee = colFee ? parseNumber(r[colFee]) : null;
    const dateSoldMs = colDateSold ? parseDateUtcDay(r[colDateSold]) : null;
    const dateAcqMs = colDateAcq ? parseDateUtcDay(r[colDateAcq]) : null;

    lots.push({
      id: `taxapp-${r._rowNumber}`,
      rowNumber: r._rowNumber,
      asset,
      rawAsset: rawAssetText,
      quantity: quantity !== null ? Math.abs(quantity) : null,
      dateAcquiredUtc: dateAcqMs ? new Date(dateAcqMs).toISOString().slice(0, 10) : null,
      dateSoldMs,
      dateSoldUtc: dateSoldMs ? new Date(dateSoldMs).toISOString().slice(0, 10) : null,
      proceeds: proceeds ?? 0,
      basis,
      fee,
      isStablecoin: STABLECOINS.has(asset)
    });
  }

  return {
    headers,
    detectedColumns: {
      asset: colAsset,
      quantity: colQty,
      dateAcquired: colDateAcq,
      dateSold: colDateSold,
      proceeds: colProceeds,
      basis: colBasis,
      fee: colFee
    },
    lots
  };
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Reconciles a 2026 Form 1099-DA CSV against a Tax-App Form 8949 / Disposals CSV.
 * 100% deterministic client-side reconciliation. NOT tax or legal advice.
 */
export function reconcile1099DaDiff(form1099DaCsv, taxAppCsv) {
  const broker = parse1099DaCsv(form1099DaCsv);
  const taxApp = parseTaxAppCsv(taxAppCsv);

  const usedTaxAppIds = new Set();
  const matchedLots = [];
  const orphan1099Da = [];
  const flags = [];

  // Tier 1: Lot-level matching
  for (const bLot of broker.lots) {
    // Skip lot-level matching for optional aggregate rows (Box 11a) — handled in per-asset aggregate tier
    if (bLot.isAggregateRow) {
      flags.push({
        code: "stablecoin_aggregate_gap",
        severity: "info",
        asset: bLot.asset,
        row1099Da: bLot.rowNumber,
        message: `1099-DA row #${bLot.rowNumber} (${bLot.asset}) uses optional aggregate reporting (Box 11a: ${bLot.box11aReason || "aggregate"}). Reconcile at per-asset aggregate level rather than lot-by-lot.`
      });
      continue;
    }

    let bestCandidate = null;
    let bestScore = Infinity;

    for (const tLot of taxApp.lots) {
      if (usedTaxAppIds.has(tLot.id)) continue;
      if (tLot.asset !== bLot.asset) continue;

      // Date check: within +/- 1 day (UTC vs EST boundary)
      if (bLot.dateSoldMs !== null && tLot.dateSoldMs !== null) {
        if (Math.abs(bLot.dateSoldMs - tLot.dateSoldMs) > ONE_DAY_MS) continue;
      }

      // Quantity check: within +/- 0.1% (or 1e-6)
      let qtyRelDiff = 0;
      if (bLot.quantity !== null && tLot.quantity !== null) {
        const denom = Math.max(Math.abs(bLot.quantity), Math.abs(tLot.quantity), 1e-9);
        qtyRelDiff = Math.abs(bLot.quantity - tLot.quantity) / denom;
        if (qtyRelDiff > 0.001 && Math.abs(bLot.quantity - tLot.quantity) > 1e-6) continue;
      }

      const proceedsDiff = Math.abs(bLot.proceeds - tLot.proceeds);
      const proceedsRelDiff = proceedsDiff / Math.max(Math.abs(bLot.proceeds), 1);

      // Allow match if proceeds within $1 or within 3% (fee spread)
      if (proceedsDiff > 1.0 && proceedsRelDiff > 0.03) continue;

      const score = proceedsDiff + qtyRelDiff * 1000;
      if (score < bestScore) {
        bestScore = score;
        bestCandidate = tLot;
      }
    }

    if (bestCandidate) {
      usedTaxAppIds.add(bestCandidate.id);
      const proceedsDelta = round2(bLot.proceeds - bestCandidate.proceeds);
      const basisDelta =
        bLot.basis !== null && bestCandidate.basis !== null
          ? round2(bLot.basis - bestCandidate.basis)
          : null;

      const lotFlags = [];

      // Flag 1: Box 9 Noncovered / Blank Basis Trap
      if (bLot.box9Noncovered || bLot.basisBlank || (bLot.basis === 0 && (bestCandidate.basis || 0) > 0)) {
        lotFlags.push("box9_noncovered_zero_basis");
        flags.push({
          code: "box9_noncovered_zero_basis",
          severity: "warning",
          asset: bLot.asset,
          row1099Da: bLot.rowNumber,
          rowTaxApp: bestCandidate.rowNumber,
          message: `Row #${bLot.rowNumber} (${bLot.asset}, sold ${bLot.dateSoldUtc || "n/a"}): 1099-DA marks Box 9 Noncovered or leaves Box 1g basis blank/zero, while tax-app CSV reports basis of $${(bestCandidate.basis ?? 0).toFixed(2)}. Review Form 8949 basis adjustment with your CPA.`
        });
      }

      // Flag 2: Proceeds / Fee Spread (> $1)
      if (Math.abs(proceedsDelta) > 1.0) {
        lotFlags.push("fee_spread_proceeds_delta");
        flags.push({
          code: "fee_spread_proceeds_delta",
          severity: "warning",
          asset: bLot.asset,
          row1099Da: bLot.rowNumber,
          rowTaxApp: bestCandidate.rowNumber,
          message: `Row #${bLot.rowNumber} (${bLot.asset}): Proceeds differ by $${proceedsDelta.toFixed(2)} (1099-DA $${bLot.proceeds.toFixed(2)} vs Tax-App $${bestCandidate.proceeds.toFixed(2)}). Likely gross vs net-of-fee reporting spread.`
        });
      }

      matchedLots.push({
        asset: bLot.asset,
        dateSold1099Da: bLot.dateSoldUtc,
        dateSoldTaxApp: bestCandidate.dateSoldUtc,
        quantity1099Da: bLot.quantity,
        quantityTaxApp: bestCandidate.quantity,
        proceeds1099Da: round2(bLot.proceeds),
        proceedsTaxApp: round2(bestCandidate.proceeds),
        proceedsDelta,
        basis1099Da: bLot.basis !== null ? round2(bLot.basis) : null,
        basisTaxApp: bestCandidate.basis !== null ? round2(bestCandidate.basis) : null,
        basisDelta,
        box9Noncovered: bLot.box9Noncovered,
        flags: lotFlags
      });
    } else {
      orphan1099Da.push(bLot);
      flags.push({
        code: "orphan_1099da_disposal",
        severity: "high",
        asset: bLot.asset,
        row1099Da: bLot.rowNumber,
        message: `Unmatched 1099-DA sale (row #${bLot.rowNumber}): ${bLot.quantity ?? "?"} ${bLot.asset} sold ${bLot.dateSoldUtc || "n/a"} for $${bLot.proceeds.toFixed(2)} has no matching disposal in the tax-app CSV.`
      });
    }
  }

  const unmatchedTaxApp = taxApp.lots.filter((t) => !usedTaxAppIds.has(t.id));

  // Tier 2: Per-asset aggregate reconciliation
  const assetSet = new Set([
    ...broker.lots.map((l) => l.asset),
    ...taxApp.lots.map((l) => l.asset)
  ]);

  const byAsset = [];
  for (const asset of [...assetSet].sort()) {
    const bRows = broker.lots.filter((l) => l.asset === asset);
    const tRows = taxApp.lots.filter((l) => l.asset === asset);

    const bProceeds = round2(bRows.reduce((s, l) => s + l.proceeds, 0));
    const tProceeds = round2(tRows.reduce((s, l) => s + l.proceeds, 0));
    const bBasis = round2(bRows.reduce((s, l) => s + (l.basis ?? 0), 0));
    const tBasis = round2(tRows.reduce((s, l) => s + (l.basis ?? 0), 0));
    const bNoncoveredCount = bRows.filter((l) => l.box9Noncovered || l.basisBlank).length;
    const hasAggregateRow = bRows.some((l) => l.isAggregateRow);
    const isStablecoin = STABLECOINS.has(asset);

    const proceedsDelta = round2(bProceeds - tProceeds);
    const basisDelta = round2(bBasis - tBasis);

    if (isStablecoin && (hasAggregateRow || Math.abs(proceedsDelta) > 10 || bRows.length !== tRows.length)) {
      flags.push({
        code: "stablecoin_aggregate_gap",
        severity: "info",
        asset,
        message: `${asset} (qualifying stablecoin): 1099-DA has ${bRows.length} row(s) totaling $${bProceeds.toFixed(2)} vs Tax-App ${tRows.length} row(s) totaling $${tProceeds.toFixed(2)} (delta $${proceedsDelta.toFixed(2)}). Optional aggregate stablecoin reporting (Box 11a) commonly causes this divergence.`
      });
    }

    byAsset.push({
      asset,
      isStablecoin,
      hasAggregateRow,
      lots1099Da: bRows.length,
      lotsTaxApp: tRows.length,
      noncoveredLots1099Da: bNoncoveredCount,
      proceeds1099Da: bProceeds,
      proceedsTaxApp: tProceeds,
      proceedsDelta,
      basis1099Da: bBasis,
      basisTaxApp: tBasis,
      basisDelta
    });
  }

  const totals = {
    lots1099Da: broker.lots.length,
    lotsTaxApp: taxApp.lots.length,
    matchedLots: matchedLots.length,
    orphan1099DaCount: orphan1099Da.length,
    unmatchedTaxAppCount: unmatchedTaxApp.length,
    proceeds1099Da: round2(broker.lots.reduce((s, l) => s + l.proceeds, 0)),
    proceedsTaxApp: round2(taxApp.lots.reduce((s, l) => s + l.proceeds, 0)),
    proceedsDelta: round2(
      broker.lots.reduce((s, l) => s + l.proceeds, 0) -
        taxApp.lots.reduce((s, l) => s + l.proceeds, 0)
    ),
    basis1099Da: round2(broker.lots.reduce((s, l) => s + (l.basis ?? 0), 0)),
    basisTaxApp: round2(taxApp.lots.reduce((s, l) => s + (l.basis ?? 0), 0)),
    basisDelta: round2(
      broker.lots.reduce((s, l) => s + (l.basis ?? 0), 0) -
        taxApp.lots.reduce((s, l) => s + (l.basis ?? 0), 0)
    ),
    flagCounts: {
      high: flags.filter((f) => f.severity === "high").length,
      warning: flags.filter((f) => f.severity === "warning").length,
      info: flags.filter((f) => f.severity === "info").length
    }
  };

  return {
    disclaimer:
      "Data reconciliation aid only — not tax, legal, or accounting advice. Review flagged discrepancies with your CPA or tax preparer before filing Form 8949.",
    detectedColumns: {
      form1099Da: broker.detectedColumns,
      taxApp: taxApp.detectedColumns
    },
    totals,
    byAsset,
    matchedLots,
    orphan1099Da,
    unmatchedTaxApp,
    flags
  };
}
