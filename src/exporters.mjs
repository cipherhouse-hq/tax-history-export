import { isSpotFill, resolveSpotCoin } from "./hyperliquid.mjs";

export const EXPORT_FORMATS = Object.freeze([
  "koinly",
  "awaken",
  "awaken_standard",
  "cointracker",
  "generic"
]);

/**
 * Hyperliquid Hyperunit 1:1 wrapped spot tokens.
 * Tax apps (Koinly, CoinTracker, Awaken) often resolve "UBTC" etc. to unrelated
 * microcap tokens (~$1), distorting cost basis by ~60,000x. We map these 1:1 to
 * their underlying tickers for tax-app exports while preserving the original
 * Hyperliquid token in row notes and in the Generic audit CSV.
 */
export const HYPERUNIT_WRAPPED_MAP = Object.freeze({
  UBTC: "BTC",
  UETH: "ETH",
  USOL: "SOL",
  UFART: "FARTCOIN",
  UPUMP: "PUMP",
  UXPL: "XPL",
  UBONK: "BONK",
  UENA: "ENA",
  UAAVE: "AAVE",
  ULINK: "LINK",
  UUNI: "UNI",
  UDOGE: "DOGE",
  UXRP: "XRP",
  UADA: "ADA",
  USUI: "SUI",
  UPEPE: "PEPE",
  UARB: "ARB",
  UOP: "OP",
  UAVAX: "AVAX"
});

export function mapExternalTaxTicker(token) {
  const raw = String(token || "").trim().toUpperCase();
  if (raw && Object.prototype.hasOwnProperty.call(HYPERUNIT_WRAPPED_MAP, raw)) {
    return {
      ticker: HYPERUNIT_WRAPPED_MAP[raw],
      originalToken: raw,
      wasWrapped: true
    };
  }
  return {
    ticker: raw || "USDC",
    originalToken: raw || "USDC",
    wasWrapped: false
  };
}

