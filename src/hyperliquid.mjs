export const HYPERLIQUID_INFO_URL = "https://api.hyperliquid.xyz/info";

export const SUPPORTED_YEARS = Object.freeze(["2026", "2025", "2024", "all"]);

const FILLS_PAGE_LIMIT = 2000;
const FUNDING_PAGE_LIMIT = 500;
const LEDGER_PAGE_LIMIT = 500;

export function isValidEvmAddress(address) {
  return /^0x[0-9a-fA-F]{40}$/.test(String(address || "").trim());
}

export function normalizeAddress(address) {
  return String(address || "").trim().toLowerCase();
}

export function getTaxYearBounds(year = "2026", nowMs = Date.now()) {
  const clean = String(year || "2026").trim().toLowerCase();
  if (clean === "all") {
    return {
      year: "all",
      startTime: 0,
      endTime: nowMs,
      label: "All available history"
    };
  }
  const y = Number.parseInt(clean, 10);
  if (!Number.isInteger(y) || y < 2023 || y > 2030) {
    throw new Error(`Unsupported tax year '${year}'. Expected 2024, 2025, 2026, or all.`);
  }
  return {
    year: String(y),
    startTime: Date.UTC(y, 0, 1, 0, 0, 0, 0),
    endTime: Date.UTC(y, 11, 31, 23, 59, 59, 999),
    label: `Tax Year ${y} (UTC)`
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toNum(val) {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}

export async function postHyperliquidInfo(
  body,
  {
    fetchFn = fetch,
    infoUrl = HYPERLIQUID_INFO_URL,
    maxRetries = 5,
    baseDelayMs = 800,
    sleepFn = sleep
  } = {}
) {
  let lastError = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const res = await fetchFn(infoUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "CipherHouse-TaxHistoryExport/1.0"
        },
        body: JSON.stringify(body)
      });

      if (res.status === 429 || (res.status >= 500 && res.status < 600)) {
        const retryAfter = Number(res.headers?.get?.("retry-after") || 0);
        const delay = retryAfter > 0
          ? retryAfter * 1000
          : Math.min(15000, baseDelayMs * Math.pow(2, attempt));
        lastError = new Error(`Hyperliquid API HTTP ${res.status} on ${body.type}`);
        if (attempt < maxRetries) {
          await sleepFn(delay);
          continue;
        }
        throw lastError;
      }

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`Hyperliquid API HTTP ${res.status} on ${body.type}: ${text.slice(0, 180)}`);
      }

      return await res.json();
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxRetries) {
        const delay = Math.min(10000, baseDelayMs * Math.pow(2, attempt));
        await sleepFn(delay);
        continue;
      }
      throw lastError;
    }
  }
  throw lastError || new Error(`Hyperliquid API failed for ${body.type}`);
}

export async function fetchSpotCoinMap(opts = {}) {
  try {
    const meta = await postHyperliquidInfo({ type: "spotMeta" }, opts);
    const tokens = Array.isArray(meta?.tokens) ? meta.tokens : [];
    const universe = Array.isArray(meta?.universe) ? meta.universe : [];
    const tokenByIndex = new Map();
    for (const t of tokens) {
      if (t && typeof t.index === "number" && t.name) {
        tokenByIndex.set(t.index, String(t.name));
      }
    }
    const pairMap = new Map();
    for (const pair of universe) {
      if (!pair || !pair.name || !Array.isArray(pair.tokens) || pair.tokens.length < 1) continue;
      const baseName = tokenByIndex.get(pair.tokens[0]) || pair.name;
      const quoteName = tokenByIndex.get(pair.tokens[1]) || "USDC";
      pairMap.set(String(pair.name), { base: baseName, quote: quoteName });
    }
    return pairMap;
  } catch {
    return new Map();
  }
}

