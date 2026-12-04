import test from "node:test";
import assert from "node:assert/strict";
import {
  AWAKEN_HEADERS,
  AWAKEN_STANDARD_HEADERS,
  COINTRACKER_HEADERS,
  GENERIC_HEADERS,
  KOINLY_HEADERS,
  buildExportForFormat,
  buildPreviewExports,
  expandFlipFill,
  mapExternalTaxTicker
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
    } else if (format === "koinly" || format === "cointracker" || format === "awaken_standard") {
      total += Number(r[5] || 0);
    } else if (format === "awaken") {
      total += Number(r[3] || 0);
    }
  }
  return Math.round(total * 1e8) / 1e8;
}

test("mapExternalTaxTicker maps Hyperunit 1:1 wrapped tokens (UBTC, UETH, USOL) to underlying tickers", () => {
  assert.deepEqual(mapExternalTaxTicker("UBTC"), { ticker: "BTC", originalToken: "UBTC", wasWrapped: true });
  assert.deepEqual(mapExternalTaxTicker("UETH"), { ticker: "ETH", originalToken: "UETH", wasWrapped: true });
  assert.deepEqual(mapExternalTaxTicker("USOL"), { ticker: "SOL", originalToken: "USOL", wasWrapped: true });
  assert.deepEqual(mapExternalTaxTicker("USDC"), { ticker: "USDC", originalToken: "USDC", wasWrapped: false });
});

test("expandFlipFill splits Short > Long and Long > Short fills into Close + Open legs with exact PnL and fee parity", () => {
  const shortToLong = {
    time: Date.UTC(2026, 10, 19, 5, 15, 14),
    coin: "BTC",
    px: "90000",
    sz: "0.3",
    startPosition: "-0.2",
    side: "B",
    dir: "Short > Long",
    closedPnl: "-97.86",
    fee: "12.15",
    feeToken: "USDC",
    tid: 500,
    oid: 900,
    hash: "0xflip1"
  };

  const legs = expandFlipFill(shortToLong);
  assert.equal(legs.length, 2);
  assert.equal(legs[0].dir, "Close Short");
  assert.equal(legs[0].sz, "0.2");
  assert.equal(legs[0].closedPnl, "-97.86");
  assert.equal(legs[1].dir, "Open Long");
  assert.equal(legs[1].sz, "0.1");
  assert.equal(legs[1].closedPnl, "0");
  assert.equal(
    Math.round((Number(legs[0].fee) + Number(legs[1].fee)) * 1e8) / 1e8,
    12.15
  );

  // Verify Awaken Perpetuals sees 1 close_position + 1 open_position
  const awaken = buildExportForFormat({ address: WALLET, fills: [shortToLong], funding: [], ledger: [] }, "awaken");
  assert.equal(awaken.rows.length, 2);
  assert.equal(awaken.rows[0][8], "close_position");
  assert.equal(awaken.rows[0][2], "0.2");
  assert.equal(awaken.rows[0][4], "-97.86");
  assert.equal(awaken.rows[1][8], "open_position");
  assert.equal(awaken.rows[1][2], "0.1");
  assert.equal(awaken.rows[1][4], "0");
  assert.equal(sumPositiveFees("awaken", awaken.rows), 12.15);
});

