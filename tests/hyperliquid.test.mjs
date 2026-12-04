import test from "node:test";
import assert from "node:assert/strict";
import {
  auditTruncation,
  fetchAllFills,
  fetchHyperliquidTaxHistory,
  getTaxYearBounds,
  resolveSpotCoin,
  summarizeHistory
} from "../src/hyperliquid.mjs";

test("getTaxYearBounds returns exact UTC boundaries", () => {
  const b2026 = getTaxYearBounds("2026");
  assert.equal(new Date(b2026.startTime).toISOString(), "2026-01-01T00:00:00.000Z");
  assert.equal(new Date(b2026.endTime).toISOString(), "2026-12-31T23:59:59.999Z");
  assert.throws(() => getTaxYearBounds("2019"));
});

test("fetchAllFills paginates, retries 429, and deduplicates identical-ms fills by tid", async () => {
  let calls = 0;
  const page1 = Array.from({ length: 2000 }, (_, i) => ({
    coin: "ETH",
    px: "2500",
    sz: "0.1",
    side: "B",
    time: 1767225600000 + Math.floor(i / 2), // pairs share exact same ms
    dir: "Open Long",
    closedPnl: "0",
    fee: "0.05",
    feeToken: "USDC",
    tid: i + 1,
    hash: "0xabc"
  }));
  const page2 = [
    page1[1999], // duplicate overlap at boundary ms
    {
      coin: "ETH",
      px: "2600",
      sz: "0.1",
      side: "A",
      time: page1[1999].time,
      dir: "Close Long",
      closedPnl: "10",
      fee: "-0.01",
      feeToken: "USDC",
      tid: 2001,
      hash: "0xdef"
    }
  ];

  const mockFetch = async () => {
    calls += 1;
    if (calls === 2) {
      return new Response("rate limited", { status: 429, headers: { "retry-after": "0" } });
    }
    const payload = calls === 1 ? page1 : page2;
    return new Response(JSON.stringify(payload), { status: 200 });
  };

  const res = await fetchAllFills("0x1111111111111111111111111111111111111111", {
    startTime: 0,
    endTime: 1800000000000,
    fetchFn: mockFetch,
    sleepFn: async () => {},
    pageDelayMs: 0,
    baseDelayMs: 1
  });

  assert.equal(calls, 3); // page1, 429 retry, page2
  assert.equal(res.fills.length, 2001);
  assert.equal(res.fills[2000].tid, 2001);
});

