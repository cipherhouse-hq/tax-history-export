// Owner decision 2026-12-19: paid downloads are closed, the free preview stays.
export const PAYMENTS_CLOSED = true;

export const X402_CONFIG = Object.freeze({
  version: 2,
  chain: "base",
  network: "eip155:8453",
  networkLegacy: "base",
  chainId: 8453,
  asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  assetName: "USD Coin",
  assetVersion: "2",
  assetDecimals: 6,
  payTo: "0x9bf9be52795B16B15984Cb031bA26A8718a05737",
  defaultFacilitatorUrl: "https://facilitator.payai.network",
  defaultBaseRpcUrl: "https://base-rpc.publicnode.com",
  rpcCandidates: [
    "https://base-rpc.publicnode.com",
    "https://mainnet.base.org",
    "https://1rpc.io/base"
  ],
  basescanBaseUrl: "https://basescan.org",
  explorerBaseUrl: "https://basescan.org",
  chainLabel: "Base Mainnet",
  blockTimeSeconds: 2,
  supportsX402: true,
  isTestnet: false,
  maxTimeoutSeconds: 300
});

export const X402_TESTNET_CONFIG = Object.freeze({
  version: 2,
  chain: "base",
  network: "eip155:84532",
  networkLegacy: "base-sepolia",
  chainId: 84532,
  asset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
  assetName: "USDC",
  assetVersion: "2",
  assetDecimals: 6,
  payTo: "0x9bf9be52795B16B15984Cb031bA26A8718a05737",
  defaultFacilitatorUrl: "https://facilitator.payai.network",
  defaultBaseRpcUrl: "https://base-sepolia-rpc.publicnode.com",
  rpcCandidates: [
    "https://base-sepolia-rpc.publicnode.com",
    "https://sepolia.base.org"
  ],
  basescanBaseUrl: "https://sepolia.basescan.org",
  explorerBaseUrl: "https://sepolia.basescan.org",
  chainLabel: "Base Sepolia",
  blockTimeSeconds: 2,
  supportsX402: true,
  isTestnet: true,
  maxTimeoutSeconds: 300
});

export const ARBITRUM_CONFIG = Object.freeze({
  chain: "arbitrum",
  network: "eip155:42161",
  networkLegacy: "arbitrum",
  chainId: 42161,
  asset: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
  assetName: "USD Coin",
  assetVersion: "2",
  assetDecimals: 6,
  payTo: "0x9bf9be52795B16B15984Cb031bA26A8718a05737",
  defaultRpcUrl: "https://arb1.arbitrum.io/rpc",
  rpcCandidates: [
    "https://arb1.arbitrum.io/rpc",
    "https://arbitrum-one-rpc.publicnode.com",
    "https://arbitrum.drpc.org"
  ],
  explorerBaseUrl: "https://arbiscan.io",
  chainLabel: "Arbitrum One",
  blockTimeSeconds: 0.25,
  supportsX402: false,
  isTestnet: false
});

export const SUPPORTED_PAYMENT_CHAINS = Object.freeze(["base", "arbitrum"]);

export const PLAIN_TRANSFER_WINDOW_SECONDS = 3600; // 60 minutes

export function isTestnetEnv(env = {}) {
  return String(env?.X402_TESTNET || "").trim().toLowerCase() === "true";
}

export function normalizePaymentChain(rawChain) {
  const val = String(rawChain ?? "").trim().toLowerCase();
  if (!val) return "base";
  if (
    val === "base" ||
    val === "base-mainnet" ||
    val === "base-sepolia" ||
    val === "eip155:8453" ||
    val === "eip155:84532"
  ) {
    return "base";
  }
  if (
    val === "arbitrum" ||
    val === "arbitrum-one" ||
    val === "arb" ||
    val === "arb1" ||
    val === "eip155:42161"
  ) {
    return "arbitrum";
  }
  return null;
}

