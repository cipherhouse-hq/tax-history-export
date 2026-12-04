import { isValidEvmAddress } from "../../../src/hyperliquid.mjs";
import { jsonResponse, optionsResponse } from "../../../src/http.mjs";
import {
  FULL_EXPORT_PRICING,
  PLAIN_TRANSFER_WINDOW_SECONDS,
  findRecentUsdcTransfer,
  getX402Config
} from "../../../src/x402.mjs";

/**
 * Memo-less plain USDC transfer auto-detection endpoint.
 * GET /api/payment/check?payer=0x...
 */
export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === "OPTIONS") return optionsResponse();
  if (request.method !== "GET") {
    return jsonResponse({ error: "Method Not Allowed. Use GET." }, 405);
  }

  const url = new URL(request.url);
  const payer = (url.searchParams.get("payer") || "").trim();

  if (!isValidEvmAddress(payer)) {
    return jsonResponse(
      { error: "Invalid sending wallet address. Expected a 42-character 0x address." },
      400
    );
  }

  const cfg = getX402Config(env);
  const match = await findRecentUsdcTransfer({
    payer,
    requiredAmount: FULL_EXPORT_PRICING.amount,
    windowSeconds: PLAIN_TRANSFER_WINDOW_SECONDS,
    env,
    rpcUrl: env?.BASE_RPC_URL || null
  });

  if (!match.found) {
    return jsonResponse(
      {
        found: false,
        expectedUsdc: FULL_EXPORT_PRICING.priceUsd,
        payTo: cfg.payTo,
        network: cfg.network,
        chainLabel: cfg.chainLabel,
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
      txHash: match.txHash,
      payer: match.payer,
      amountPaid: match.amountPaid,
      expectedUsdc: FULL_EXPORT_PRICING.priceUsd,
      blockNumber: match.blockNumber,
      timestampUtc: match.timestampUtc,
      network: match.network,
      chainLabel: cfg.chainLabel
    },
    200,
    { "Cache-Control": "no-store" }
  );
}
