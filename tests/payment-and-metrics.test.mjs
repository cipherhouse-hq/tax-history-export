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
  recordOwnWalletPreviewMetric,
  recordPayStepViewMetric,
  recordPaySuccessMetric,
  recordPreferArbitrumUsdcMetric,
  recordPreferCardFiatMetric,
  recordPreviewMetric,
  recordSampleViewMetric,
  resetMemoryMetrics
} from "../src/metrics.mjs";
import {
  HEADLINE_COMPLETE,
  HEADLINE_TRUNCATED,
  SAMPLE_ADDRESSES,
  applySampleBannerState,
  decidePreviewOutcome,
  formatCount,
  getHeroHeadline,
  getInitialPreviewIntent,
  isSampleAddress,
  trackSampleViewOnce
} from "../public/funnel.mjs";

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
  }, { paymentsClosed: false });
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
  const res1 = await handlePaidExport({ request: req1, env: {} }, { fetchFn: mockFetch, paymentsClosed: false });
  assert.equal(res1.status, 200);
  const body1 = await res1.json();
  assert.equal(body1.payment.chain, "arbitrum");
  assert.equal(body1.payment.network, "eip155:42161");
  assert.equal(body1.payment.txHash, txHash);

  // Replay attempt with the SAME txHash must be rejected (no double-unlock)
  const req2 = new Request(exportUrl, {
    headers: { "X-PAYMENT": `arbitrum:tx:${txHash}` }
  });
  const res2 = await handlePaidExport({ request: req2, env: {} }, { fetchFn: mockFetch, paymentsClosed: false });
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

test("bot-filtered sample_view and own_wallet_preview funnel counters track totals and daily", async () => {
  resetMemoryMetrics();
  const humanHeaders = {
    "content-type": "application/json",
    "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0",
    "accept-language": "en-US,en;q=0.9"
  };
  const botHeaders = {
    "content-type": "application/json",
    "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"
  };

  // Direct calls: bot is separated into *_bot and counted=false
  const botSample = await recordSampleViewMetric(
    {},
    new Request("https://example.com/api/metrics", { headers: botHeaders })
  );
  const botOwn = await recordOwnWalletPreviewMetric(
    {},
    new Request("https://example.com/api/metrics", { headers: botHeaders })
  );
  assert.equal(botSample.isBot, true);
  assert.equal(botSample.counted, false);
  assert.equal(botOwn.isBot, true);
  assert.equal(botOwn.counted, false);

  // Via /api/metrics POST endpoint for human funnel progression
  const resSample = await metricsHandler({
    request: new Request("https://example.com/api/metrics", {
      method: "POST",
      headers: humanHeaders,
      body: JSON.stringify({ event: "sample_view" })
    }),
    env: {}
  });
  assert.equal(resSample.status, 200);
  const bodySample = await resSample.json();
  assert.equal(bodySample.event, "sample_view");
  assert.equal(bodySample.isBot, false);
  assert.equal(bodySample.counted, true);

  const resOwn = await metricsHandler({
    request: new Request("https://example.com/api/metrics", {
      method: "POST",
      headers: humanHeaders,
      body: JSON.stringify({ event: "own_wallet_preview" })
    }),
    env: {}
  });
  assert.equal(resOwn.status, 200);
  const bodyOwn = await resOwn.json();
  assert.equal(bodyOwn.event, "own_wallet_preview");
  assert.equal(bodyOwn.isBot, false);
  assert.equal(bodyOwn.counted, true);

  const resPayStep = await metricsHandler({
    request: new Request("https://example.com/api/metrics", {
      method: "POST",
      headers: humanHeaders,
      body: JSON.stringify({ event: "pay_step_view" })
    }),
    env: {}
  });
  assert.equal(resPayStep.status, 200);

  // GET /api/metrics exposes full sample_view -> own_wallet_preview -> pay_step_view funnel
  const getRes = await metricsHandler({
    request: new Request("https://example.com/api/metrics", { method: "GET" }),
    env: {}
  });
  assert.equal(getRes.status, 200);
  const pub = await getRes.json();
  assert.equal(pub.sample_view, 1);
  assert.equal(pub.sample_view_bot, 1);
  assert.equal(pub.own_wallet_preview, 1);
  assert.equal(pub.own_wallet_preview_bot, 1);
  assert.equal(pub.pay_step_view, 1);
  assert.equal(pub.daily.length, 1);
  assert.equal(pub.daily[0].sample_view, 1);
  assert.equal(pub.daily[0].sample_view_bot, 1);
  assert.equal(pub.daily[0].own_wallet_preview, 1);
  assert.equal(pub.daily[0].own_wallet_preview_bot, 1);
  assert.equal(pub.daily[0].pay_step_view, 1);
});

