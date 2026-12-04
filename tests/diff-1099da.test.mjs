import test from "node:test";
import assert from "node:assert/strict";
import { reconcile1099DaDiff } from "../src/diff-1099da.mjs";

test("reconcile1099DaDiff matches lots across +/-1d UTC/EST boundary and flags Box 9, fee spread, stablecoin aggregate, and orphans", () => {
  const csv1099Da = [
    "1a Code,1b Name of Digital Asset,1c Number of Units,1d Date Acquired,1e Date Sold,1f Proceeds,1g Cost or Other Basis,9 Noncovered Security,11a Optional Reporting",
    // Exact match (1 day timezone offset: 2026-03-02 vs 2026-03-01)
    "BTC,Bitcoin (BTC),0.5,2026-01-10,2026-03-02,$45000.00,$40000.00,false,",
    // Box 9 noncovered / blank basis trap + fee spread ($15 diff)
    "ETH,Ethereum (ETH),2.0,,2026-04-15,$6000.00,,true,",
    // Optional aggregate stablecoin row (Box 11a)
    "USDC,USD Coin,15000,,Various,$15000.00,,true,Qualifying Stablecoin",
    // Orphan 1099-DA sale missing from tax app
    "SOL,Solana,10,2026-02-01,2026-05-20,$1800.00,$1500.00,false,"
  ].join("\n");

  const csvTaxApp = [
    "Description of Property,Date Acquired,Date Sold,Proceeds (USD),Cost Basis (USD)",
    "0.5 BTC,01/10/2026,03/01/2026,45000.00,40000.00",
    "2.0 ETH,05/01/2024,04/15/2026,5985.00,4200.00",
    "5000 USDC,01/01/2026,02/01/2026,5000.00,5000.00",
    "10000 USDC,02/01/2026,03/01/2026,10000.00,10000.00",
    // Extra DEX disposal not on Coinbase 1099-DA
    "100 HYPE,01/05/2026,06/01/2026,2500.00,1800.00"
  ].join("\n");

  const report = reconcile1099DaDiff(csv1099Da, csvTaxApp);

  assert.equal(report.totals.matchedLots, 2); // BTC + ETH
  assert.equal(report.totals.orphan1099DaCount, 1); // SOL
  assert.equal(report.totals.unmatchedTaxAppCount, 3); // 2 USDC rows + 1 HYPE row

  const flagCodes = new Set(report.flags.map((f) => f.code));
  assert.ok(flagCodes.has("box9_noncovered_zero_basis"), "Expected Box 9 noncovered flag");
  assert.ok(flagCodes.has("fee_spread_proceeds_delta"), "Expected fee spread flag on ETH ($15)");
  assert.ok(flagCodes.has("stablecoin_aggregate_gap"), "Expected stablecoin Box 11a aggregate flag");
  assert.ok(flagCodes.has("orphan_1099da_disposal"), "Expected orphan 1099-DA flag on SOL");

  // Per-asset aggregate check for ETH
  const eth = report.byAsset.find((a) => a.asset === "ETH");
  assert.equal(eth.proceedsDelta, 15);
  assert.equal(eth.noncoveredLots1099Da, 1);
  assert.equal(eth.basisTaxApp, 4200);
});
