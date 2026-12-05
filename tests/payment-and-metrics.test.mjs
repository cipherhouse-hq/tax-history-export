import test from "node:test";
import assert from "node:assert/strict";
import {
  ARBITRUM_CONFIG,
  FULL_EXPORT_PRICING,
  X402_CONFIG,
  buildPaymentRequiredResponse,
  findRecentUsdcTransfer,
  getX402Config,
  verifyBaseUsdcTxReceipt,
  verifyChainUsdcTxReceipt,
  verifyX402Payment
} from "../src/x402.mjs";
import { handlePaidExport } from "../src/http.mjs";
import { onRequest as metricsHandler } from "../functions/api/metrics.js";
import { onRequest as checkHandler } from "../functions/api/payment/check.js";
import {
  classifyTraffic,
  getPublicMetrics,
  recordAwakenRefClickMetric,
  recordDiffRunMetric,
  recordPayStepViewMetric,
  recordPaySuccessMetric,
  recordPreferArbitrumUsdcMetric,
  recordPreferCardFiatMetric,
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
  assert.deepEqual(pub.pay_success_txs, [{ chain: "base", txHash: tx }]);
  assert.equal(pub.daily.length, 1);
  assert.equal(pub.daily[0].awaken_ref_clicks, 1);
});

test("Arbitrum One plain 5 USDC transfer detection with fixture logs (exact amount + 60m window)", async () => {
  const payer = "0x4444444444444444444444444444444444444444";
  const txHash = "0x" + "d".repeat(64);
  const nowSec = Math.floor(Date.now() / 1000);
  let capturedLogFilter = null;

  const mockFetch = async (_url, init) => {
    const req = JSON.parse(init.body);
    if (req.method === "eth_getBlockByNumber") {
      if (req.params[0] === "latest") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: { number: "0x1e848000", timestamp: `0x${nowSec.toString(16)}` }
          }),
          { status: 200 }
        );
      }
      // Fallback block lookup when Arbitrum Nitro returns blockTimestamp: "0x0"
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          result: { number: req.params[0], timestamp: `0x${(nowSec - 300).toString(16)}` }
        }),
        { status: 200 }
      );
    }
    if (req.method === "eth_getLogs") {
      capturedLogFilter = req.params[0];
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          result: [
            {
              address: ARBITRUM_CONFIG.asset,
              topics: [ERC20_TRANSFER_TOPIC, addrTopic(payer), addrTopic(ARBITRUM_CONFIG.payTo)],
              data: "0x" + BigInt("5000000").toString(16),
              blockNumber: "0x1e847f00",
              blockTimestamp: "0x0",
              transactionHash: txHash
            }
          ]
        }),
        { status: 200 }
      );
    }
    return new Response("{}", { status: 404 });
  };

  const found = await findRecentUsdcTransfer({
    payer,
    chain: "arbitrum",
    fetchFn: mockFetch
  });
  assert.equal(found.found, true);
  assert.equal(found.chain, "arbitrum");
  assert.equal(found.network, "eip155:42161");
  assert.equal(found.asset, "0xaf88d065e77c8cC2239327C5EDb3A432268e5831");
  assert.equal(found.payTo, "0x9bf9be52795B16B15984Cb031bA26A8718a05737");
  assert.equal(found.txHash, txHash);
  assert.equal(found.amountPaid, "5000000");
  assert.equal(capturedLogFilter.address, ARBITRUM_CONFIG.asset);

  // Also verify via verifyX402Payment with arbitrum:payer:0x...
  const req = new Request("https://example.com/api/export?chain=arbitrum", {
    headers: { "X-PAYMENT": `arbitrum:payer:${payer}` }
  });
  const verified = await verifyX402Payment(req, req.url, FULL_EXPORT_PRICING, {}, mockFetch);
  assert.equal(verified.valid, true);
  assert.equal(verified.chain, "arbitrum");
  assert.equal(verified.network, "eip155:42161");
  assert.equal(verified.txHash, txHash);
});