test("auditTruncation detects missing fills when funding predates earliest fill", () => {
  const res = auditTruncation({
    earliestAvailableFillMs: Date.UTC(2026, 5, 1),
    earliestAvailableFundingMs: Date.UTC(2025, 0, 15),
    earliestAvailableLedgerMs: Date.UTC(2025, 0, 10),
    totalAvailableFillsCount: 11449,
    yearBounds: getTaxYearBounds("2026")
  });

  assert.equal(res.isTruncated, true);
  assert.equal(res.affectsSelectedYear, true);
  assert.equal(res.missingRangeStartUtc, "2025-01-10T00:00:00.000Z");
  assert.equal(res.missingRangeEndUtc, "2026-06-01T00:00:00.000Z");
  assert.match(res.warningMessage, /Fills before 2026-06-01 are not available from Hyperliquid's public API/);
});

test("auditTruncation reports non-truncated for complete light account", () => {
  const res = auditTruncation({
    earliestAvailableFillMs: Date.UTC(2026, 1, 1, 10, 0, 0),
    earliestAvailableFundingMs: Date.UTC(2026, 1, 1, 12, 0, 0),
    earliestAvailableLedgerMs: Date.UTC(2026, 1, 1, 9, 0, 0),
    totalAvailableFillsCount: 34,
    yearBounds: getTaxYearBounds("2026")
  });
  assert.equal(res.isTruncated, false);
  assert.equal(res.warningMessage, null);
});

test("summarizeHistory accurately handles maker rebates and spot vs perp fills", () => {
  const summary = summarizeHistory({
    fills: [
      { time: 1767225600000, coin: "BTC", px: "100000", sz: "0.5", dir: "Open Long", closedPnl: "0", fee: "15.0", feeToken: "USDC" },
      { time: 1767229200000, coin: "BTC", px: "102000", sz: "0.5", dir: "Close Long", closedPnl: "1000", fee: "-2.5", feeToken: "USDC" },
      { time: 1767232800000, coin: "@107", px: "20", sz: "10", dir: "Buy", closedPnl: "0", fee: "0.05", feeToken: "HYPE" }
    ],
    funding: [
      { time: 1767227000000, delta: { type: "funding", coin: "BTC", usdc: "-12.25" } },
      { time: 1767230600000, delta: { type: "funding", coin: "BTC", usdc: "4.75" } }
    ],
    ledger: [
      { time: 1767220000000, delta: { type: "deposit", usdc: "5000" } },
      { time: 1767240000000, delta: { type: "accountClassTransfer", usdc: "200" } }
    ]
  });

  assert.equal(summary.perpFillCount, 2);
  assert.equal(summary.spotFillCount, 1);
  assert.equal(summary.totalClosedPnlUsdc, 1000);
  assert.equal(summary.totalFeesPaidUsdc, 15);
  assert.equal(summary.totalMakerRebatesUsdc, 2.5);
  assert.equal(summary.netFeesUsdc, 12.5);
  assert.equal(summary.nonUsdcFees.HYPE, 0.05);
  assert.equal(summary.netFundingUsdc, -7.5);
  // netRealized = 1000 - 12.5 + (-7.5) = 980
  assert.equal(summary.netRealizedUsdc, 980);
  assert.equal(summary.totalDepositsUsdc, 5000);
  assert.equal(summary.internalTransfersCount, 1);
});

test("resolveSpotCoin resolves @index via spotCoinMap", () => {
  const map = new Map([["@107", { base: "HYPE", quote: "USDC" }]]);
  assert.deepEqual(resolveSpotCoin("@107", map), { base: "HYPE", quote: "USDC" });
  assert.deepEqual(resolveSpotCoin("PURR/USDC", map), { base: "PURR", quote: "USDC" });
});

test("fetchHyperliquidTaxHistory end-to-end with mocked info endpoint", async () => {
  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.type === "spotMeta") {
      return new Response(
        JSON.stringify({
          tokens: [{ index: 0, name: "USDC" }, { index: 150, name: "HYPE" }],
          universe: [{ name: "@107", tokens: [150, 0] }]
        }),
        { status: 200 }
      );
    }
    if (body.type === "userFillsByTime") {
      return new Response(
        JSON.stringify([
          {
            coin: "ETH",
            px: "3000",
            sz: "1",
            side: "B",
            time: Date.UTC(2026, 2, 10, 12, 0, 0),
            dir: "Close Short",
            closedPnl: "120.5",
            fee: "1.2",
            feeToken: "USDC",
            tid: 99,
            hash: "0x123"
          }
        ]),
        { status: 200 }
      );
    }
    if (body.type === "userFunding") {
      return new Response(
        JSON.stringify([
          {
            time: Date.UTC(2026, 2, 10, 11, 0, 0),
            hash: "0x0000000000000000000000000000000000000000000000000000000000000000",
            delta: { type: "funding", coin: "ETH", usdc: "-2.5", szi: "-1", fundingRate: "0.0001" }
          }
        ]),
        { status: 200 }
      );
    }
    if (body.type === "userNonFundingLedgerUpdates") {
      return new Response(
        JSON.stringify([
          {
            time: Date.UTC(2026, 2, 1, 8, 0, 0),
            hash: "0xdep",
            delta: { type: "deposit", usdc: "1000" }
          }
        ]),
        { status: 200 }
      );
    }
    return new Response("[]", { status: 200 });
  };

  const res = await fetchHyperliquidTaxHistory("0x1111111111111111111111111111111111111111", {
    year: "2026",
    fetchFn: mockFetch,
    sleepFn: async () => {},
    pageDelayMs: 0
  });
  assert.equal(res.summary.fillCount, 1);
  assert.equal(res.summary.netRealizedUsdc, 116.8);
  assert.equal(res.truncation.isTruncated, false);
});
