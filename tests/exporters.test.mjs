import test from "node:test";
import assert from "node:assert/strict";
import {
  AWAKEN_HEADERS,
  COINTRACKER_HEADERS,
  GENERIC_HEADERS,
  KOINLY_HEADERS,
  buildExportForFormat,
  buildPreviewExports
} from "../src/exporters.mjs";

const FIXTURE_HISTORY = {
  venue: "hyperliquid",
  address: "0x1111111111111111111111111111111111111111",
  year: "2026",
  spotCoinMap: new Map([["@107", { base: "HYPE", quote: "USDC" }]]),
  fills: [
    {
      time: Date.UTC(2026, 0, 15, 10, 0, 0),
      coin: "ETH",
      px: "3000",
      sz: "1",
      side: "B",
      dir: "Open Long",
      closedPnl: "0",
      fee: "1.05",
      feeToken: "USDC",
      tid: 1,
      oid: 100,
      hash: "0xopen1"
    },
    {
      time: Date.UTC(2026, 0, 15, 14, 30, 5),
      coin: "ETH",
      px: "3200",
      sz: "1",
      side: "A",
      dir: "Close Long",
      closedPnl: "200",
      fee: "-0.32", // maker rebate!
      feeToken: "USDC",
      tid: 2,
      oid: 101,
      hash: "0xclose1"
    },
    {
      time: Date.UTC(2026, 0, 16, 9, 0, 0),
      coin: "BTC",
      px: "95000",
      sz: "0.1",
      side: "B",
      dir: "Close Short",
      closedPnl: "-85.5",
      fee: "3.325",
      feeToken: "USDC",
      tid: 3,
      oid: 102,
      hash: "0xclose2"
    },
    {
      time: Date.UTC(2026, 0, 17, 12, 0, 0),
      coin: "@107",
      px: "25",
      sz: "4",
      side: "B",
      dir: "Buy",
      closedPnl: "0",
      fee: "0.02",
      feeToken: "HYPE",
      tid: 4,
      oid: 103,
      hash: "0xspot1"
    }
  ],
  funding: [
    {
      time: Date.UTC(2026, 0, 15, 12, 0, 0),
      hash: "0x0000000000000000000000000000000000000000000000000000000000000000",
      delta: { type: "funding", coin: "ETH", usdc: "-4.25", szi: "1", fundingRate: "0.0001" }
    },
    {
      time: Date.UTC(2026, 0, 16, 8, 0, 0),
      hash: "0x0000000000000000000000000000000000000000000000000000000000000000",
      delta: { type: "funding", coin: "BTC", usdc: "2.10", szi: "-0.1", fundingRate: "0.0002" }
    }
  ],
  ledger: [
    {
      time: Date.UTC(2026, 0, 14, 8, 0, 0),
      hash: "0xdep1",
      delta: { type: "deposit", usdc: "5000" }
    },
    {
      time: Date.UTC(2026, 0, 17, 11, 0, 0),
      hash: "0xint1",
      delta: { type: "accountClassTransfer", usdc: "500" } // internal move: skipped in Koinly/CoinTracker
    }
  ]
};