test("Arbitrum rejects wrong amount, expired window, wrong USDC contract, and unsupported or mismatched chain", async () => {
  const payer = "0x5555555555555555555555555555555555555555";
  const txHash = "0x" + "e".repeat(64);
  const nowSec = Math.floor(Date.now() / 1000);

  // 1. Wrong amount in fixture logs (4.99 USDC and 6.00 USDC) -> rejected
  const wrongAmountLogsFetch = async (_url, init) => {
    const req = JSON.parse(init.body);
    if (req.method === "eth_getBlockByNumber") {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: { number: "0x1e848000", timestamp: `0x${nowSec.toString(16)}` }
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
              address: ARBITRUM_CONFIG.asset,
              topics: [ERC20_TRANSFER_TOPIC, addrTopic(payer), addrTopic(ARBITRUM_CONFIG.payTo)],
              data: "0x" + BigInt("4990000").toString(16),
              blockNumber: "0x1e847f00",
              blockTimestamp: `0x${(nowSec - 60).toString(16)}`,
              transactionHash: txHash
            },
            {
              address: ARBITRUM_CONFIG.asset,
              topics: [ERC20_TRANSFER_TOPIC, addrTopic(payer), addrTopic(ARBITRUM_CONFIG.payTo)],
              data: "0x" + BigInt("6000000").toString(16),
              blockNumber: "0x1e847f01",
              blockTimestamp: `0x${(nowSec - 30).toString(16)}`,
              transactionHash: txHash
            }
          ]
        }),
        { status: 200 }
      );
    }
    return new Response("{}", { status: 404 });
  };
  const wrongAmtRes = await findRecentUsdcTransfer({
    payer,
    chain: "arbitrum",
    fetchFn: wrongAmountLogsFetch
  });
  assert.equal(wrongAmtRes.found, false);

  // 2. Wrong amount in tx receipt on Arbitrum (6.00 USDC instead of exact 5.00 USDC) -> rejected
  const wrongReceiptFetch = async () =>
    new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: {
          status: "0x1",
          logs: [
            {
              address: ARBITRUM_CONFIG.asset,
              topics: [ERC20_TRANSFER_TOPIC, addrTopic(payer), addrTopic(ARBITRUM_CONFIG.payTo)],
              data: "0x" + BigInt("6000000").toString(16)
            }
          ]
        }
      }),
      { status: 200 }
    );
  const wrongReceipt = await verifyChainUsdcTxReceipt(txHash, FULL_EXPORT_PRICING.amount, {
    chain: "arbitrum",
    exactAmountOnly: true,
    fetchFn: wrongReceiptFetch
  });
  assert.equal(wrongReceipt.valid, false);
  assert.match(wrongReceipt.reason, /Incorrect Arbitrum One USDC transfer amount/);

  // 3. Wrong USDC contract (e.g. Base USDC or bridged USDC.e on Arbitrum) -> rejected
  const wrongContractFetch = async () =>
    new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: {
          status: "0x1",
          logs: [
            {
              address: X402_CONFIG.asset, // Base USDC contract, not Arbitrum native USDC
              topics: [ERC20_TRANSFER_TOPIC, addrTopic(payer), addrTopic(ARBITRUM_CONFIG.payTo)],
              data: "0x" + BigInt("5000000").toString(16)
            }
          ]
        }
      }),
      { status: 200 }
    );
  const wrongContract = await verifyChainUsdcTxReceipt(txHash, FULL_EXPORT_PRICING.amount, {
    chain: "arbitrum",
    exactAmountOnly: true,
    fetchFn: wrongContractFetch
  });
  assert.equal(wrongContract.valid, false);

  // 4. Expired (> 60 minutes) transfer on Arbitrum -> rejected
  const expiredFetch = async (_url, init) => {
    const req = JSON.parse(init.body);
    if (req.method === "eth_getBlockByNumber") {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: { number: "0x1e848000", timestamp: `0x${nowSec.toString(16)}` }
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
              address: ARBITRUM_CONFIG.asset,
              topics: [ERC20_TRANSFER_TOPIC, addrTopic(payer), addrTopic(ARBITRUM_CONFIG.payTo)],
              data: "0x" + BigInt("5000000").toString(16),
              blockNumber: "0x1e844000",
              blockTimestamp: `0x${(nowSec - 3700).toString(16)}`,
              transactionHash: txHash
            }
          ]
        }),
        { status: 200 }
      );
    }
    return new Response("{}", { status: 404 });
  };
  const expiredRes = await findRecentUsdcTransfer({
    payer,
    chain: "arbitrum",
    fetchFn: expiredFetch
  });
  assert.equal(expiredRes.found, false);

  // 5. Unsupported chain rejected
  const badChain = await findRecentUsdcTransfer({ payer, chain: "polygon" });
  assert.equal(badChain.found, false);
  assert.match(badChain.reason, /Unsupported payment chain/);

  const badCheckRes = await checkHandler({
    request: new Request(`https://example.com/api/payment/check?payer=${payer}&chain=polygon`),
    env: {}
  });
  assert.equal(badCheckRes.status, 400);

  // 6. Chain mismatch between query and X-PAYMENT header rejected
  const mismatchReq = new Request("https://example.com/api/export?chain=arbitrum", {
    headers: { "X-PAYMENT": `base:tx:${txHash}` }
  });
  const mismatch = await verifyX402Payment(mismatchReq, mismatchReq.url, FULL_EXPORT_PRICING, {});
  assert.equal(mismatch.valid, false);
  assert.match(mismatch.reason, /mismatch/i);
});

