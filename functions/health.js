import { jsonResponse, optionsResponse } from "../src/http.mjs";
import { FULL_EXPORT_PRICING, getX402Config } from "../src/x402.mjs";

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === "OPTIONS") return optionsResponse();
  const cfg = getX402Config(env);
  return jsonResponse({
    ok: true,
    service: "cipherhouse-tax-history-export",
    venue: "hyperliquid",
    network: cfg.network,
    chainLabel: cfg.chainLabel,
    isTestnet: cfg.isTestnet,
    payTo: cfg.payTo,
    priceUsdc: FULL_EXPORT_PRICING.priceUsd,
    timestampUtc: new Date().toISOString()
  });
}