function toNum(val) {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function round8(n) {
  return Math.round(n * 1e8) / 1e8;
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

function normAddr(addr) {
  return String(addr || "").trim().toLowerCase();
}

/**
 * Splits a position-flip fill ("Short > Long" or "Long > Short") into:
 *   1. Close leg (size = |startPosition|, 100% of closedPnl, proportional fee)
 *   2. Open leg  (size = sz - |startPosition|, closedPnl = 0, remainder fee)
 * Fee subtraction guarantees closeFee + openFee === originalFee with zero rounding drift.
 */
export function expandFlipFill(fill) {
  const dir = String(fill?.dir || "").trim();
  const isShortToLong = dir === "Short > Long";
  const isLongToShort = dir === "Long > Short";
  if (!isShortToLong && !isLongToShort) {
    return [fill];
  }

  const totalSz = Math.abs(toNum(fill.sz));
  const closeSz = Math.abs(toNum(fill.startPosition));
  const openSz = round8(totalSz - closeSz);

  if (!(closeSz > 1e-12 && openSz > 1e-12 && totalSz > 1e-12)) {
    return [fill];
  }

  const totalFee = toNum(fill.fee);
  const closeFee = round8(totalFee * (closeSz / totalSz));
  const openFee = round8(totalFee - closeFee);

  const closeLeg = {
    ...fill,
    sz: fmtNum(closeSz),
    dir: isShortToLong ? "Close Short" : "Close Long",
    closedPnl: fill.closedPnl ?? "0",
    fee: fmtNum(closeFee),
    _splitNote: `split close leg of ${dir}`
  };

  const openLeg = {
    ...fill,
    sz: fmtNum(openSz),
    startPosition: "0",
    dir: isShortToLong ? "Open Long" : "Open Short",
    closedPnl: "0",
    fee: fmtNum(openFee),
    _splitNote: `split open leg of ${dir}`
  };

  return [closeLeg, openLeg];
}

/**
 * Normalizes any Hyperliquid userNonFundingLedgerUpdates entry into a canonical structure
 * so NO ledger type or its fee is ever silently dropped in any export format.
 */
export function normalizeLedgerEvent(item, walletAddress = "") {
  const d = item?.delta || {};
  const type = String(d.type || "ledger").trim();
  const me = normAddr(walletAddress);
  const userAddr = normAddr(d.user);
  const destAddr = normAddr(d.destination);
  const txHash = cleanTxHash(item?.hash);

  const rawFee = Math.abs(toNum(d.fee));
  const commissionFee = Math.abs(toNum(d.commission));
  const nativeFee = Math.abs(toNum(d.nativeTokenFee));
  const fee = rawFee > 0 ? rawFee : commissionFee > 0 ? commissionFee : nativeFee;
  const feeCurrency =
    rawFee > 0
      ? String(d.feeToken || "USDC").trim().toUpperCase() || "USDC"
      : commissionFee > 0
        ? "USDC"
        : nativeFee > 0
          ? String(d.token || "USDC").trim().toUpperCase() || "USDC"
          : "USDC";

  const isIncoming = (() => {
    if (me && destAddr && destAddr === me && userAddr !== me) return true;
    if (me && userAddr && userAddr === me && destAddr !== me) return false;
    return Boolean(destAddr && !userAddr);
  })();

  if (type === "deposit") {
    const amt = Math.abs(toNum(d.usdc));
    return {
      type,
      direction: "receive",
      token: "USDC",
      amount: amt,
      usdcValue: amt,
      usdWorth: amt,
      fee,
      feeCurrency,
      koinlyLabel: "",
      cointrackerTag: "",
      awakenStandardTag: "",
      awakenPnl: 0,
      txHash,
      description: "Hyperliquid Deposit"
    };
  }

  if (type === "withdraw") {
    const amt = Math.abs(toNum(d.usdc));
    return {
      type,
      direction: "send",
      token: "USDC",
      amount: amt,
      usdcValue: -amt,
      usdWorth: amt,
      fee,
      feeCurrency,
      koinlyLabel: "",
      cointrackerTag: "",
      awakenStandardTag: "",
      awakenPnl: 0,
      txHash,
      description: "Hyperliquid Withdrawal"
    };
  }

  if (type === "spotTransfer" || type === "send") {
    const token = String(d.token || "USDC").trim().toUpperCase() || "USDC";
    const amt = Math.abs(toNum(d.amount ?? d.usdc));
    const usdcVal = Math.abs(toNum(d.usdcValue ?? (token === "USDC" ? amt : 0)));
    const dir = isIncoming ? "receive" : "send";
    return {
      type,
      direction: dir,
      token,
      amount: amt,
      usdcValue: dir === "receive" ? usdcVal : -usdcVal,
      usdWorth: usdcVal > 0 ? usdcVal : null,
      fee,
      feeCurrency,
      koinlyLabel: "",
      cointrackerTag: "",
      awakenStandardTag: "",
      awakenPnl: 0,
      txHash,
      description: `Hyperliquid ${type} (${dir === "receive" ? "in" : "out"} ${token})`
    };
  }

  if (type === "internalTransfer" || type === "subAccountTransfer") {
    const amt = Math.abs(toNum(d.usdc ?? d.amount));
    const dir = isIncoming ? "receive" : "send";
    return {
      type,
      direction: dir,
      token: "USDC",
      amount: amt,
      usdcValue: dir === "receive" ? amt : -amt,
      usdWorth: amt,
      fee,
      feeCurrency,
      koinlyLabel: "",
      cointrackerTag: "",
      awakenStandardTag: "",
      awakenPnl: 0,
      txHash,
      description: `Hyperliquid ${type} (${dir === "receive" ? "in" : "out"})`
    };
  }

  if (type === "accountClassTransfer") {
    const amt = Math.abs(toNum(d.usdc ?? d.amount));
    const dirLabel = d.toPerp ? "Spot -> Perp" : "Perp -> Spot";
    return {
      type,
      direction: "internal",
      token: "USDC",
      amount: amt,
      usdcValue: 0,
      usdWorth: amt,
      fee,
      feeCurrency,
      koinlyLabel: "",
      cointrackerTag: "",
      awakenStandardTag: "",
      awakenPnl: 0,
      txHash,
      description: `Hyperliquid Internal Transfer (${dirLabel})`
    };
  }

  if (type === "cStakingTransfer") {
    const token = String(d.token || "HYPE").trim().toUpperCase();
    const amt = Math.abs(toNum(d.amount ?? d.usdc));
    const dir = d.isDeposit ? "send" : "receive";
    return {
      type,
      direction: dir,
      token,
      amount: amt,
      usdcValue: 0,
      usdWorth: null,
      fee,
      feeCurrency,
      koinlyLabel: d.isDeposit ? "to pool" : "from pool",
      cointrackerTag: "",
      awakenStandardTag: "",
      awakenPnl: 0,
      txHash,
      description: `Hyperliquid Staking ${d.isDeposit ? "Deposit" : "Withdrawal"} (${token})`
    };
  }

  if (type === "vaultDeposit" || type === "vaultCreate") {
    const amt = Math.abs(toNum(d.usdc ?? d.amount));
    return {
      type,
      direction: "send",
      token: "USDC",
      amount: amt,
      usdcValue: -amt,
      usdWorth: amt,
      fee,
      feeCurrency,
      koinlyLabel: "to pool",
      cointrackerTag: "",
      awakenStandardTag: "",
      awakenPnl: 0,
      txHash,
      description: `Hyperliquid ${type}`
    };
  }

  if (type === "vaultWithdraw") {
    const amt = Math.abs(toNum(d.netWithdrawnUsd ?? d.usdc ?? d.amount));
    return {
      type,
      direction: "receive",
      token: "USDC",
      amount: amt,
      usdcValue: amt,
      usdWorth: amt,
      fee,
      feeCurrency,
      koinlyLabel: "from pool",
      cointrackerTag: "",
      awakenStandardTag: "",
      awakenPnl: 0,
      txHash,
      description: "Hyperliquid Vault Withdrawal"
    };
  }

  if (type === "vaultDistribution" || type === "rewardsClaim") {
    const token = String(d.token || "USDC").trim().toUpperCase();
    const amt = Math.abs(toNum(d.amount ?? d.usdc));
    return {
      type,
      direction: "receive",
      token,
      amount: amt,
      usdcValue: token === "USDC" ? amt : 0,
      usdWorth: token === "USDC" ? amt : null,
      fee,
      feeCurrency,
      koinlyLabel: "reward",
      cointrackerTag: "airdrop",
      awakenStandardTag: "claim_rewards",
      awakenPnl: token === "USDC" ? amt : 0,
      txHash,
      description: `Hyperliquid ${type}`
    };
  }

  if (type === "spotGenesis") {
    const token = String(d.token || "USDC").trim().toUpperCase();
    const amt = Math.abs(toNum(d.amount ?? d.usdc));
    return {
      type,
      direction: "receive",
      token,
      amount: amt,
      usdcValue: token === "USDC" ? amt : 0,
      usdWorth: token === "USDC" ? amt : null,
      fee,
      feeCurrency,
      koinlyLabel: "airdrop",
      cointrackerTag: "airdrop",
      awakenStandardTag: "airdrop",
      awakenPnl: 0,
      txHash,
      description: `Hyperliquid Spot Genesis (${token})`
    };
  }

  if (type === "liquidation") {
    const lossVal = toNum(d.usdc ?? d.accountValue ?? 0);
    const amt = Math.abs(lossVal);
    return {
      type,
      direction: "send",
      token: "USDC",
      amount: amt,
      usdcValue: -amt,
      usdWorth: amt,
      fee,
      feeCurrency,
      koinlyLabel: "realized gain",
      cointrackerTag: "margin loss",
      awakenStandardTag: "",
      awakenPnl: -amt,
      txHash,
      description: `Hyperliquid Liquidation (${d.leverageType || "perp"})`
    };
  }

  const rawVal = toNum(d.usdc ?? d.amount ?? 0);
  const token = String(d.token || "USDC").trim().toUpperCase();
  const dir = rawVal < 0 ? "send" : "receive";
  return {
    type,
    direction: dir,
    token,
    amount: Math.abs(rawVal),
    usdcValue: token === "USDC" ? rawVal : 0,
    usdWorth: token === "USDC" ? Math.abs(rawVal) : null,
    fee,
    feeCurrency,
    koinlyLabel: "",
    cointrackerTag: "",
    awakenStandardTag: "",
    awakenPnl: 0,
    txHash,
    description: `Hyperliquid Ledger (${type})`
  };
}

/**
 * Builds a unified chronological timeline of events (with position-flip fills
 * split into separate close + open legs) so every exporter processes fills,
 * funding, and ledger updates in deterministic UTC order.
 */
function buildChronologicalEvents(history) {
  const events = [];
  for (const rawFill of history.fills || []) {
    const legs = expandFlipFill(rawFill);
    legs.forEach((leg, legIdx) => {
      events.push({
        kind: "fill",
        time: leg.time,
        tie: Number(leg.tid || 0) * 10 + legIdx,
        data: leg
      });
    });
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
      const feeTokenMapped = mapExternalTaxTicker(f.feeToken || "USDC");
      const feeToken = feeTokenMapped.ticker;
      const txHash = cleanTxHash(f.hash);
      const dir = String(f.dir || "");
      const splitSuffix = f._splitNote ? ` [${f._splitNote}]` : "";

      if (isSpotFill(f)) {
        const pair = resolveSpotCoin(f.coin, spotCoinMap);
        const baseMapped = mapExternalTaxTicker(pair.base);
        const quoteMapped = mapExternalTaxTicker(pair.quote);
        const wrapNote = baseMapped.wasWrapped
          ? ` [Hyperunit ${baseMapped.originalToken} mapped 1:1 to ${baseMapped.ticker}]`
          : "";
        const notional = px * sz;
        const feeAmt = fee > 0 ? fmtOptNum(fee) : "";
        const feeCur = fee > 0 ? feeToken : "";
        const netWorthAmt = quoteMapped.ticker === "USDC" && notional > 0 ? fmtOptNum(notional, 6) : "";
        const netWorthCur = netWorthAmt ? "USD" : "";

        if (dir === "Buy") {
          rows.push([
            date,
            fmtNum(notional),
            quoteMapped.ticker,
            fmtNum(sz),
            baseMapped.ticker,
            feeAmt,
            feeCur,
            netWorthAmt,
            netWorthCur,
            "",
            `Hyperliquid Spot Buy ${baseMapped.ticker}/${quoteMapped.ticker} @ ${px}${wrapNote}`,
            txHash
          ]);
        } else {
          rows.push([
            date,
            fmtNum(sz),
            baseMapped.ticker,
            fmtNum(notional),
            quoteMapped.ticker,
            feeAmt,
            feeCur,
            netWorthAmt,
            netWorthCur,
            "",
            `Hyperliquid Spot Sell ${baseMapped.ticker}/${quoteMapped.ticker} @ ${px}${wrapNote}`,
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
            `Hyperliquid Spot Maker Rebate ${baseMapped.ticker}/${quoteMapped.ticker}`,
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
          `Hyperliquid Perp ${dir} ${f.coin} sz=${sz} px=${px}${splitSuffix}`,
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
          `Hyperliquid Perp ${dir} ${f.coin} sz=${sz} px=${px}${splitSuffix}`,
          txHash
        ]);
      } else if (fee > 0) {
        rows.push([
          date,
          "0",
          "USDC",
          "",
          "",
          fmtNum(fee),
          feeToken,
          "",
          "",
          "cost",
          `Hyperliquid Perp Fee (${dir} ${f.coin} sz=${sz} px=${px})${splitSuffix}`,
          txHash
        ]);
      } else if (fee < 0) {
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
          `Hyperliquid Perp Maker Rebate (${dir} ${f.coin} sz=${sz} px=${px})${splitSuffix}`,
          txHash
        ]);
      } else {
        rows.push([
          date,
          "0",
          "USDC",
          "",
          "",
          "",
          "",
          "",
          "",
          "",
          `Hyperliquid Perp ${dir} ${f.coin} sz=${sz} px=${px} (zero fee)${splitSuffix}`,
          txHash
        ]);
      }

      if (closedPnl !== 0 && fee < 0) {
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
          `Hyperliquid Perp Maker Rebate (${dir} ${f.coin} sz=${sz} px=${px})${splitSuffix}`,
          txHash
        ]);
      }
      continue;
    }

    if (ev.kind === "funding") {
      const d = ev.data.delta || {};
      const usdc = toNum(d.usdc);
      const desc = `Hyperliquid Funding ${d.coin || ""} rate=${d.fundingRate || ""}`.trim();
      if (usdc >= 0) {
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
      const lg = normalizeLedgerEvent(ev.data, history.address);
      const tokenMapped = mapExternalTaxTicker(lg.token);
      const feeCurMapped = mapExternalTaxTicker(lg.feeCurrency);
      const feeAmt = lg.fee > 0 ? fmtOptNum(lg.fee) : "";
      const feeCur = lg.fee > 0 ? feeCurMapped.ticker : "";
      const netWorthAmt = lg.usdWorth !== null && lg.usdWorth > 0 ? fmtOptNum(lg.usdWorth, 6) : "";
      const netWorthCur = netWorthAmt ? "USD" : "";
      const wrapNote = tokenMapped.wasWrapped
        ? ` [Hyperunit ${tokenMapped.originalToken} mapped 1:1 to ${tokenMapped.ticker}]`
        : "";
      const desc = `${lg.description}${wrapNote}`;

      if (lg.direction === "receive") {
        rows.push([
          date,
          "",
          "",
          fmtNum(lg.amount),
          tokenMapped.ticker,
          feeAmt,
          feeCur,
          netWorthAmt,
          netWorthCur,
          lg.koinlyLabel,
          desc,
          lg.txHash
        ]);
      } else if (lg.direction === "send") {
        rows.push([
          date,
          fmtNum(lg.amount),
          tokenMapped.ticker,
          "",
          "",
          feeAmt,
          feeCur,
          netWorthAmt,
          netWorthCur,
          lg.koinlyLabel,
          desc,
          lg.txHash
        ]);
      } else {
        rows.push([
          date,
          fmtNum(lg.amount),
          tokenMapped.ticker,
          fmtNum(lg.amount),
          tokenMapped.ticker,
          feeAmt,
          feeCur,
          netWorthAmt,
          netWorthCur,
          lg.koinlyLabel,
          desc,
          lg.txHash
        ]);
      }
    }
  }

  return rows;
}