test("Koinly CSV matches official 12-column spec, UTC format, labels, and never emits negative fees", () => {
  const out = buildExportForFormat(FIXTURE_HISTORY, "koinly");
  assert.deepEqual(out.headers, [...KOINLY_HEADERS]);
  assert.equal(out.csv.split("\n")[0], KOINLY_HEADERS.join(","));

  // Check UTC date format YYYY-MM-DD HH:mm:ss
  for (const r of out.rows) {
    assert.match(r[0], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    if (r[5] !== "") assert.ok(Number(r[5]) >= 0, "Fee Amount must never be negative");
  }

  // Deposit row
  assert.equal(out.rows[0][3], "5000");
  assert.equal(out.rows[0][4], "USDC");

  // Open Long fee row -> Sent 1.05 USDC, Label=cost
  const openFee = out.rows.find((r) => r[10].includes("Open Long"));
  assert.equal(openFee[1], "1.05");
  assert.equal(openFee[9], "cost");

  // Close Long profit + separate maker rebate row
  const profitRow = out.rows.find((r) => r[3] === "200" && r[9] === "realized gain");
  assert.ok(profitRow);
  const rebateRow = out.rows.find((r) => r[3] === "0.32" && r[9] === "fee refund");
  assert.ok(rebateRow);

  // Close Short loss -> Sent 85.5 USDC, Fee 3.325 USDC, Label=realized gain
  const lossRow = out.rows.find((r) => r[1] === "85.5" && r[9] === "realized gain");
  assert.ok(lossRow);
  assert.equal(lossRow[5], "3.325");

  // Spot Buy @107 resolved to HYPE
  const spotRow = out.rows.find((r) => r[4] === "HYPE");
  assert.ok(spotRow);
  assert.equal(spotRow[1], "100");
  assert.equal(spotRow[3], "4");

  // Internal transfer excluded
  assert.equal(out.rows.some((r) => r[10].includes("accountClassTransfer")), false);
});

test("Awaken Perpetuals CSV matches exact 9-column spec, MM/DD/YYYY HH:MM:SS, and tags", () => {
  const out = buildExportForFormat(FIXTURE_HISTORY, "awaken");
  assert.deepEqual(out.headers, [...AWAKEN_HEADERS]);

  // 3 perp fills + 2 funding rows (spot fill & deposits excluded from Perpetuals CSV)
  assert.equal(out.rows.length, 5);
  for (const r of out.rows) {
    assert.match(r[0], /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2}$/);
    assert.ok(Number(r[3]) >= 0, "Fee must be non-negative");
    assert.ok(["open_position", "close_position", "funding_payment"].includes(r[8]));
  }

  // Maker rebate folded into P&L: 200 + 0.32 = 200.32, Fee = 0
  const closeWin = out.rows.find((r) => r[8] === "close_position" && r[1] === "ETH");
  assert.equal(closeWin[3], "0");
  assert.equal(closeWin[4], "200.32");

  // Funding rows preserve signed P&L
  const fundNeg = out.rows.find((r) => r[8] === "funding_payment" && r[4] === "-4.25");
  assert.ok(fundNeg);
  assert.equal(fundNeg[2], "4.25");
});

test("CoinTracker CSV matches strict 8-column header and MM/DD/YYYY HH:MM:SS", () => {
  const out = buildExportForFormat(FIXTURE_HISTORY, "cointracker");
  assert.deepEqual(out.headers, [...COINTRACKER_HEADERS]);
  assert.equal(out.headers.length, 8);

  for (const r of out.rows) {
    assert.equal(r.length, 8);
    assert.match(r[0], /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2}$/);
    // Every row has either Received or Sent pair
    assert.ok((r[1] && r[2]) || (r[3] && r[4]));
    if (r[5] !== "") assert.ok(Number(r[5]) >= 0);
  }
});

test("Generic CSV preserves signed fees and exact net_usdc_delta", () => {
  const out = buildExportForFormat(FIXTURE_HISTORY, "generic");
  assert.deepEqual(out.headers, [...GENERIC_HEADERS]);
  const closeWin = out.rows.find((r) => r[16] === "2");
  assert.equal(closeWin[9], "200");
  assert.equal(closeWin[10], "-0.32");
  assert.equal(closeWin[14], "200.32");
});

test("buildPreviewExports caps preview rows at 25", () => {
  const manyFills = Array.from({ length: 40 }, (_, i) => ({
    time: Date.UTC(2026, 0, 1, 0, 0, i),
    coin: "ETH",
    px: "3000",
    sz: "0.1",
    side: "A",
    dir: "Close Long",
    closedPnl: "5",
    fee: "0.1",
    feeToken: "USDC",
    tid: i + 1,
    hash: `0x${i}`
  }));
  const previews = buildPreviewExports({ fills: manyFills, funding: [], ledger: [] }, 25);
  assert.equal(previews.koinly.totalRows, 40);
  assert.equal(previews.koinly.previewRowCount, 25);
  assert.equal(previews.koinly.truncatedForPreview, true);
});