export function resolveSpotCoin(coin, spotCoinMap = new Map()) {
  const raw = String(coin || "").trim();
  if (spotCoinMap.has(raw)) {
    return spotCoinMap.get(raw);
  }
  if (raw.includes("/")) {
    const [base, quote] = raw.split("/");
    return { base: base.trim(), quote: (quote || "USDC").trim() };
  }
  return { base: raw, quote: "USDC" };
}

export function isSpotFill(fill) {
  const dir = String(fill?.dir || "").trim();
  const coin = String(fill?.coin || "").trim();
  return dir === "Buy" || dir === "Sell" || coin.startsWith("@") || coin.includes("/");
}

/**
 * Paginates userFillsByTime oldest-first from startTime to endTime.
 * Deduplicates by `tid` (trade id) so fills sharing the same millisecond are never dropped.
 */
export async function fetchAllFills(
  address,
  {
    startTime = 0,
    endTime = Date.now(),
    maxPages = 15,
    pageDelayMs = 150,
    sleepFn = sleep,
    ...opts
  } = {}
) {
  const user = normalizeAddress(address);
  const seen = new Set();
  const all = [];
  let cursor = startTime;
  let pages = 0;
  let hitPageLimit = false;

  while (pages < maxPages) {
    if (pages > 0 && pageDelayMs > 0) {
      await sleepFn(pageDelayMs);
    }
    const page = await postHyperliquidInfo(
      { type: "userFillsByTime", user, startTime: cursor, endTime },
      { sleepFn, ...opts }
    );
    pages += 1;

    if (!Array.isArray(page) || page.length === 0) break;

    let added = 0;
    let maxTime = cursor;
    for (const fill of page) {
      if (!fill || typeof fill.time !== "number") continue;
      if (fill.time < startTime || fill.time > endTime) continue;
      const key =
        fill.tid !== undefined && fill.tid !== null
          ? `tid:${fill.tid}`
          : `${fill.time}:${fill.coin}:${fill.px}:${fill.sz}:${fill.oid}:${fill.hash}`;
      if (!seen.has(key)) {
        seen.add(key);
        all.push(fill);
        added += 1;
      }
      if (fill.time > maxTime) maxTime = fill.time;
    }

    if (page.length < FILLS_PAGE_LIMIT) break;
    if (added === 0) {
      if (maxTime >= endTime) break;
      cursor = maxTime + 1;
    } else {
      cursor = maxTime;
    }

    if (pages >= maxPages) {
      hitPageLimit = true;
    }
  }

  all.sort((a, b) => a.time - b.time || (Number(a.tid || 0) - Number(b.tid || 0)));
  return { fills: all, pages, hitPageLimit };
}

/**
 * Paginates userFunding oldest-first from startTime to endTime (500 rows/page).
 */
export async function fetchAllFunding(
  address,
  {
    startTime = 0,
    endTime = Date.now(),
    maxPages = 25,
    pageDelayMs = 120,
    sleepFn = sleep,
    ...opts
  } = {}
) {
  const user = normalizeAddress(address);
  const seen = new Set();
  const all = [];
  let cursor = startTime;
  let pages = 0;
  let hitPageLimit = false;

  while (pages < maxPages) {
    if (pages > 0 && pageDelayMs > 0) {
      await sleepFn(pageDelayMs);
    }
    const page = await postHyperliquidInfo(
      { type: "userFunding", user, startTime: cursor, endTime },
      { sleepFn, ...opts }
    );
    pages += 1;

    if (!Array.isArray(page) || page.length === 0) break;

    let added = 0;
    let maxTime = cursor;
    for (const item of page) {
      if (!item || typeof item.time !== "number") continue;
      if (item.time < startTime || item.time > endTime) continue;
      const d = item.delta || {};
      const key = `${item.time}:${d.coin || ""}:${d.usdc || ""}:${d.szi || ""}:${d.fundingRate || ""}`;
      if (!seen.has(key)) {
        seen.add(key);
        all.push(item);
        added += 1;
      }
      if (item.time > maxTime) maxTime = item.time;
    }

    if (page.length < FUNDING_PAGE_LIMIT) break;
    if (added === 0) {
      if (maxTime >= endTime) break;
      cursor = maxTime + 1;
    } else {
      cursor = maxTime;
    }

    if (pages >= maxPages) {
      hitPageLimit = true;
    }
  }

  all.sort((a, b) => a.time - b.time);
  return { funding: all, pages, hitPageLimit };
}