test("Koinly CSV matches official 12-column spec, UTC format, labels, Net Worth USD, and never emits negative fees", () => {
  const out = buildExportForFormat(FIXTURE_HISTORY, "koinly");
  assert.deepEqual(out.headers, [...KOINLY_HEADERS]);
  assert.equal(out.csv.split("\n")[0], KOINLY_HEADERS.join(","));

  for (const r of out.rows) {
    assert.match(r[0], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    if (r[5] !== "") assert.ok(Number(r[5]) >= 0, "Fee Amount must never be negative");
  }

  // Deposit row includes Net Worth Amount/Currency
  assert.equal(out.rows[0][3], "5000");
  assert.equal(out.rows[0][4], "USDC");
  assert.equal(out.rows[0][7], "5000");
  assert.equal(out.rows[0][8], "USD");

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

  // Spot Buy @107 resolved to HYPE with USD Net Worth
  const spotRow = out.rows.find((r) => r[4] === "HYPE");
  assert.ok(spotRow);
  assert.equal(spotRow[1], "100");
  assert.equal(spotRow[3], "4");
  assert.equal(spotRow[7], "100");
  assert.equal(spotRow[8], "USD");
});

test("Awaken splits Perpetuals (perps + funding) and Standard (spot + transfers) cleanly", () => {
  const perps = buildExportForFormat(FIXTURE_HISTORY, "awaken");
  const std = buildExportForFormat(FIXTURE_HISTORY, "awaken_standard");
  assert.deepEqual(perps.headers, [...AWAKEN_HEADERS]);
  assert.deepEqual(std.headers, [...AWAKEN_STANDARD_HEADERS]);

  // 3 perp fills + 2 funding = 5 rows in Perpetuals
  assert.equal(perps.rows.length, 5);
  // 1 spot fill + 2 ledger transfers = 3 rows in Standard
  assert.equal(std.rows.length, 3);
  assert.equal(perps.rows.length + std.rows.length, 8);

  for (const r of perps.rows) {
    assert.match(r[0], /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2}$/);
    assert.ok(Number(r[3]) >= 0);
    assert.ok(["open_position", "close_position", "funding_payment"].includes(r[8]));
  }
  for (const r of std.rows) {
    assert.match(r[0], /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2}$/);
    if (r[5] !== "") assert.ok(Number(r[5]) >= 0);
  }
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

test("ALL ledger types, Hyperunit UBTC/UETH/USOL mapping, and flip fills maintain exact row-count and fee-sum parity across Koinly, CoinTracker, combined Awaken (perps + standard), and Generic", () => {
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
        sz: "0.2",
        startPosition: "0",
        side: "A",
        dir: "Open Short",
        closedPnl: "0",
        fee: "2.25",
        feeToken: "USDC",
        tid: 10,
        oid: 200,
        hash: "0xf1"
      },
      // Position flip Short > Long -> splits into 2 rows (Close Short 0.2 + Open Long 0.1)
      {
        time: Date.UTC(2026, 1, 1, 12, 0, 0),
        coin: "BTC",
        px: "91000",
        sz: "0.3",
        startPosition: "-0.2",
        side: "B",
        dir: "Short > Long",
        closedPnl: "-200",
        fee: "3.0",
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
        delta: { type: "funding", coin: "BTC", usdc: "-1.5", szi: "-0.2", fundingRate: "0.0001" }
      }
    ],
    ledger: [
      // Real Light #2 UBTC spotTransfer with 1 USDC fee -> mapped to BTC + USD Net Worth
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
          token: "UETH",
          amount: "2.0",
          usdcValue: "6400",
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
          token: "USOL",
          amount: "10",
          usdcValue: "1800",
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
  const koinly = buildExportForFormat(allLedgerFixture, "koinly");
  const ct = buildExportForFormat(allLedgerFixture, "cointracker");
  const awakenPerps = buildExportForFormat(allLedgerFixture, "awaken");
  const awakenStd = buildExportForFormat(allLedgerFixture, "awaken_standard");

  // 1 open + 2 split flip legs + 1 funding + 14 ledger = 18 rows
  assert.equal(generic.rows.length, 18);
  assert.equal(koinly.rows.length, 18);
  assert.equal(ct.rows.length, 18);
  // Awaken split: 5 perps rows (3 fill legs + 1 funding + 1 liquidation) + 13 standard transfer rows = 18
  assert.equal(awakenPerps.rows.length, 5);
  assert.equal(awakenStd.rows.length, 13);
  assert.equal(awakenPerps.rows.length + awakenStd.rows.length, generic.rows.length);

  // Fees: 2.25 + 3.0 + 1.0 + 0.5 + 1.0 + 0.25 + 0.1 + 5.0 = 13.1
  const expectedFees = sumPositiveFees("generic", generic.rows);
  assert.equal(expectedFees, 13.1);
  assert.equal(sumPositiveFees("koinly", koinly.rows), expectedFees);
  assert.equal(sumPositiveFees("cointracker", ct.rows), expectedFees);
  assert.equal(
    Math.round((sumPositiveFees("awaken", awakenPerps.rows) + sumPositiveFees("awaken_standard", awakenStd.rows)) * 1e8) / 1e8,
    expectedFees
  );

  // Verify UBTC -> BTC mapping + USD Net Worth + per-row note in Koinly, CoinTracker, Awaken Standard
  const kUbtc = koinly.rows.find((r) => r[11] === "0xspotin1");
  assert.equal(kUbtc[4], "BTC");
  assert.equal(kUbtc[5], "1");
  assert.equal(kUbtc[6], "USDC");
  assert.equal(kUbtc[7], "623.605816");
  assert.equal(kUbtc[8], "USD");
  assert.match(kUbtc[10], /Hyperunit UBTC mapped 1:1 to BTC/);

  const ctUbtc = ct.rows[0];
  assert.equal(ctUbtc[2], "BTC");
  assert.equal(ctUbtc[5], "1");

  const awUbtc = awakenStd.rows.find((r) => r[7] === "0xspotin1");
  assert.equal(awUbtc[2], "BTC");
  assert.equal(awUbtc[5], "1");
  assert.match(awUbtc[8], /Hyperunit UBTC mapped 1:1 to BTC/);

  // Verify UETH -> ETH and USOL -> SOL
  assert.equal(koinly.rows.find((r) => r[11] === "0xspotout1")[2], "ETH");
  assert.equal(koinly.rows.find((r) => r[11] === "0xsend")[4], "SOL");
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
