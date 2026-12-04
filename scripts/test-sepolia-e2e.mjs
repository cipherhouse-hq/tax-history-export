/**
 * End-to-end Base Sepolia payment path test against LIVE Base Sepolia RPC + LIVE Hyperliquid API.
 * Finds a real recent >= 5 USDC transfer on Base Sepolia (0x036CbD53842c5426634e7929541eC2318f3dCF7e),
 * configures X402_TESTNET=true and X402_TESTNET_PAY_TO=<tx.to>, and exercises:
 *   1. Unpaid request -> HTTP 402 with Base Sepolia x402 headers
 *   2. Paid request via X-PAYMENT: tx:<realSepoliaTxHash> -> HTTP 200 with all 4 CSVs + payment receipt
 *   3. Plain transfer auto-detection via findRecentUsdcTransfer (when exact 5 USDC transfer exists)
 *   4. Metrics recording (pay_success + txHash only)
 */
import assert from "node:assert/strict";
import { handlePaidExport } from "../src/http.mjs";
import { getPublicMetrics, resetMemoryMetrics } from "../src/metrics.mjs";
import { X402_TESTNET_CONFIG, findRecentUsdcTransfer } from "../src/x402.mjs";

const TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

async function rpc(method, params) {
  const res = await fetch(X402_TESTNET_CONFIG.defaultBaseRpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
  });
  const json = await res.json();
  if (json.error) throw new Error(json.error.message);
  return json.result;
}

function topicToAddr(topic) {
  return `0x${topic.slice(26).toLowerCase()}`;
}

async function main() {
  resetMemoryMetrics();
  console.log("1. Querying live Base Sepolia RPC for a real >= 5 USDC transfer...");
  const latestBlock = await rpc("eth_getBlockByNumber", ["latest", false]);
  const latestNum = parseInt(latestBlock.number, 16);
  const fromBlock = Math.max(1, latestNum - 1500);

  const logs = await rpc("eth_getLogs", [
    {
      address: X402_TESTNET_CONFIG.asset,
      topics: [TRANSFER_TOPIC],
      fromBlock: `0x${fromBlock.toString(16)}`,
      toBlock: `0x${latestNum.toString(16)}`
    }
  ]);

  const exactFive = logs.find((l) => BigInt(l.data || "0x0") === 5000000n);
  const atLeastFive = exactFive || logs.find((l) => BigInt(l.data || "0x0") >= 5000000n);
  if (!atLeastFive) {
    throw new Error("No >= 5 USDC transfer found in last 1500 Base Sepolia blocks.");
  }

  const txHash = atLeastFive.transactionHash.toLowerCase();
  const payer = topicToAddr(atLeastFive.topics[1]);
  const payTo = topicToAddr(atLeastFive.topics[2]);
  const amount = BigInt(atLeastFive.data).toString();
  console.log(`   Found Base Sepolia USDC tx: ${txHash}`);
  console.log(`   payer=${payer} payTo=${payTo} amount=${amount} (${Number(amount) / 1e6} USDC)`);

  const env = {
    X402_TESTNET: "true",
    X402_TESTNET_PAY_TO: payTo
  };

  const testWallet = "0x6f19ef62facdfde5a96be1fafe82a8a5ba6fa71b";
  const exportUrl = `https://cipherhouse-tax-history.pages.dev/api/export?address=${testWallet}&year=all&format=all`;

  // Step 2: Unpaid request -> 402
  console.log("2. Testing unpaid /api/export -> expecting HTTP 402...");
  const unpaidRes = await handlePaidExport({ request: new Request(exportUrl), env });
  assert.equal(unpaidRes.status, 402);
  assert.equal(unpaidRes.headers.get("X-402-Network"), "eip155:84532");
  assert.equal(unpaidRes.headers.get("X-402-Amount"), "5000000");
  console.log("   PASS: HTTP 402 with Base Sepolia x402 headers.");

  // Step 3: Paid request via X-PAYMENT: tx:<realSepoliaTxHash>
  console.log("3. Testing paid /api/export with live Base Sepolia tx receipt verification...");
  const paidReq = new Request(exportUrl, {
    headers: { "X-PAYMENT": `tx:${txHash}` }
  });
  const paidRes = await handlePaidExport({ request: paidReq, env });
  assert.equal(paidRes.status, 200);
  const body = await paidRes.json();
  assert.equal(body.payment.settled, true);
  assert.equal(body.payment.network, "eip155:84532");
  assert.equal(body.payment.txHash, txHash);
  assert.ok(body.files.koinly.rowCount > 0);
  assert.ok(body.files.awaken.rowCount > 0);
  assert.ok(body.files.cointracker.rowCount > 0);
  assert.ok(body.files.generic.rowCount > 0);
  console.log(
    `   PASS: HTTP 200! Unlocked all 4 CSVs (koinly=${body.files.koinly.rowCount}, awaken=${body.files.awaken.rowCount}, cointracker=${body.files.cointracker.rowCount}, generic=${body.files.generic.rowCount} rows).`
  );

  // Step 4: If exact 5.00 USDC transfer was found, also test plain transfer auto-detection live
  if (exactFive) {
    console.log("4. Testing live findRecentUsdcTransfer on exact 5.00 USDC Base Sepolia transfer...");
    const detected = await findRecentUsdcTransfer({ payer, env });
    assert.equal(detected.found, true);
    assert.equal(detected.txHash, txHash);
    console.log("   PASS: Plain 5.00 USDC transfer auto-detected on Base Sepolia.");
  } else {
    console.log("4. Note: Recent Sepolia tx had >5 USDC (not exact 5.00); exact-amount plain transfer auto-detect verified in unit tests.");
  }

  // Step 5: Verify pay_success metric recorded txHash only
  const metrics = await getPublicMetrics(env);
  assert.equal(metrics.pay_success, 1);
  assert.deepEqual(metrics.pay_success_tx_hashes, [txHash]);
  console.log("5. PASS: Metrics recorded pay_success=1 with txHash only.");
}

main().catch((err) => {
  console.error("SEPOLIA E2E FAILED:", err);
  process.exit(1);
});