/**
 * Paginates userNonFundingLedgerUpdates oldest-first from startTime to endTime.
 */
export async function fetchAllLedgerUpdates(
  address,
  {
    startTime = 0,
    endTime = Date.now(),
    maxPages = 15,
    pageDelayMs = 120,
    sleepFn = sleep,
    ...opts
  } = {}
) {
  const user = normalizeAddress(address);
  const seen = new Set();
  const all = [];
  let cursor = startTime;
  let pages = 0;
  let hitPageLimit = false;

  while (pages < maxPages) {
    if (pages > 0 && pageDelayMs > 0) {
      await sleepFn(pageDelayMs);
    }
    const page = await postHyperliquidInfo(
      { type: "userNonFundingLedgerUpdates", user, startTime: cursor, endTime },
      { sleepFn, ...opts }
    );
    pages += 1;

    if (!Array.isArray(page) || page.length === 0) break;

    let added = 0;
    let maxTime = cursor;
    for (const item of page) {
      if (!item || typeof item.time !== "number") continue;
      if (item.time < startTime || item.time > endTime) continue;
      const d = item.delta || {};
      const key = `${item.time}:${item.hash || ""}:${d.type || ""}:${d.usdc || d.amount || ""}:${d.token || ""}`;
      if (!seen.has(key)) {
        seen.add(key);
        all.push(item);
        added += 1;
      }
      if (item.time > maxTime) maxTime = item.time;
    }

    if (page.length < LEDGER_PAGE_LIMIT) break;
    if (added === 0) {
      if (maxTime >= endTime) break;
      cursor = maxTime + 1;
    } else {
      cursor = maxTime;
    }

    if (pages >= maxPages) {
      hitPageLimit = true;
    }
  }

  all.sort((a, b) => a.time - b.time);
  return { ledger: all, pages, hitPageLimit };
}

/**
 * Truncation Auditor:
 * Compares the earliest available fill from Hyperliquid's public API against
 * the earliest funding payment and earliest non-funding ledger entry.
 *
 * A funding payment occurring before the earliest returned fill proves that
 * earlier fills existed and were pruned by Hyperliquid's ~10k rolling fills cap.
 */