/**
 * 2A. Awaken Tax Perpetuals CSV (Import via "General Perpetuals" in Awaken)
 * Spec: https://help.awaken.tax/en/articles/10453931-formatting-perpetuals-futures-csvs
 * Date: MM/DD/YYYY HH:MM:SS (UTC)
 * Contains perpetual fills (open_position, close_position), funding (funding_payment),
 * and liquidations (close_position). Transfers and spot fills go in 2B (Awaken Standard CSV).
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
      if (isSpotFill(f)) continue; // Spot fills belong to awaken_standard CSV

      const px = toNum(f.px);
      const sz = Math.abs(toNum(f.sz));
      const closedPnl = toNum(f.closedPnl);
      const fee = toNum(f.fee);
      const feeToken = mapExternalTaxTicker(f.feeToken || "USDC").ticker;
      const dir = String(f.dir || "");
      const txHash = cleanTxHash(f.hash);
      const splitSuffix = f._splitNote ? ` [${f._splitNote}]` : "";

      const feePaid = fee > 0 ? fee : 0;
      const rebate = fee < 0 ? Math.abs(fee) : 0;
      const effectivePnl = closedPnl + rebate;

      const isOpen = isOpenDirection(dir) && Math.abs(closedPnl) < 1e-12;
      const tag = isOpen ? "open_position" : "close_position";
      const notes = rebate > 0
        ? `${dir} @ ${px} (includes maker rebate +${fmtNum(rebate)} ${feeToken})${splitSuffix}`
        : `${dir} @ ${px}${splitSuffix}`;

      rows.push([
        date,
        String(f.coin || ""),
        fmtNum(sz),
        fmtNum(feePaid),
        fmtNum(effectivePnl),
        feePaid > 0 ? feeToken : "USDC",
        notes,
        txHash,
        tag
      ]);
      continue;
    }

    if (ev.kind === "funding") {
      const d = ev.data.delta || {};
      const usdc = toNum(d.usdc);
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
      continue;
    }

    if (ev.kind === "ledger") {
      const lg = normalizeLedgerEvent(ev.data, history.address);
      if (lg.type !== "liquidation") continue; // Non-liquidation ledger events go to awaken_standard CSV
      rows.push([
        date,
        lg.token,
        fmtNum(lg.amount),
        fmtNum(lg.fee),
        fmtNum(lg.awakenPnl),
        lg.fee > 0 ? lg.feeCurrency : "USDC",
        lg.description,
        lg.txHash,
        "close_position"
      ]);
    }
  }

  return rows;
}

/**
 * 2B. Awaken Tax Standard CSV (Import via "Hyperliquid" / General Exchange CSV in Awaken)
 * Spec: https://help.awaken.tax/en/articles/10422149-how-to-format-your-csv-for-awaken-tax
 * Date: MM/DD/YYYY HH:MM:SS (UTC)
 * Contains spot fills and all non-liquidation ledger events (deposits, withdrawals,
 * spotTransfers, sends, internal/subAccount/accountClass transfers, staking, vaults,
 * spotGenesis, rewardsClaim) with fees in Fee Amount / Fee Currency.
 */