export function getX402Config(env = {}) {
  if (isTestnetEnv(env)) {
    const customPayTo = String(env?.X402_TESTNET_PAY_TO || "").trim();
    if (/^0x[0-9a-fA-F]{40}$/.test(customPayTo)) {
      return { ...X402_TESTNET_CONFIG, payTo: customPayTo };
    }
    return X402_TESTNET_CONFIG;
  }
  return X402_CONFIG;
}

export function getChainPaymentConfig(chain = "base", env = {}) {
  const normalized = normalizePaymentChain(chain);
  if (!normalized) return null;
  if (normalized === "arbitrum") {
    return ARBITRUM_CONFIG;
  }
  return getX402Config(env);
}

// keccak256("Transfer(address,address,uint256)")
const ERC20_TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

export const FULL_EXPORT_PRICING = Object.freeze({
  path: "/api/export",
  amount: "5000000", // 5.00 USDC
  priceUsd: "5.00",
  mimeType: "text/csv; charset=utf-8",
  name: "CipherHouse Hyperliquid Tax History — Full Export (All 4 Formats)",
  description:
    "Full Hyperliquid tax history export for a wallet and tax year across Koinly Universal, Awaken Perpetuals, CoinTracker, and Generic CSV formats with truncation audit."
});

export function toBase64Json(obj) {
  const json = JSON.stringify(obj);
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function fromBase64Json(encoded) {
  const binary = atob(encoded.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function buildPaymentRequirements(pricing = FULL_EXPORT_PRICING, env = {}) {
  const cfg = getX402Config(env);
  return {
    scheme: "exact",
    network: cfg.network,
    amount: pricing.amount,
    asset: cfg.asset,
    payTo: cfg.payTo,
    maxTimeoutSeconds: cfg.maxTimeoutSeconds,
    extra: {
      name: cfg.assetName,
      version: cfg.assetVersion
    }
  };
}

export function buildLegacyV1PaymentRequirements(resourceUrl, pricing = FULL_EXPORT_PRICING, env = {}) {
  const cfg = getX402Config(env);
  return {
    scheme: "exact",
    network: cfg.networkLegacy,
    maxAmountRequired: pricing.amount,
    resource: resourceUrl,
    description: pricing.description,
    mimeType: pricing.mimeType,
    payTo: cfg.payTo,
    maxTimeoutSeconds: cfg.maxTimeoutSeconds,
    asset: cfg.asset,
    extra: {
      name: cfg.assetName,
      version: cfg.assetVersion
    }
  };
}

export function buildPaymentRequiredResponse(
  resourceUrl,
  pricing = FULL_EXPORT_PRICING,
  reason = "Payment required",
  corsHeaders = {},
  env = {}
) {
  const cfg = getX402Config(env);
  const requirement = buildPaymentRequirements(pricing, env);
  const paymentRequiredPayload = {
    x402Version: cfg.version,
    error: reason,
    resource: {
      url: resourceUrl,
      description: pricing.description,
      mimeType: pricing.mimeType
    },
    accepts: [requirement]
  };

  const encodedHeader = toBase64Json(paymentRequiredPayload);
  const wwwAuth = [
    'x402 realm="CipherHouse Crypto Tax History Export"',
    `network="${cfg.network}"`,
    `chainId="${cfg.chainId}"`,
    `asset="${cfg.asset}"`,
    `payTo="${cfg.payTo}"`,
    `amount="${pricing.amount}"`
  ].join(", ");

  return new Response(JSON.stringify(paymentRequiredPayload, null, 2), {
    status: 402,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "PAYMENT-REQUIRED": encodedHeader,
      "X-402-Version": String(cfg.version),
      "X-402-Network": cfg.network,
      "X-402-Chain-Id": String(cfg.chainId),
      "X-402-Asset": cfg.asset,
      "X-402-PayTo": cfg.payTo,
      "X-402-Amount": pricing.amount,
      "WWW-Authenticate": wwwAuth,
      ...corsHeaders
    }
  });
}

function normalizeAddr(addr) {
  return String(addr || "").trim().toLowerCase();
}

function addrToTopic(addr) {
  const clean = normalizeAddr(addr).replace(/^0x/, "");
  return `0x${clean.padStart(64, "0")}`;
}

function topicToAddr(topic) {
  if (typeof topic !== "string" || !topic.startsWith("0x") || topic.length !== 66) return "";
  return `0x${topic.slice(26).toLowerCase()}`;
}

export function parsePaymentHeader(rawHeader) {
  const trimmed = String(rawHeader || "").trim();
  if (!trimmed) return null;

  // <chain>:tx:0x<64> or tx:<chain>:0x<64>
  const chainTxMatch = trimmed.match(/^([a-zA-Z0-9_-]+):tx:(0x[0-9a-fA-F]{64})$/);
  if (chainTxMatch) {
    const chain = normalizePaymentChain(chainTxMatch[1]);
    if (!chain) {
      return { kind: "invalid_chain", rawChain: chainTxMatch[1] };
    }
    return { kind: "tx", chain, txHash: chainTxMatch[2].toLowerCase() };
  }
  const txChainMatch = trimmed.match(/^tx:([a-zA-Z0-9_-]+):(0x[0-9a-fA-F]{64})$/);
  if (txChainMatch) {
    const chain = normalizePaymentChain(txChainMatch[1]);
    if (!chain) {
      return { kind: "invalid_chain", rawChain: txChainMatch[1] };
    }
    return { kind: "tx", chain, txHash: txChainMatch[2].toLowerCase() };
  }

  // tx:0x<64> or bare 0x<64>
  if (/^tx:0x[0-9a-fA-F]{64}$/.test(trimmed)) {
    return { kind: "tx", chain: null, txHash: trimmed.slice(3).toLowerCase() };
  }
  if (/^0x[0-9a-fA-F]{64}$/.test(trimmed)) {
    return { kind: "tx", chain: null, txHash: trimmed.toLowerCase() };
  }

  // <chain>:payer:0x<40> or payer:<chain>:0x<40>
  const chainPayerMatch = trimmed.match(/^([a-zA-Z0-9_-]+):payer:(0x[0-9a-fA-F]{40})$/);
  if (chainPayerMatch) {
    const chain = normalizePaymentChain(chainPayerMatch[1]);
    if (!chain) {
      return { kind: "invalid_chain", rawChain: chainPayerMatch[1] };
    }
    return { kind: "payer", chain, payer: chainPayerMatch[2].toLowerCase() };
  }
  const payerChainMatch = trimmed.match(/^payer:([a-zA-Z0-9_-]+):(0x[0-9a-fA-F]{40})$/);
  if (payerChainMatch) {
    const chain = normalizePaymentChain(payerChainMatch[1]);
    if (!chain) {
      return { kind: "invalid_chain", rawChain: payerChainMatch[1] };
    }
    return { kind: "payer", chain, payer: payerChainMatch[2].toLowerCase() };
  }

  // payer:0x<40>
  if (/^payer:0x[0-9a-fA-F]{40}$/.test(trimmed)) {
    return { kind: "payer", chain: null, payer: trimmed.slice(6).toLowerCase() };
  }

  // Base64 JSON with txHash
  try {
    const parsed = fromBase64Json(trimmed);
    if (parsed && typeof parsed.txHash === "string" && /^0x[0-9a-fA-F]{64}$/.test(parsed.txHash)) {
      let chain = null;
      if (parsed.chain !== undefined && parsed.chain !== null && String(parsed.chain).trim() !== "") {
        chain = normalizePaymentChain(parsed.chain);
        if (!chain) {
          return { kind: "invalid_chain", rawChain: String(parsed.chain) };
        }
      }
      return { kind: "tx", chain, txHash: parsed.txHash.toLowerCase() };
    }
  } catch {
    // Not a base64 txHash payload
  }

  return null;
}

export function extractTxHashFromHeader(rawHeader) {
  const parsed = parsePaymentHeader(rawHeader);
  return parsed?.kind === "tx" ? parsed.txHash : null;
}

export function extractPayerFromHeader(rawHeader) {
  const parsed = parsePaymentHeader(rawHeader);
  return parsed?.kind === "payer" ? parsed.payer : null;
}

async function callChainJsonRpc(payload, { fetchFn = fetch, rpcUrl = null, cfg } = {}) {
  const rpcCandidates = [...(rpcUrl ? [rpcUrl] : []), ...cfg.rpcCandidates];
  let lastReason = `${cfg.chainLabel} RPC unavailable`;

  for (const candidate of rpcCandidates) {
    try {
      const rpcRes = await fetchFn(candidate, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (!rpcRes.ok) {
        lastReason = `${cfg.chainLabel} RPC returned HTTP ${rpcRes.status}`;
        continue;
      }
      const rpcJson = await rpcRes.json();
      if (rpcJson && !rpcJson.error) return { ok: true, result: rpcJson.result };
      lastReason = rpcJson?.error?.message || `${cfg.chainLabel} RPC JSON-RPC error`;
    } catch (err) {
      lastReason = `${cfg.chainLabel} RPC error: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  return { ok: false, reason: lastReason };
}

export async function findRecentUsdcTransfer({
  payer,
  chain = "base",
  payTo = null,
  requiredAmount = FULL_EXPORT_PRICING.amount,
  windowSeconds = PLAIN_TRANSFER_WINDOW_SECONDS,
  env = {},
  fetchFn = fetch,
  rpcUrl = null
} = {}) {
  const cleanPayer = normalizeAddr(payer);
  if (!/^0x[0-9a-f]{40}$/.test(cleanPayer)) {
    return { found: false, reason: "Invalid sending wallet address. Expected a 0x address." };
  }
  const cfg = getChainPaymentConfig(chain, env);
  if (!cfg) {
    return {
      found: false,
      reason: `Unsupported payment chain '${chain}'. Expected one of: ${SUPPORTED_PAYMENT_CHAINS.join(", ")}.`
    };
  }
  const targetPayTo = payTo || cfg.payTo;
  const resolvedRpcUrl =
    rpcUrl || (cfg.chain === "arbitrum" ? env?.ARBITRUM_RPC_URL || null : env?.BASE_RPC_URL || null);
  const exactAmount = BigInt(requiredAmount);

  const latestRes = await callChainJsonRpc(
    { jsonrpc: "2.0", id: 1, method: "eth_getBlockByNumber", params: ["latest", false] },
    { fetchFn, rpcUrl: resolvedRpcUrl, cfg }
  );
  if (!latestRes.ok || !latestRes.result) {
    return { found: false, reason: latestRes.reason || `${cfg.chainLabel} RPC unavailable` };
  }

  const latestNumber = parseInt(latestRes.result.number, 16);
  const latestTs = parseInt(latestRes.result.timestamp, 16);
  const blockTime = cfg.blockTimeSeconds || 2;
  const approxBlocks = Math.ceil(windowSeconds / blockTime) + 60;
  const fromBlock = Math.max(1, latestNumber - approxBlocks);
  const minTs = latestTs - windowSeconds;

  const logsRes = await callChainJsonRpc(
    {
      jsonrpc: "2.0",
      id: 2,
      method: "eth_getLogs",
      params: [
        {
          address: cfg.asset,
          topics: [ERC20_TRANSFER_TOPIC, addrToTopic(cleanPayer), addrToTopic(targetPayTo)],
          fromBlock: `0x${fromBlock.toString(16)}`,
          toBlock: `0x${latestNumber.toString(16)}`
        }
      ]
    },
    { fetchFn, rpcUrl: resolvedRpcUrl, cfg }
  );

  if (!logsRes.ok || !Array.isArray(logsRes.result)) {
    return { found: false, reason: logsRes.reason || "Could not query recent USDC transfers" };
  }

  const expectedAsset = normalizeAddr(cfg.asset);
  const expectedPayTo = normalizeAddr(targetPayTo);
  const logs = [...logsRes.result].reverse();
  for (const log of logs) {
    if (!log || log.removed === true) continue;
    if (log.address && normalizeAddr(log.address) !== expectedAsset) continue;
    const topics = Array.isArray(log.topics) ? log.topics : [];
    if (topics.length < 3) continue;
    if (String(topics[0] || "").toLowerCase() !== ERC20_TRANSFER_TOPIC) continue;
    if (topicToAddr(topics[1]) !== cleanPayer || topicToAddr(topics[2]) !== expectedPayTo) {
      continue;
    }
    let amount = 0n;
    try {
      amount = BigInt(log.data || "0x0");
    } catch {
      continue;
    }
    if (amount !== exactAmount) continue;

    const blockNumber = parseInt(log.blockNumber, 16);
    let tsSec = null;
    if (log.blockTimestamp !== undefined && log.blockTimestamp !== null) {
      const parsedTs =
        typeof log.blockTimestamp === "string"
          ? parseInt(log.blockTimestamp, 16)
          : Number(log.blockTimestamp);
      if (Number.isFinite(parsedTs) && parsedTs > 0) {
        tsSec = parsedTs;
      }
    }
    if (tsSec === null) {
      const blkRes = await callChainJsonRpc(
        { jsonrpc: "2.0", id: 3, method: "eth_getBlockByNumber", params: [log.blockNumber, false] },
        { fetchFn, rpcUrl: resolvedRpcUrl, cfg }
      );
      if (blkRes.ok && blkRes.result?.timestamp) {
        tsSec = parseInt(blkRes.result.timestamp, 16);
      }
    }

    if (Number.isFinite(tsSec) && tsSec < minTs) continue;

    return {
      found: true,
      mode: cfg.chain === "arbitrum" ? "arbitrum-plain-usdc-transfer" : "plain-usdc-transfer",
      chain: cfg.chain,
      needsSettle: false,
      txHash: String(log.transactionHash || "").toLowerCase(),
      payer: cleanPayer,
      network: cfg.network,
      asset: cfg.asset,
      payTo: targetPayTo,
      amountPaid: amount.toString(),
      blockNumber,
      timestampUtc: Number.isFinite(tsSec) ? new Date(tsSec * 1000).toISOString() : null
    };
  }

  const usdcStr = (Number(exactAmount) / 1e6).toFixed(2);
  return {
    found: false,
    reason: `No confirmed ${cfg.chainLabel} USDC transfer of exactly ${usdcStr} USDC from ${cleanPayer} to ${targetPayTo} found in the last ${Math.round(windowSeconds / 60)} minutes.`
  };
}

export async function verifyChainUsdcTxReceipt(
  txHash,
  requiredAmount = FULL_EXPORT_PRICING.amount,
  { chain = "base", exactAmountOnly = false, payTo = null, fetchFn = fetch, rpcUrl = null, env = {} } = {}
) {
  const cfg = getChainPaymentConfig(chain, env);
  if (!cfg) {
    return {
      valid: false,
      reason: `Unsupported payment chain '${chain}'. Expected one of: ${SUPPORTED_PAYMENT_CHAINS.join(", ")}.`
    };
  }
  const targetPayTo = payTo || cfg.payTo;
  const resolvedRpcUrl =
    rpcUrl || (cfg.chain === "arbitrum" ? env?.ARBITRUM_RPC_URL || null : env?.BASE_RPC_URL || null);

  const rpcRes = await callChainJsonRpc(
    {
      jsonrpc: "2.0",
      id: 1,
      method: "eth_getTransactionReceipt",
      params: [txHash]
    },
    { fetchFn, rpcUrl: resolvedRpcUrl, cfg }
  );

  if (!rpcRes.ok) return { valid: false, reason: rpcRes.reason };

  const receipt = rpcRes.result;
  if (!receipt) {
    return { valid: false, reason: `Transaction receipt not found on ${cfg.chainLabel}` };
  }
  if (receipt.status !== "0x1") {
    return { valid: false, reason: `Transaction reverted on ${cfg.chainLabel}` };
  }

  const expectedAsset = normalizeAddr(cfg.asset);
  const expectedRecipient = normalizeAddr(targetPayTo);
  const expectedAmount = BigInt(requiredAmount);
  const logs = Array.isArray(receipt.logs) ? receipt.logs : [];

  for (const log of logs) {
    const topics = Array.isArray(log.topics) ? log.topics : [];
    if (
      normalizeAddr(log.address) === expectedAsset &&
      topics.length >= 3 &&
      String(topics[0]).toLowerCase() === ERC20_TRANSFER_TOPIC
    ) {
      if (topicToAddr(topics[2]) !== expectedRecipient) continue;
      const amount = BigInt(log.data || "0x0");
      const matches = exactAmountOnly ? amount === expectedAmount : amount >= expectedAmount;
      if (matches) {
        return {
          valid: true,
          mode: cfg.chain === "arbitrum" ? "arbitrum-usdc-tx" : "base-usdc-tx",
          chain: cfg.chain,
          needsSettle: false,
          txHash,
          network: cfg.network,
          asset: cfg.asset,
          payTo: targetPayTo,
          payer: topicToAddr(topics[1]),
          amountPaid: amount.toString()
        };
      }
      return {
        valid: false,
        reason: exactAmountOnly
          ? `Incorrect ${cfg.chainLabel} USDC transfer amount: received ${amount.toString()}, required exactly ${expectedAmount.toString()}`
          : `Insufficient ${cfg.chainLabel} USDC transfer: received ${amount.toString()}, required ${expectedAmount.toString()}`
      };
    }
  }

  return {
    valid: false,
    reason: `No ${cfg.chainLabel} USDC Transfer to ${targetPayTo} found in tx ${txHash}`
  };
}

export async function verifyBaseUsdcTxReceipt(
  txHash,
  requiredAmount = FULL_EXPORT_PRICING.amount,
  { fetchFn = fetch, rpcUrl = null, env = {} } = {}
) {
  return verifyChainUsdcTxReceipt(txHash, requiredAmount, {
    chain: "base",
    exactAmountOnly: false,
    fetchFn,
    rpcUrl,
    env
  });
}

export async function verifyX402Payment(
  request,
  resourceUrl,
  pricing = FULL_EXPORT_PRICING,
  env = {},
  fetchFn = fetch
) {
  const cfg = getX402Config(env);
  const paymentHeader =
    request.headers.get("PAYMENT-SIGNATURE") ||
    request.headers.get("X-PAYMENT") ||
    "";

  if (!paymentHeader.trim()) {
    return { valid: false, reason: "Payment required" };
  }

  // Optional explicit chain hint via ?chain= or X-PAYMENT-CHAIN header
  let hintChain = null;
  try {
    const reqUrl = new URL(request.url);
    const rawHint =
      reqUrl.searchParams.get("chain") ||
      request.headers.get("X-PAYMENT-CHAIN") ||
      "";
    if (rawHint.trim()) {
      hintChain = normalizePaymentChain(rawHint);
      if (!hintChain) {
        return {
          valid: false,
          reason: `Unsupported payment chain '${rawHint}'. Expected one of: ${SUPPORTED_PAYMENT_CHAINS.join(", ")}.`
        };
      }
    }
  } catch {
    // Ignore malformed URL
  }

  const parsedHeader = parsePaymentHeader(paymentHeader);
  if (parsedHeader?.kind === "invalid_chain") {
    return {
      valid: false,
      reason: `Unsupported payment chain '${parsedHeader.rawChain}'. Expected one of: ${SUPPORTED_PAYMENT_CHAINS.join(", ")}.`
    };
  }

  if (parsedHeader && (parsedHeader.kind === "tx" || parsedHeader.kind === "payer")) {
    if (parsedHeader.chain && hintChain && parsedHeader.chain !== hintChain) {
      return {
        valid: false,
        reason: `Payment chain mismatch: header specifies '${parsedHeader.chain}' but request specifies '${hintChain}'.`
      };
    }
    const resolvedChain = parsedHeader.chain || hintChain || "base";
    const rpcUrl =
      resolvedChain === "arbitrum" ? env.ARBITRUM_RPC_URL || null : env.BASE_RPC_URL || null;

    if (parsedHeader.kind === "tx") {
      return verifyChainUsdcTxReceipt(parsedHeader.txHash, pricing.amount, {
        chain: resolvedChain,
        exactAmountOnly: resolvedChain === "arbitrum",
        fetchFn,
        rpcUrl,
        env
      });
    }

    const match = await findRecentUsdcTransfer({
      payer: parsedHeader.payer,
      chain: resolvedChain,
      requiredAmount: pricing.amount,
      env,
      fetchFn,
      rpcUrl
    });
    if (match.found) {
      return {
        valid: true,
        mode: match.mode,
        chain: match.chain,
        needsSettle: false,
        txHash: match.txHash,
        payer: match.payer,
        network: match.network,
        asset: match.asset,
        payTo: match.payTo,
        amountPaid: match.amountPaid
      };
    }
    return { valid: false, reason: match.reason };
  }

  if (hintChain === "arbitrum") {
    return {
      valid: false,
      reason: "x402 facilitator authorization is only supported on Base. On Arbitrum One, send a plain 5.00 USDC transfer."
    };
  }

  let decoded;
  try {
    decoded = fromBase64Json(paymentHeader);
  } catch {
    return {
      valid: false,
      reason: "Malformed payment header: expected x402 base64 JSON, tx:<0xhash>, arbitrum:tx:<0xhash>, payer:<0xaddr>, or arbitrum:payer:<0xaddr>"
    };
  }

  if (!decoded || typeof decoded !== "object" || !decoded.payload) {
    return { valid: false, reason: "Invalid x402 payment payload structure" };
  }

  const facilitatorUrl = (
    env.X402_FACILITATOR_URL || cfg.defaultFacilitatorUrl
  ).replace(/\/+$/, "");
  const payloadVersion = decoded.x402Version === 1 ? 1 : cfg.version;
  const requirement =
    payloadVersion === 1
      ? buildLegacyV1PaymentRequirements(resourceUrl, pricing, env)
      : buildPaymentRequirements(pricing, env);

  const facilitatorBody = JSON.stringify({
    x402Version: payloadVersion,
    paymentPayload: decoded,
    paymentRequirements: requirement
  });

  try {
    const verifyRes = await fetchFn(`${facilitatorUrl}/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: facilitatorBody
    });
    if (!verifyRes.ok) {
      return { valid: false, reason: `Facilitator verify rejected with HTTP ${verifyRes.status}` };
    }
    const verifyJson = await verifyRes.json();
    if (!verifyJson?.isValid) {
      return {
        valid: false,
        reason: verifyJson?.invalidReason || "Facilitator rejected x402 payment authorization"
      };
    }
    return {
      valid: true,
      mode: "x402-facilitator",
      chain: "base",
      needsSettle: true,
      payer: verifyJson.payer || null,
      network: cfg.network,
      asset: cfg.asset,
      payTo: cfg.payTo,
      amountPaid: pricing.amount,
      facilitatorUrl,
      facilitatorBody
    };
  } catch (err) {
    return {
      valid: false,
      reason: `Facilitator verification unreachable: ${err instanceof Error ? err.message : String(err)}`
    };
  }
}

export async function settleX402Payment(verification, fetchFn = fetch) {
  if (!verification || !verification.valid) {
    return { settled: false, status: 402, reason: "Payment not verified" };
  }
  if (!verification.needsSettle) {
    return {
      settled: true,
      mode: verification.mode,
      chain: verification.chain || "base",
      payer: verification.payer || null,
      txHash: verification.txHash || null,
      network: verification.network || X402_CONFIG.network,
      asset: verification.asset || X402_CONFIG.asset,
      payTo: verification.payTo || X402_CONFIG.payTo,
      amountPaid: verification.amountPaid
    };
  }

  try {
    const settleRes = await fetchFn(`${verification.facilitatorUrl}/settle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: verification.facilitatorBody
    });
    let settleJson = null;
    try {
      settleJson = await settleRes.json();
    } catch {
      settleJson = null;
    }
    const txHash = settleJson?.transaction || settleJson?.txHash || null;
    if (!settleRes.ok) {
      if (txHash) {
        return {
          settled: true,
          mode: "x402-facilitator",
          chain: verification.chain || "base",
          payer: settleJson?.payer || verification.payer || null,
          txHash,
          network: settleJson?.network || verification.network || X402_CONFIG.network,
          asset: verification.asset || X402_CONFIG.asset,
          payTo: verification.payTo || X402_CONFIG.payTo,
          amountPaid: verification.amountPaid
        };
      }
      return {
        settled: false,
        status: settleRes.status >= 400 && settleRes.status < 500 ? 402 : 502,
        reason: settleJson?.errorReason || `Facilitator settle failed with HTTP ${settleRes.status}`
      };
    }
    if (settleJson?.success === false && !txHash) {
      return {
        settled: false,
        status: 402,
        reason: settleJson?.errorReason || "Facilitator settlement rejected"
      };
    }
    return {
      settled: true,
      mode: "x402-facilitator",
      chain: verification.chain || "base",
      payer: settleJson?.payer || verification.payer || null,
      txHash,
      network: settleJson?.network || verification.network || X402_CONFIG.network,
      asset: verification.asset || X402_CONFIG.asset,
      payTo: verification.payTo || X402_CONFIG.payTo,
      amountPaid: verification.amountPaid
    };
  } catch (err) {
    return {
      settled: false,
      status: 502,
      reason: `Facilitator settlement unreachable: ${err instanceof Error ? err.message : String(err)}`
    };
  }
}

export function buildX402DiscoveryManifest(origin, env = {}, { paymentsClosed = PAYMENTS_CLOSED } = {}) {
  const cfg = getX402Config(env);
  return {
    x402Version: cfg.version,
    name: "CipherHouse Crypto Tax History Export",
    description:
      "Hyperliquid tax history export (Koinly, Awaken Perpetuals, CoinTracker, Generic CSV) with truncation auditing and free client-side 2026 Form 1099-DA diff checker.",
    homepage: origin,
    facilitator: cfg.defaultFacilitatorUrl,
    network: cfg.network,
    chainId: cfg.chainId,
    asset: cfg.asset,
    ...(paymentsClosed ? {} : { payTo: cfg.payTo }),
    endpoints: paymentsClosed ? [] : [
      {
        path: FULL_EXPORT_PRICING.path,
        method: "GET",
        name: FULL_EXPORT_PRICING.name,
        description: FULL_EXPORT_PRICING.description,
        priceUsd: FULL_EXPORT_PRICING.priceUsd,
        amount: FULL_EXPORT_PRICING.amount,
        mimeType: FULL_EXPORT_PRICING.mimeType,
        queryParams: {
          address: "0x...",
          year: "2026|2025|2024|all",
          format: "koinly|awaken|awaken_standard|cointracker|generic|all"
        }
      }
    ]
  };
}