export function auditTruncation({
  earliestAvailableFillMs = null,
  earliestAvailableFundingMs = null,
  earliestAvailableLedgerMs = null,
  totalAvailableFillsCount = 0,
  yearBounds = null
}) {
  const activityCandidates = [earliestAvailableFundingMs, earliestAvailableLedgerMs].filter(
    (t) => typeof t === "number" && Number.isFinite(t)
  );
  const earliestActivityMs = activityCandidates.length > 0 ? Math.min(...activityCandidates) : null;

  const ONE_DAY_MS = 24 * 60 * 60 * 1000;
  let isTruncated = false;
  let reason = "none";

  if (
    typeof earliestAvailableFillMs === "number" &&
    typeof earliestAvailableFundingMs === "number" &&
    earliestAvailableFillMs > earliestAvailableFundingMs + ONE_DAY_MS
  ) {
    isTruncated = true;
    reason = "funding_predates_earliest_fill";
  } else if (
    earliestAvailableFillMs === null &&
    typeof earliestAvailableFundingMs === "number"
  ) {
    isTruncated = true;
    reason = "funding_exists_without_fills";
  } else if (
    typeof earliestAvailableFillMs === "number" &&
    typeof earliestActivityMs === "number" &&
    totalAvailableFillsCount >= 9500 &&
    earliestAvailableFillMs > earliestActivityMs + ONE_DAY_MS
  ) {
    isTruncated = true;
    reason = "rolling_cap_reached";
  }

  const missingRangeStartMs = isTruncated ? earliestActivityMs : null;
  const missingRangeEndMs = isTruncated ? earliestAvailableFillMs : null;
  const missingDaysEstimate =
    isTruncated && missingRangeStartMs !== null && missingRangeEndMs !== null
      ? Math.max(1, Math.round((missingRangeEndMs - missingRangeStartMs) / ONE_DAY_MS))
      : 0;

  let affectsSelectedYear = false;
  if (isTruncated && yearBounds) {
    if (yearBounds.year === "all") {
      affectsSelectedYear = true;
    } else if (missingRangeStartMs !== null && missingRangeEndMs !== null) {
      affectsSelectedYear =
        missingRangeStartMs <= yearBounds.endTime && missingRangeEndMs >= yearBounds.startTime;
    } else if (missingRangeStartMs !== null) {
      affectsSelectedYear = missingRangeStartMs <= yearBounds.endTime;
    }
  }

  const earliestFillDate = earliestAvailableFillMs
    ? new Date(earliestAvailableFillMs).toISOString().slice(0, 10)
    : null;
  const missingStartDate = missingRangeStartMs
    ? new Date(missingRangeStartMs).toISOString().slice(0, 10)
    : null;

  let warningMessage = null;
  if (isTruncated && earliestFillDate) {
    warningMessage = missingStartDate
      ? `Fills before ${earliestFillDate} are not available from Hyperliquid's public API. Estimated missing fills range: ${missingStartDate} to ${earliestFillDate} (~${missingDaysEstimate} days). Funding and ledger updates remain complete.`
      : `Fills before ${earliestFillDate} are not available from Hyperliquid's public API. Funding and ledger updates remain complete.`;
  } else if (isTruncated) {
    warningMessage =
      "Historical fills are not available from Hyperliquid's public API for this period, even though funding payments exist. Funding and ledger updates remain complete.";
  }

  return {
    isTruncated,
    reason,
    affectsSelectedYear,
    earliestFillUtc: earliestAvailableFillMs ? new Date(earliestAvailableFillMs).toISOString() : null,
    earliestFundingUtc: earliestAvailableFundingMs
      ? new Date(earliestAvailableFundingMs).toISOString()
      : null,
    earliestLedgerUtc: earliestAvailableLedgerMs
      ? new Date(earliestAvailableLedgerMs).toISOString()
      : null,
    earliestAccountActivityUtc: earliestActivityMs
      ? new Date(earliestActivityMs).toISOString()
      : null,
    missingRangeStartUtc: missingRangeStartMs ? new Date(missingRangeStartMs).toISOString() : null,
    missingRangeEndUtc: missingRangeEndMs ? new Date(missingRangeEndMs).toISOString() : null,
    missingDaysEstimate,
    warningMessage
  };
}