export const AWAKEN_STANDARD_HEADERS = Object.freeze([
  "Date",
  "Received Quantity",
  "Received Currency",
  "Sent Quantity",
  "Sent Currency",
  "Fee Amount",
  "Fee Currency",
  "Transaction Hash",
  "Notes",
  "Tag"
]);

export function buildAwakenStandardRows(history) {
  const spotCoinMap = history.spotCoinMap || new Map();
  const events = buildChronologicalEvents(history);
  const rows = [];

  for (const ev of events) {
    const date = formatDateMdyHmsUtc(ev.time);

    if (ev.kind === "fill") {
      const f = ev.data;
      if (!isSpotFill(f)) continue;

      const px = toNum(f.px);
      const sz = Math.abs(toNum(f.sz));
      const fee = toNum(f.fee);
      const feeToken = mapExternalTaxTicker(f.feeToken || "USDC").ticker;
      const pair = resolveSpotCoin(f.coin, spotCoinMap);
      const baseMapped = mapExternalTaxTicker(pair.base);
      const quoteMapped = mapExternalTaxTicker(pair.quote);
      const wrapNote = baseMapped.wasWrapped
        ? ` [Hyperunit ${baseMapped.originalToken} mapped 1:1 to ${baseMapped.ticker}]`
        : "";
      const notional = px * sz;
      const feeAmt = fee > 0 ? fmtOptNum(fee) : "";
      const feeCur = fee > 0 ? feeToken : "";
      const txHash = cleanTxHash(f.hash);

      if (String(f.dir || "") === "Buy") {
        rows.push([
          date,
          fmtNum(sz),
          baseMapped.ticker,
          fmtNum(notional),
          quoteMapped.ticker,
          feeAmt,
          feeCur,
          txHash,
          `Hyperliquid Spot Buy ${baseMapped.ticker}/${quoteMapped.ticker} @ ${px}${wrapNote}`,
          ""
        ]);
      } else {
        rows.push([
          date,
          fmtNum(notional),
          quoteMapped.ticker,
          fmtNum(sz),
          baseMapped.ticker,
          feeAmt,
          feeCur,
          txHash,
          `Hyperliquid Spot Sell ${baseMapped.ticker}/${quoteMapped.ticker} @ ${px}${wrapNote}`,
          ""
        ]);
      }
      if (fee < 0) {
        rows.push([
          date,
          fmtNum(Math.abs(fee)),
          feeToken,
          "",
          "",
          "",
          "",
          txHash,
          `Hyperliquid Spot Maker Rebate ${baseMapped.ticker}/${quoteMapped.ticker}`,
          "claim_rewards"
        ]);
      }
      continue;
    }

    if (ev.kind === "ledger") {
      const lg = normalizeLedgerEvent(ev.data, history.address);
      if (lg.type === "liquidation") continue; // Handled in Awaken Perpetuals CSV

      const tokenMapped = mapExternalTaxTicker(lg.token);
      const feeCurMapped = mapExternalTaxTicker(lg.feeCurrency);
      const feeAmt = lg.fee > 0 ? fmtOptNum(lg.fee) : "";
      const feeCur = lg.fee > 0 ? feeCurMapped.ticker : "";
      const wrapNote = tokenMapped.wasWrapped
        ? ` [Hyperunit ${tokenMapped.originalToken} mapped 1:1 to ${tokenMapped.ticker}]`
        : "";
      const usdNote = lg.usdWorth !== null && lg.usdWorth > 0 && tokenMapped.ticker !== "USDC"
        ? ` (Hyperliquid USD value: $${fmtNum(lg.usdWorth, 2)})`
        : "";
      const notes = `${lg.description}${wrapNote}${usdNote}`;

      if (lg.direction === "receive") {
        rows.push([
          date,
          fmtNum(lg.amount),
          tokenMapped.ticker,
          "",
          "",
          feeAmt,
          feeCur,
          lg.txHash,
          notes,
          lg.awakenStandardTag
        ]);
      } else if (lg.direction === "send") {
        rows.push([
          date,
          "",
          "",
          fmtNum(lg.amount),
          tokenMapped.ticker,
          feeAmt,
          feeCur,
          lg.txHash,
          notes,
          lg.awakenStandardTag
        ]);
      } else {
        rows.push([
          date,
          fmtNum(lg.amount),
          tokenMapped.ticker,
          fmtNum(lg.amount),
          tokenMapped.ticker,
          feeAmt,
          feeCur,
          lg.txHash,
          notes,
          lg.awakenStandardTag
        ]);
      }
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
      const feeToken = mapExternalTaxTicker(f.feeToken || "USDC").ticker;
      const dir = String(f.dir || "");

      if (isSpotFill(f)) {
        const pair = resolveSpotCoin(f.coin, spotCoinMap);
        const baseMapped = mapExternalTaxTicker(pair.base);
        const quoteMapped = mapExternalTaxTicker(pair.quote);
        const notional = px * sz;
        const feeAmt = fee > 0 ? fmtOptNum(fee) : "";
        const feeCur = fee > 0 ? feeToken : "";
        if (dir === "Buy") {
          rows.push([date, fmtNum(sz), baseMapped.ticker, fmtNum(notional), quoteMapped.ticker, feeAmt, feeCur, ""]);
        } else {
          rows.push([date, fmtNum(notional), quoteMapped.ticker, fmtNum(sz), baseMapped.ticker, feeAmt, feeCur, ""]);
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
        rows.push([date, "", "", "0", "USDC", fmtNum(fee), feeToken, "margin fee"]);
      } else if (fee < 0) {
        rows.push([date, fmtNum(Math.abs(fee)), feeToken, "", "", "", "", "interest"]);
      } else {
        rows.push([date, "", "", "0", "USDC", "", "", ""]);
      }

      if (closedPnl !== 0 && fee < 0) {
        rows.push([date, fmtNum(Math.abs(fee)), feeToken, "", "", "", "", "interest"]);
      }
      continue;
    }

    if (ev.kind === "funding") {
      const d = ev.data.delta || {};
      const usdc = toNum(d.usdc);
      if (usdc >= 0) {
        rows.push([date, fmtNum(usdc), "USDC", "", "", "", "", "interest"]);
      } else {
        rows.push([date, "", "", fmtNum(Math.abs(usdc)), "USDC", "", "", "margin fee"]);
      }
      continue;
    }

    if (ev.kind === "ledger") {
      const lg = normalizeLedgerEvent(ev.data, history.address);
      const tokenMapped = mapExternalTaxTicker(lg.token);
      const feeCurMapped = mapExternalTaxTicker(lg.feeCurrency);
      const feeAmt = lg.fee > 0 ? fmtOptNum(lg.fee) : "";
      const feeCur = lg.fee > 0 ? feeCurMapped.ticker : "";

      if (lg.direction === "receive") {
        rows.push([date, fmtNum(lg.amount), tokenMapped.ticker, "", "", feeAmt, feeCur, lg.cointrackerTag]);
      } else if (lg.direction === "send") {
        rows.push([date, "", "", fmtNum(lg.amount), tokenMapped.ticker, feeAmt, feeCur, lg.cointrackerTag]);
      } else {
        rows.push([
          date,
          fmtNum(lg.amount),
          tokenMapped.ticker,
          fmtNum(lg.amount),
          tokenMapped.ticker,
          feeAmt,
          feeCur,
          lg.cointrackerTag
        ]);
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
      const mapped = spot ? mapExternalTaxTicker(coinLabel) : { wasWrapped: false, ticker: coinLabel };
      const netUsdc = spot
        ? (f.dir === "Buy" ? -notional : notional) - (feeToken === "USDC" ? fee : 0)
        : closedPnl - (feeToken === "USDC" ? fee : 0);

      const noteParts = [];
      if (fee < 0) noteParts.push("maker_rebate");
      if (f._splitNote) noteParts.push(f._splitNote);
      if (mapped.wasWrapped) noteParts.push(`mapped_tax_ticker=${mapped.ticker}`);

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
        noteParts.join("; ")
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
      const lg = normalizeLedgerEvent(ev.data, history.address);
      const mapped = mapExternalTaxTicker(lg.token);
      const feeUsdcImpact = lg.feeCurrency === "USDC" ? lg.fee : 0;
      const netUsdcDelta =
        lg.direction === "internal"
          ? -feeUsdcImpact
          : lg.usdcValue - feeUsdcImpact;
      const noteText = mapped.wasWrapped
        ? `${lg.description}; mapped_tax_ticker=${mapped.ticker}`
        : lg.description;

      rows.push([
        ts,
        `ledger_${lg.type}`,
        "hyperliquid",
        lg.token,
        lg.direction,
        "",
        fmtNum(lg.amount),
        "",
        "",
        "0",
        fmtNum(lg.fee),
        lg.feeCurrency,
        "0",
        fmtNum(lg.usdcValue),
        fmtNum(netUsdcDelta),
        lg.txHash,
        "",
        "",
        noteText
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
  if (clean === "awaken_standard") {
    const rows = buildAwakenStandardRows(history);
    return {
      format: "awaken_standard",
      headers: [...AWAKEN_STANDARD_HEADERS],
      rows,
      csv: rowsToCsv(AWAKEN_STANDARD_HEADERS, rows)
    };
  }
  if (clean === "cointracker") {
    const rows = buildCoinTrackerRows(history);
    return { format: "cointracker", headers: [...COINTRACKER_HEADERS], rows, csv: rowsToCsv(COINTRACKER_HEADERS, rows) };
  }
  if (clean === "generic") {
    const rows = buildGenericRows(history);
    return { format: "generic", headers: [...GENERIC_HEADERS], rows, csv: rowsToCsv(GENERIC_HEADERS, rows) };
  }
  throw new Error(
    `Unsupported export format '${format}'. Expected koinly, awaken, awaken_standard, cointracker, or generic.`
  );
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