test("handlePaidExport prevents double-unlock and records pay_success with chain and tx hash only", async () => {
  resetMemoryMetrics();
  const payer = "0x6666666666666666666666666666666666666666";
  const wallet = "0x7777777777777777777777777777777777777777";
  const txHash = "0x" + "f".repeat(64);

  const mockFetch = async (url, init) => {
    const u = String(url);
    if (u.includes("hyperliquid")) {
      const body = JSON.parse(init.body);
      if (body.type === "spotMeta") {
        return new Response(JSON.stringify({ tokens: [], universe: [] }), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }
    const rpcReq = JSON.parse(init.body);
    if (rpcReq.method === "eth_getTransactionReceipt") {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            status: "0x1",
            logs: [
              {
                address: ARBITRUM_CONFIG.asset,
                topics: [ERC20_TRANSFER_TOPIC, addrTopic(payer), addrTopic(ARBITRUM_CONFIG.payTo)],
                data: "0x" + BigInt("5000000").toString(16)
              }
            ]
          }
        }),
        { status: 200 }
      );
    }
    return new Response("{}", { status: 404 });
  };

  const exportUrl = `https://example.com/api/export?address=${wallet}&year=2026&format=all&chain=arbitrum`;
  const req1 = new Request(exportUrl, {
    headers: { "X-PAYMENT": `arbitrum:tx:${txHash}` }
  });
  const res1 = await handlePaidExport({ request: req1, env: {} }, { fetchFn: mockFetch });
  assert.equal(res1.status, 200);
  const body1 = await res1.json();
  assert.equal(body1.payment.chain, "arbitrum");
  assert.equal(body1.payment.network, "eip155:42161");
  assert.equal(body1.payment.txHash, txHash);

  // Replay attempt with the SAME txHash must be rejected (no double-unlock)
  const req2 = new Request(exportUrl, {
    headers: { "X-PAYMENT": `arbitrum:tx:${txHash}` }
  });
  const res2 = await handlePaidExport({ request: req2, env: {} }, { fetchFn: mockFetch });
  assert.equal(res2.status, 402);
  const body2 = await res2.json();
  assert.match(body2.error, /already been used/i);

  // Metrics must record pay_success=1 with ONLY chain and txHash (no wallet or payer address)
  const pub = await getPublicMetrics({});
  assert.equal(pub.pay_success, 1);
  assert.deepEqual(pub.pay_success_txs, [{ chain: "arbitrum", txHash }]);
  assert.deepEqual(Object.keys(pub.pay_success_txs[0]).sort(), ["chain", "txHash"]);
});

test("bot-filtered prefer_arbitrum_usdc and prefer_card_fiat counters track totals and daily", async () => {
  resetMemoryMetrics();
  const humanHeaders = {
    "content-type": "application/json",
    "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0",
    "accept-language": "en-US,en;q=0.9"
  };
  const botHeaders = {
    "content-type": "application/json",
    "user-agent": "CipherHouse-Audit-Bot/1.0"
  };

  // Direct metric functions
  const botArb = await recordPreferArbitrumUsdcMetric({}, new Request("https://example.com/api/metrics", { headers: botHeaders }));
  const botCard = await recordPreferCardFiatMetric({}, new Request("https://example.com/api/metrics", { headers: botHeaders }));
  assert.equal(botArb.counted, false);
  assert.equal(botCard.counted, false);

  // Via /api/metrics POST endpoint
  const resArb = await metricsHandler({
    request: new Request("https://example.com/api/metrics", {
      method: "POST",
      headers: humanHeaders,
      body: JSON.stringify({ event: "prefer_arbitrum_usdc" })
    }),
    env: {}
  });
  assert.equal(resArb.status, 200);
  assert.equal((await resArb.json()).counted, true);

  const resCard = await metricsHandler({
    request: new Request("https://example.com/api/metrics", {
      method: "POST",
      headers: humanHeaders,
      body: JSON.stringify({ event: "prefer_card_fiat" })
    }),
    env: {}
  });
  assert.equal(resCard.status, 200);
  assert.equal((await resCard.json()).counted, true);

  const resBotCard = await metricsHandler({
    request: new Request("https://example.com/api/metrics", {
      method: "POST",
      headers: botHeaders,
      body: JSON.stringify({ event: "prefer_card_fiat" })
    }),
    env: {}
  });
  assert.equal(resBotCard.status, 200);
  assert.equal((await resBotCard.json()).counted, false);

  const pub = await getPublicMetrics({});
  assert.equal(pub.prefer_arbitrum_usdc, 1);
  assert.equal(pub.prefer_card_fiat, 1);
  assert.equal(pub.daily.length, 1);
  assert.equal(pub.daily[0].prefer_arbitrum_usdc, 1);
  assert.equal(pub.daily[0].prefer_card_fiat, 1);
});