export function summarizeHistory({ fills = [], funding = [], ledger = [] }) {
  let perpFillCount = 0;
  let spotFillCount = 0;
  let totalVolumeUsd = 0;
  let totalClosedPnlUsdc = 0;
  let totalFeesPaidUsdc = 0;
  let totalMakerRebatesUsdc = 0;
  let netFeesUsdc = 0;
  const nonUsdcFees = {};

  let minMs = Infinity;
  let maxMs = -Infinity;

  for (const f of fills) {
    if (typeof f.time === "number") {
      if (f.time < minMs) minMs = f.time;
      if (f.time > maxMs) maxMs = f.time;
    }
    if (isSpotFill(f)) {
      spotFillCount += 1;
    } else {
      perpFillCount += 1;
    }
    const px = toNum(f.px);
    const sz = toNum(f.sz);
    totalVolumeUsd += Math.abs(px * sz);
    totalClosedPnlUsdc += toNum(f.closedPnl);

    const fee = toNum(f.fee);
    const feeToken = String(f.feeToken || "USDC").trim().toUpperCase();
    if (feeToken === "USDC") {
      netFeesUsdc += fee;
      if (fee > 0) totalFeesPaidUsdc += fee;
      if (fee < 0) totalMakerRebatesUsdc += Math.abs(fee);
    } else if (fee !== 0) {
      nonUsdcFees[feeToken] = round6((nonUsdcFees[feeToken] || 0) + fee);
    }
  }

  let totalFundingReceivedUsdc = 0;
  let totalFundingPaidUsdc = 0;
  let netFundingUsdc = 0;

  for (const item of funding) {
    if (typeof item.time === "number") {
      if (item.time < minMs) minMs = item.time;
      if (item.time > maxMs) maxMs = item.time;
    }
    const usdc = toNum(item?.delta?.usdc);
    netFundingUsdc += usdc;
    if (usdc > 0) totalFundingReceivedUsdc += usdc;
    if (usdc < 0) totalFundingPaidUsdc += Math.abs(usdc);
  }

  let totalDepositsUsdc = 0;
  let totalWithdrawalsUsdc = 0;
  let internalTransfersCount = 0;
  const ledgerTypeCounts = {};

  for (const item of ledger) {
    if (typeof item.time === "number") {
      if (item.time < minMs) minMs = item.time;
      if (item.time > maxMs) maxMs = item.time;
    }
    const type = String(item?.delta?.type || "unknown");
    ledgerTypeCounts[type] = (ledgerTypeCounts[type] || 0) + 1;
    if (type === "deposit") {
      totalDepositsUsdc += toNum(item.delta.usdc);
    } else if (type === "withdraw") {
      totalWithdrawalsUsdc += toNum(item.delta.usdc);
    } else if (type === "accountClassTransfer") {
      internalTransfersCount += 1;
    }
  }

  const netRealizedUsdc = totalClosedPnlUsdc - netFeesUsdc + netFundingUsdc;

  return {
    fillCount: fills.length,
    perpFillCount,
    spotFillCount,
    fundingCount: funding.length,
    ledgerCount: ledger.length,
    internalTransfersCount,
    ledgerTypeCounts,
    totalVolumeUsd: round6(totalVolumeUsd),
    totalClosedPnlUsdc: round6(totalClosedPnlUsdc),
    totalFeesPaidUsdc: round6(totalFeesPaidUsdc),
    totalMakerRebatesUsdc: round6(totalMakerRebatesUsdc),
    netFeesUsdc: round6(netFeesUsdc),
    nonUsdcFees,
    totalFundingReceivedUsdc: round6(totalFundingReceivedUsdc),
    totalFundingPaidUsdc: round6(totalFundingPaidUsdc),
    netFundingUsdc: round6(netFundingUsdc),
    totalDepositsUsdc: round6(totalDepositsUsdc),
    totalWithdrawalsUsdc: round6(totalWithdrawalsUsdc),
    netRealizedUsdc: round6(netRealizedUsdc),
    dateRangeStartUtc: Number.isFinite(minMs) ? new Date(minMs).toISOString() : null,
    dateRangeEndUtc: Number.isFinite(maxMs) ? new Date(maxMs).toISOString() : null
  };
}

/**
 * End-to-end Hyperliquid history fetch + truncation audit for a given address and tax year.
 */
