import test from "node:test";
import assert from "node:assert/strict";
import {
  AWAKEN_HEADERS,
  COINTRACKER_HEADERS,
  EXPORT_FORMATS,
  GENERIC_HEADERS,
  KOINLY_HEADERS,
  buildExportForFormat,
  buildPreviewExports
} from "../src/exporters.mjs";

const WALLET = "0x6f19ef62facdfde5a96be1fafe82a8a5ba6fa71b";

const FIXTURE_HISTORY = {
  venue: "hyperliquid",
  address: WALLET,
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
      delta: { type: "accountClassTransfer", usdc: "500", toPerp: false }
    }
  ]
};

function sumPositiveFees(format, rows) {
  let total = 0;
  for (const r of rows) {
    if (format === "generic") {
      const f = Number(r[10] || 0);
      if (f > 0) total += f;
    } else if (format === "koinly") {
      total += Number(r[5] || 0);
    } else if (format === "cointracker") {
      total += Number(r[5] || 0);
    } else if (format === "awaken") {
      total += Number(r[3] || 0);
    }
  }
  return Math.round(total * 1e8) / 1e8;
}

test("Koinly CSV matches official 12-column spec, UTC format, labels, and never emits negative fees", () => {
  const out = buildExportForFormat(FIXTURE_HISTORY, "koinly");
  assert.deepEqual(out.headers, [...KOINLY_HEADERS]);
  assert.equal(out.csv.split("\n")[0], KOINLY_HEADERS.join(","));

  for (const r of out.rows) {
    assert.match(r[0], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    if (r[5] !== "") assert.ok(Number(r[5]) >= 0, "Fee Amount must never be negative");
  }

  // Deposit row
  assert.equal(out.rows[0][3], "5000");
  assert.equal(out.rows[0][4], "USDC");

  // Open Long fee row -> Fee Amount 1.05 USDC, Label=cost
  const openFee = out.rows.find((r) => r[10].includes("Open Long"));
  assert.equal(openFee[5], "1.05");
  assert.equal(openFee[6], "USDC");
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

  // Internal Perp <-> Spot transfer preserved with 0 net change (Sent=500, Received=500)
  const internalRow = out.rows.find((r) => r[10].includes("Internal Transfer"));
  assert.ok(internalRow);
  assert.equal(internalRow[1], "500");
  assert.equal(internalRow[3], "500");
});

test("Awaken Perpetuals CSV matches exact 9-column spec, MM/DD/YYYY HH:MM:SS, and accepted tags", () => {
  const out = buildExportForFormat(FIXTURE_HISTORY, "awaken");
  assert.deepEqual(out.headers, [...AWAKEN_HEADERS]);

  // Every event preserved (4 fills + 2 funding + 2 ledger = 8 rows)
  assert.equal(out.rows.length, 8);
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

test("ALL ledger types (spotTransfer, deposit, withdraw, send, internal, subAccount, accountClass, staking, vault, liquidation, genesis, rewards) match generic row count and fee sum across all 4 formats", () => {
  const allLedgerFixture = {
    venue: "hyperliquid",
    address: WALLET,
    year: "2026",
    spotCoinMap: new Map(),
    fills: [
      {
        time: Date.UTC(2026, 1, 1, 10, 0, 0),
        coin: "BTC",
        px: "90000",
        sz: "0.1",
        side: "B",
        dir: "Open Long",
        closedPnl: "0",
        fee: "2.25",
        feeToken: "USDC",
        tid: 10,
        oid: 200,
        hash: "0xf1"
      },
      {
        time: Date.UTC(2026, 1, 1, 12, 0, 0),
        coin: "BTC",
        px: "91000",
        sz: "0.1",
        side: "A",
        dir: "Close Long",
        closedPnl: "100",
        fee: "2.275",
        feeToken: "USDC",
        tid: 11,
        oid: 201,
        hash: "0xf2"
      }
    ],
    funding: [
      {
        time: Date.UTC(2026, 1, 1, 11, 0, 0),
        hash: "0x0000000000000000000000000000000000000000000000000000000000000000",
        delta: { type: "funding", coin: "BTC", usdc: "-1.5", szi: "0.1", fundingRate: "0.0001" }
      }
    ],
    ledger: [
      // Real Light #2 spotTransfer with 1 USDC fee
      {
        time: Date.UTC(2026, 1, 1, 1, 0, 0),
        hash: "0xspotin1",
        delta: {
          type: "spotTransfer",
          token: "UBTC",
          amount: "0.0099695579",
          usdcValue: "623.605816",
          user: "0x574bafce69d9411f662a433896e74e4f153096fa",
          destination: WALLET,
          fee: "1.0",
          nativeTokenFee: "0.0",
          feeToken: "USDC"
        }
      },
      {
        time: Date.UTC(2026, 1, 1, 2, 0, 0),
        hash: "0xspotout1",
        delta: {
          type: "spotTransfer",
          token: "UBTC",
          amount: "0.5",
          usdcValue: "30000",
          user: WALLET,
          destination: "0x574bafce69d9411f662a433896e74e4f153096fa",
          fee: "0.5",
          nativeTokenFee: "0.0",
          feeToken: "USDC"
        }
      },
      {
        time: Date.UTC(2026, 1, 1, 3, 0, 0),
        hash: "0xdep",
        delta: { type: "deposit", usdc: "1000" }
      },
      {
        time: Date.UTC(2026, 1, 1, 4, 0, 0),
        hash: "0xwd",
        delta: { type: "withdraw", usdc: "500", fee: "1.0" }
      },
      {
        time: Date.UTC(2026, 1, 1, 5, 0, 0),
        hash: "0xsend",
        delta: {
          type: "send",
          user: "0xc899791e75eb20b9796449c216776cd5e9ec5936",
          destination: WALLET,
          token: "USDC",
          amount: "250",
          usdcValue: "250",
          fee: "0.25",
          feeToken: "USDC"
        }
      },
      {
        time: Date.UTC(2026, 1, 1, 6, 0, 0),
        hash: "0xint",
        delta: {
          type: "internalTransfer",
          usdc: "100",
          user: WALLET,
          destination: "0x36715f6408819492c27c1a1538156af9a2bfe963",
          fee: "0.1"
        }
      },
      {
        time: Date.UTC(2026, 1, 1, 6, 30, 0),
        hash: "0xsub",
        delta: {
          type: "subAccountTransfer",
          usdc: "300",
          user: WALLET,
          destination: "0x621c5551678189b9a6c94d929924c225ff1d63ab"
        }
      },
      {
        time: Date.UTC(2026, 1, 1, 7, 0, 0),
        hash: "0xcls",
        delta: { type: "accountClassTransfer", usdc: "50", toPerp: true }
      },
      {
        time: Date.UTC(2026, 1, 1, 7, 30, 0),
        hash: "0xstk1",
        delta: { type: "cStakingTransfer", token: "HYPE", amount: "100", isDeposit: true }
      },
      {
        time: Date.UTC(2026, 1, 1, 8, 0, 0),
        hash: "0xvd",
        delta: { type: "vaultDeposit", usdc: "1000" }
      },
      {
        time: Date.UTC(2026, 1, 1, 8, 30, 0),
        hash: "0xvw",
        delta: { type: "vaultWithdraw", netWithdrawnUsd: "1050", commission: "5.0" }
      },
      {
        time: Date.UTC(2026, 1, 1, 9, 0, 0),
        hash: "0xgen",
        delta: { type: "spotGenesis", token: "PURR", amount: "1000" }
      },
      {
        time: Date.UTC(2026, 1, 1, 9, 30, 0),
        hash: "0xrew",
        delta: { type: "rewardsClaim", token: "USDC", amount: "12.5" }
      },
      {
        time: Date.UTC(2026, 1, 1, 13, 0, 0),
        hash: "0xliq",
        delta: { type: "liquidation", usdc: "45.0", leverageType: "Cross" }
      }
    ]
  };

  const generic = buildExportForFormat(allLedgerFixture, "generic");
  const expectedRowCount = generic.rows.length;
  const expectedFeeSum = sumPositiveFees("generic", generic.rows);

  // 2 fills + 1 funding + 14 ledger = 17 rows
  assert.equal(expectedRowCount, 17);
  // Fees: 2.25 + 2.275 + 1.0 + 0.5 + 1.0 + 0.25 + 0.1 + 5.0 = 12.375
  assert.equal(expectedFeeSum, 12.375);

  for (const fmt of EXPORT_FORMATS) {
    const out = buildExportForFormat(allLedgerFixture, fmt);
    assert.equal(
      out.rows.length,
      expectedRowCount,
      `${fmt} row count (${out.rows.length}) must match generic (${expectedRowCount})`
    );
    assert.equal(
      sumPositiveFees(fmt, out.rows),
      expectedFeeSum,
      `${fmt} positive fee sum (${sumPositiveFees(fmt, out.rows)}) must match generic (${expectedFeeSum})`
    );
  }

  // Verify Koinly & CoinTracker record the incoming spotTransfer as a receive with 1 USDC in the Fee column (not income/cost)
  const koinly = buildExportForFormat(allLedgerFixture, "koinly");
  const kSpotIn = koinly.rows.find((r) => r[11] === "0xspotin1");
  assert.equal(kSpotIn[3], "0.00996956");
  assert.equal(kSpotIn[4], "UBTC");
  assert.equal(kSpotIn[5], "1");
  assert.equal(kSpotIn[6], "USDC");
  assert.equal(kSpotIn[9], ""); // blank label = standard deposit/transfer, NOT income/cost

  const ct = buildExportForFormat(allLedgerFixture, "cointracker");
  const ctSpotIn = ct.rows[0]; // earliest event is 01:00 spotTransfer
  assert.equal(ctSpotIn[1], "0.00996956");
  assert.equal(ctSpotIn[2], "UBTC");
  assert.equal(ctSpotIn[5], "1");
  assert.equal(ctSpotIn[6], "USDC");
  assert.equal(ctSpotIn[7], "");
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
