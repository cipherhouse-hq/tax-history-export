import { isValidEvmAddress } from "../../../src/hyperliquid.mjs";
import { jsonResponse, optionsResponse, paymentsClosedResponse } from "../../../src/http.mjs";
import {
  FULL_EXPORT_PRICING,
  PAYMENTS_CLOSED,
  PLAIN_TRANSFER_WINDOW_SECONDS,
  SUPPORTED_PAYMENT_CHAINS,
  findRecentUsdcTransfer,
  getChainPaymentConfig
} from "../../../src/x402.mjs";

/**
 * Memo-less plain USDC transfer auto-detection endpoint.
 * GET /api/payment/check?payer=0x...&chain=base|arbitrum
 */
export async function onRequest(context, { paymentsClosed = PAYMENTS_CLOSED } = {}) {
  const { request, env } = context;
  if (request.method === "OPTIONS") return optionsResponse();
  if (request.method !== "GET") {
    return jsonResponse({ error: "Method Not Allowed. Use GET." }, 405);
  }
  if (paymentsClosed) return paymentsClosedResponse();

  const url = new URL(request.url);
  const payer = (url.searchParams.get("payer") || "").trim();
  const rawChain = (url.searchParams.get("chain") || "base").trim().toLowerCase();

  if (!isValidEvmAddress(payer)) {
    return jsonResponse(
      { error: "Invalid sending wallet address. Expected a 42-character 0x address." },
      400
    );
  }

  const cfg = getChainPaymentConfig(rawChain, env);
  if (!cfg) {
    return jsonResponse(
      {
        error: `Unsupported chain '${rawChain}'. Expected one of: ${SUPPORTED_PAYMENT_CHAINS.join(", ")}.`
      },
      400
    );
  }

  const rpcUrl =
    cfg.chain === "arbitrum" ? env?.ARBITRUM_RPC_URL || null : env?.BASE_RPC_URL || null;

  const match = await findRecentUsdcTransfer({
    payer,
    chain: cfg.chain,
    requiredAmount: FULL_EXPORT_PRICING.amount,
    windowSeconds: PLAIN_TRANSFER_WINDOW_SECONDS,
    env,
    rpcUrl
  });

  if (!match.found) {
    return jsonResponse(
      {
        found: false,
        chain: cfg.chain,
        expectedUsdc: FULL_EXPORT_PRICING.priceUsd,
        payTo: cfg.payTo,
        asset: cfg.asset,
        network: cfg.network,
        chainLabel: cfg.chainLabel,
        explorerBaseUrl: cfg.explorerBaseUrl,
        windowMinutes: Math.round(PLAIN_TRANSFER_WINDOW_SECONDS / 60),
        reason: match.reason
      },
      200,
      { "Cache-Control": "no-store" }
    );
  }

  return jsonResponse(
    {
      found: true,
      chain: cfg.chain,
      txHash: match.txHash,
      payer: match.payer,
      amountPaid: match.amountPaid,
      expectedUsdc: FULL_EXPORT_PRICING.priceUsd,
      blockNumber: match.blockNumber,
      timestampUtc: match.timestampUtc,
      network: match.network,
      asset: cfg.asset,
      chainLabel: cfg.chainLabel,
      explorerBaseUrl: cfg.explorerBaseUrl
    },
    200,
    { "Cache-Control": "no-store" }
  );
}
