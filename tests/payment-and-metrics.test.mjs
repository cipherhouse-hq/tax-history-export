import test from "node:test";
import assert from "node:assert/strict";
import {
  FULL_EXPORT_PRICING,
  buildPaymentRequiredResponse,
  findRecentUsdcTransfer,
  getX402Config,
  verifyBaseUsdcTxReceipt,
  verifyX402Payment
} from "../src/x402.mjs";
import {
  classifyTraffic,
  getPublicMetrics,
  recordAwakenRefClickMetric,
  recordDiffRunMetric,
  recordPayStepViewMetric,
  recordPaySuccessMetric,
  recordPreviewMetric,
  resetMemoryMetrics
} from "../src/metrics.mjs";

const ERC20_TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

function addrTopic(addr) {
  return `0x${addr.toLowerCase().replace(/^0x/, "").padStart(64, "0")}`;
}

test("x402 402 response uses 5 USDC and Base Sepolia when X402_TESTNET=true", () => {
  const res = buildPaymentRequiredResponse(
    "https://example.com/api/export",
    FULL_EXPORT_PRICING,
    "Payment required",
    {},
    { X402_TESTNET: "true" }
  );
  assert.equal(res.status, 402);
  assert.equal(res.headers.get("X-402-Amount"), "5000000");
  assert.equal(res.headers.get("X-402-Network"), "eip155:84532");
  assert.equal(res.headers.get("X-402-PayTo"), "0x9bf9be52795B16B15984Cb031bA26A8718a05737");
});

test("verifyBaseUsdcTxReceipt accepts valid 5 USDC Base Sepolia transfer", async () => {
  const env = { X402_TESTNET: "true" };
  const cfg = getX402Config(env);
  const payer = "0x2222222222222222222222222222222222222222";
  const txHash = "0x" + "a".repeat(64);

  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: {
          status: "0x1",
          logs: [
            {
              address: cfg.asset,
              topics: [ERC20_TRANSFER_TOPIC, addrTopic(payer), addrTopic(cfg.payTo)],
              data: "0x" + BigInt("5000000").toString(16)
            }
          ]
        }
      }),
      { status: 200 }
    );

  const res = await verifyBaseUsdcTxReceipt(txHash, FULL_EXPORT_PRICING.amount, {
    fetchFn: mockFetch,
    env
  });
  assert.equal(res.valid, true);
  assert.equal(res.payer, payer);
  assert.equal(res.amountPaid, "5000000");
  assert.equal(res.network, "eip155:84532");
});

test("findRecentUsdcTransfer detects plain 5 USDC transfer within 60-minute window", async () => {
  const env = { X402_TESTNET: "true" };
  const cfg = getX402Config(env);
  const payer = "0x3333333333333333333333333333333333333333";
  const txHash = "0x" + "b".repeat(64);
  const nowSec = Math.floor(Date.now() / 1000);

  const mockFetch = async (_url, init) => {
    const req = JSON.parse(init.body);
    if (req.method === "eth_getBlockByNumber") {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: { number: "0x10000", timestamp: `0x${nowSec.toString(16)}` }
        }),
        { status: 200 }
      );
    }
    if (req.method === "eth_getLogs") {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          result: [
            {
              address: cfg.asset,
              topics: [ERC20_TRANSFER_TOPIC, addrTopic(payer), addrTopic(cfg.payTo)],
              data: "0x" + BigInt("5000000").toString(16),
              blockNumber: "0xfff0",
              blockTimestamp: `0x${(nowSec - 120).toString(16)}`,
              transactionHash: txHash
            }
          ]
        }),
        { status: 200 }
      );
    }
    return new Response("{}", { status: 404 });
  };

  const found = await findRecentUsdcTransfer({ payer, env, fetchFn: mockFetch });
  assert.equal(found.found, true);
  assert.equal(found.txHash, txHash);

  // Also test via verifyX402Payment with payer:0x... header
  const req = new Request("https://example.com/api/export", {
    headers: { "X-PAYMENT": `payer:${payer}` }
  });
  const verified = await verifyX402Payment(req, req.url, FULL_EXPORT_PRICING, env, mockFetch);
  assert.equal(verified.valid, true);
  assert.equal(verified.txHash, txHash);
});

test("metrics classify bots vs humans and deduplicate pay_success by txHash", async () => {
  resetMemoryMetrics();
  const humanReq = new Request("https://example.com/api/preview", {
    headers: {
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0",
      "accept-language": "en-US,en;q=0.9"
    }
  });
  const botReq = new Request("https://example.com/api/preview", {
    headers: { "user-agent": "curl/8.7.1" }
  });

  assert.equal(classifyTraffic(humanReq).isBot, false);
  assert.equal(classifyTraffic(botReq).isBot, true);

  await recordPreviewMetric({}, humanReq);
  await recordPreviewMetric({}, botReq);
  await recordPayStepViewMetric({}, humanReq);
  await recordDiffRunMetric({}, humanReq);
  const humanRef = await recordAwakenRefClickMetric({}, humanReq);
  const botRef = await recordAwakenRefClickMetric({}, botReq);
  assert.equal(humanRef.counted, true);
  assert.equal(botRef.counted, false);

  const tx = "0x" + "c".repeat(64);
  const first = await recordPaySuccessMetric({}, { txHash: tx });
  const dup = await recordPaySuccessMetric({}, { txHash: tx });
  assert.equal(first.counted, true);
  assert.equal(dup.counted, false);

  const pub = await getPublicMetrics({});
  assert.equal(pub.preview_human, 1);
  assert.equal(pub.preview_bot, 1);
  assert.equal(pub.pay_step_view, 1);
  assert.equal(pub.diff_runs_human, 1);
  assert.equal(pub.awaken_ref_clicks, 1);
  assert.equal(pub.pay_success, 1);
  assert.deepEqual(pub.pay_success_tx_hashes, [tx]);
  assert.equal(pub.daily.length, 1);
  assert.equal(pub.daily[0].awaken_ref_clicks, 1);
});