test("funnel helpers distinguish sample vs own address, wire ?address=, deduplicate sample_view per session, and toggle banner", () => {
  const sampleTruncated = SAMPLE_ADDRESSES[0];
  const sampleComplete = SAMPLE_ADDRESSES[1];
  const ownWallet = "0x1111111111111111111111111111111111111111";

  assert.equal(isSampleAddress(sampleTruncated), true);
  assert.equal(isSampleAddress(sampleTruncated.toUpperCase()), true);
  assert.equal(isSampleAddress(sampleComplete), true);
  assert.equal(isSampleAddress(ownWallet), false);

  // Sample preview keeps banner visible and does not log own_wallet_preview
  const sampleOutcome = decidePreviewOutcome(sampleTruncated);
  assert.deepEqual(sampleOutcome, {
    isSample: true,
    showSampleBanner: true,
    trackOwnWalletPreview: false
  });

  // Own wallet preview hides banner and logs own_wallet_preview
  const ownOutcome = decidePreviewOutcome(ownWallet);
  assert.deepEqual(ownOutcome, {
    isSample: false,
    showSampleBanner: false,
    trackOwnWalletPreview: true
  });

  // Initial URL intent: default load -> sample banner shown, sample_view tracked
  const defaultIntent = getInitialPreviewIntent("");
  assert.equal(defaultIntent.shouldRunPreview, false);
  assert.equal(defaultIntent.showSampleBanner, true);
  assert.equal(defaultIntent.shouldTrackSampleView, true);

  // Initial URL intent: ?address=<own>&year=2025 -> auto-runs preview, hides banner, skips sample_view
  const ownIntent = getInitialPreviewIntent(`?address=${ownWallet}&year=2025`);
  assert.equal(ownIntent.shouldRunPreview, true);
  assert.equal(ownIntent.address, ownWallet);
  assert.equal(ownIntent.year, "2025");
  assert.equal(ownIntent.showSampleBanner, false);
  assert.equal(ownIntent.shouldTrackSampleView, false);

  // Initial URL intent: ?address=<sample> -> auto-runs preview, keeps sample banner & tracks sample_view
  const sampleIntent = getInitialPreviewIntent(`?address=${sampleComplete}`);
  assert.equal(sampleIntent.shouldRunPreview, true);
  assert.equal(sampleIntent.isSample, true);
  assert.equal(sampleIntent.showSampleBanner, true);
  assert.equal(sampleIntent.shouldTrackSampleView, true);

  // Initial URL intent: invalid ?address= -> shows error, keeps sample banner
  const invalidIntent = getInitialPreviewIntent("?address=not-an-address");
  assert.equal(invalidIntent.shouldRunPreview, false);
  assert.equal(invalidIntent.showSampleBanner, true);
  assert.ok(invalidIntent.error);

  // Banner show/hide toggles "hidden" class cleanly
  const classes = new Set();
  const fakeBanner = {
    classList: {
      toggle(cls, force) {
        if (force) classes.add(cls);
        else classes.delete(cls);
      }
    }
  };
  applySampleBannerState(fakeBanner, true);
  assert.equal(classes.has("hidden"), false);
  applySampleBannerState(fakeBanner, false);
  assert.equal(classes.has("hidden"), true);
  applySampleBannerState(fakeBanner, true);
  assert.equal(classes.has("hidden"), false);

  // sample_view fires only once per session
  const store = new Map();
  const fakeStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v)
  };
  const tracked = [];
  const stateObj = { sampleViewTracked: false };
  const firstCall = trackSampleViewOnce({
    storage: fakeStorage,
    stateObj,
    trackFn: (evt) => tracked.push(evt)
  });
  const secondCall = trackSampleViewOnce({
    storage: fakeStorage,
    stateObj,
    trackFn: (evt) => tracked.push(evt)
  });
  assert.equal(firstCall, true);
  assert.equal(secondCall, false);
  assert.deepEqual(tracked, ["sample_view"]);
});

test("formatCount singularizes fills, funding, ledger, and days when count is 1", () => {
  assert.equal(formatCount(0, "fill"), "0 fills");
  assert.equal(formatCount(1, "fill"), "1 fill");
  assert.equal(formatCount(11449, "fill"), "11,449 fills");
  assert.equal(formatCount(1, "funding", "funding"), "1 funding");
  assert.equal(formatCount(944, "funding", "funding"), "944 funding");
  assert.equal(formatCount(1, "ledger", "ledger"), "1 ledger");
  assert.equal(formatCount(162, "ledger", "ledger"), "162 ledger");
  assert.equal(formatCount(0, "missing day"), "0 missing days");
  assert.equal(formatCount(1, "missing day"), "1 missing day");
  assert.equal(formatCount(843, "missing day"), "843 missing days");
});

test("getHeroHeadline switches to no-gap headline only when truncation.isTruncated is false", () => {
  assert.equal(getHeroHeadline(null), HEADLINE_TRUNCATED);
  assert.equal(getHeroHeadline(undefined), HEADLINE_TRUNCATED);
  assert.equal(getHeroHeadline({ isTruncated: true }), HEADLINE_TRUNCATED);
  assert.equal(getHeroHeadline({ isTruncated: false }), HEADLINE_COMPLETE);
  assert.equal(HEADLINE_COMPLETE, "Your Hyperliquid fills are complete in the API.");
});