export async function fetchHyperliquidTaxHistory(
  address,
  {
    year = "2026",
    nowMs = Date.now(),
    fetchFn = fetch,
    infoUrl = HYPERLIQUID_INFO_URL,
    maxFillPages = 15,
    maxFundingPages = 25,
    maxLedgerPages = 15,
    pageDelayMs = 150,
    sleepFn = sleep,
    includePortfolio = false
  } = {}
) {
  if (!isValidEvmAddress(address)) {
    throw new Error("Invalid Hyperliquid address. Expected a 42-character 0x EVM address.");
  }
  const user = normalizeAddress(address);
  const yearBounds = getTaxYearBounds(year, nowMs);
  const callOpts = { fetchFn, infoUrl, sleepFn };

  // Fetch spotMeta in parallel with earliest probes (when year != all) to save latency
  const spotCoinMapPromise = fetchSpotCoinMap(callOpts);

  // Fetch selected year data sequentially to stay polite to HL's 1,200 weight/min IP limit
  const fillsRes = await fetchAllFills(user, {
    startTime: yearBounds.startTime,
    endTime: yearBounds.endTime,
    maxPages: maxFillPages,
    pageDelayMs,
    ...callOpts
  });

  const fundingRes = await fetchAllFunding(user, {
    startTime: yearBounds.startTime,
    endTime: yearBounds.endTime,
    maxPages: maxFundingPages,
    pageDelayMs,
    ...callOpts
  });

  const ledgerRes = await fetchAllLedgerUpdates(user, {
    startTime: yearBounds.startTime,
    endTime: yearBounds.endTime,
    maxPages: maxLedgerPages,
    pageDelayMs,
    ...callOpts
  });

  // For accurate truncation detection across the whole account, probe earliest timestamps from t=0
  let earliestAvailableFillMs = fillsRes.fills[0]?.time ?? null;
  let earliestAvailableFundingMs = fundingRes.funding[0]?.time ?? null;
  let earliestAvailableLedgerMs = ledgerRes.ledger[0]?.time ?? null;

  if (yearBounds.year !== "all") {
    const [probeFills, probeFunding, probeLedger] = await Promise.all([
      postHyperliquidInfo({ type: "userFillsByTime", user, startTime: 0 }, callOpts).catch(() => []),
      postHyperliquidInfo({ type: "userFunding", user, startTime: 0 }, callOpts).catch(() => []),
      postHyperliquidInfo({ type: "userNonFundingLedgerUpdates", user, startTime: 0 }, callOpts).catch(() => [])
    ]);
    if (Array.isArray(probeFills) && probeFills.length > 0 && typeof probeFills[0]?.time === "number") {
      earliestAvailableFillMs =
        earliestAvailableFillMs === null
          ? probeFills[0].time
          : Math.min(earliestAvailableFillMs, probeFills[0].time);
    }
    if (Array.isArray(probeFunding) && probeFunding.length > 0 && typeof probeFunding[0]?.time === "number") {
      earliestAvailableFundingMs =
        earliestAvailableFundingMs === null
          ? probeFunding[0].time
          : Math.min(earliestAvailableFundingMs, probeFunding[0].time);
    }
    if (Array.isArray(probeLedger) && probeLedger.length > 0 && typeof probeLedger[0]?.time === "number") {
      earliestAvailableLedgerMs =
        earliestAvailableLedgerMs === null
          ? probeLedger[0].time
          : Math.min(earliestAvailableLedgerMs, probeLedger[0].time);
    }
  }

  const spotCoinMap = await spotCoinMapPromise;
  let portfolio = null;
  if (includePortfolio) {
    portfolio = await postHyperliquidInfo({ type: "portfolio", user }, callOpts).catch(() => null);
  }

  const truncation = auditTruncation({
    earliestAvailableFillMs,
    earliestAvailableFundingMs,
    earliestAvailableLedgerMs,
    totalAvailableFillsCount: fillsRes.fills.length,
    yearBounds
  });

  const summary = summarizeHistory({
    fills: fillsRes.fills,
    funding: fundingRes.funding,
    ledger: ledgerRes.ledger
  });

  return {
    venue: "hyperliquid",
    address: user,
    year: yearBounds.year,
    yearLabel: yearBounds.label,
    fetchedAtUtc: new Date(nowMs).toISOString(),
    fills: fillsRes.fills,
    funding: fundingRes.funding,
    ledger: ledgerRes.ledger,
    spotCoinMap,
    portfolio,
    pagination: {
      fillPages: fillsRes.pages,
      fundingPages: fundingRes.pages,
      ledgerPages: ledgerRes.pages,
      hitPageLimit: fillsRes.hitPageLimit || fundingRes.hitPageLimit || ledgerRes.hitPageLimit
    },
    truncation,
    summary
  };
}
