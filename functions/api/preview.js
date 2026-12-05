import { buildPreviewExports } from "../../src/exporters.mjs";
import {
  SUPPORTED_YEARS,
  fetchHyperliquidTaxHistory,
  isValidEvmAddress
} from "../../src/hyperliquid.mjs";
import { jsonResponse, optionsResponse } from "../../src/http.mjs";
import { recordPreviewMetric } from "../../src/metrics.mjs";
import { ARBITRUM_CONFIG, FULL_EXPORT_PRICING, getX402Config } from "../../src/x402.mjs";

/**
 * Free preview endpoint:
 * GET /api/preview?address=0x...&year=2026
 * Returns summary, truncation audit, and first 25 rows of all 4 CSV formats.
 */
export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === "OPTIONS") return optionsResponse();
  if (request.method !== "GET") {
    return jsonResponse({ error: "Method Not Allowed. Use GET." }, 405);
  }

  const url = new URL(request.url);
  const address = (url.searchParams.get("address") || "").trim();
  const year = (url.searchParams.get("year") || "2026").trim().toLowerCase();

  if (!isValidEvmAddress(address)) {
    return jsonResponse(
      { error: "Invalid Hyperliquid address. Expected a 42-character 0x EVM address." },
      400
    );
  }
  if (!SUPPORTED_YEARS.includes(year)) {
    return jsonResponse(
      { error: `Unsupported tax year '${year}'. Expected one of: ${SUPPORTED_YEARS.join(", ")}.` },
      400
    );
  }

  let history;
  try {
    history = await fetchHyperliquidTaxHistory(address, {
      year,
      maxFillPages: 12,
      maxFundingPages: 20,
      maxLedgerPages: 10,
      pageDelayMs: 120
    });
  } catch (err) {
    return jsonResponse(
      {
        error: "Failed to fetch Hyperliquid history from public API.",
        detail: err instanceof Error ? err.message : String(err)
      },
      502
    );
  }

  const previews = buildPreviewExports(history, 25);
  const cfg = getX402Config(env);

  const dailyCounts = new Map();
  for (const f of history.fills) {
    if (typeof f?.time === "number" && Number.isFinite(f.time)) {
      const day = new Date(f.time).toISOString().slice(0, 10);
      dailyCounts.set(day, (dailyCounts.get(day) || 0) + 1);
    }
  }
  const dailyFills = [...dailyCounts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, count]) => ({ date, count }));

  const metricPromise = recordPreviewMetric(env, request).catch(() => {});
  if (typeof context.waitUntil === "function") {
    context.waitUntil(metricPromise);
  } else {
    await metricPromise;
  }

  return jsonResponse(
    {
      venue: "hyperliquid",
      address: history.address,
      year: history.year,
      yearLabel: history.yearLabel,
      fetchedAtUtc: history.fetchedAtUtc,
      summary: history.summary,
      truncation: history.truncation,
      pagination: history.pagination,
      dailyFills,
      previews,
      pricing: {
        priceUsdc: FULL_EXPORT_PRICING.priceUsd,
        amountRaw: FULL_EXPORT_PRICING.amount,
        network: cfg.network,
        chainId: cfg.chainId,
        chainLabel: cfg.chainLabel,
        asset: cfg.asset,
        payTo: cfg.payTo,
        isTestnet: cfg.isTestnet,
        basescanBaseUrl: cfg.basescanBaseUrl,
        chains: {
          base: {
            chain: "base",
            chainLabel: cfg.chainLabel,
            network: cfg.network,
            chainId: cfg.chainId,
            asset: cfg.asset,
            payTo: cfg.payTo,
            explorerBaseUrl: cfg.explorerBaseUrl || cfg.basescanBaseUrl,
            supportsX402: true
          },
          arbitrum: {
            chain: "arbitrum",
            chainLabel: ARBITRUM_CONFIG.chainLabel,
            network: ARBITRUM_CONFIG.network,
            chainId: ARBITRUM_CONFIG.chainId,
            asset: ARBITRUM_CONFIG.asset,
            payTo: ARBITRUM_CONFIG.payTo,
            explorerBaseUrl: ARBITRUM_CONFIG.explorerBaseUrl,
            supportsX402: false
          }
        }
      }
    },
    200,
    { "Cache-Control": "no-store" }
  );
}
