import {
  EXPORT_FORMATS,
  buildExportForFormat
} from "./exporters.mjs";
import {
  SUPPORTED_YEARS,
  fetchHyperliquidTaxHistory,
  isValidEvmAddress,
  normalizeAddress
} from "./hyperliquid.mjs";
import { hasConsumedPaymentTx, recordPaySuccessMetric } from "./metrics.mjs";
import {
  FULL_EXPORT_PRICING,
  PAYMENTS_CLOSED,
  buildPaymentRequiredResponse,
  getChainPaymentConfig,
  getX402Config,
  settleX402Payment,
  toBase64Json,
  verifyX402Payment
} from "./x402.mjs";

export const CORS_HEADERS = Object.freeze({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-PAYMENT, PAYMENT-SIGNATURE, X-PAYMENT-CHAIN, Authorization",
  "Access-Control-Expose-Headers":
    "PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-PAYMENT-RESPONSE, X-402-Version, X-402-Network, X-402-Chain-Id, X-402-Asset, X-402-PayTo, X-402-Amount, WWW-Authenticate, Content-Disposition"
});

export function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders
    }
  });
}

export function optionsResponse() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export function paymentsClosedResponse() {
  return jsonResponse({ error: "Paid downloads are closed." }, 503, { "Cache-Control": "no-store" });
}

export async function handlePaidExport(context, { fetchFn = fetch, paymentsClosed = PAYMENTS_CLOSED } = {}) {
  const { request, env } = context;
  if (request.method === "OPTIONS") return optionsResponse();
  if (request.method !== "GET" && request.method !== "HEAD") {
    return jsonResponse({ error: "Method Not Allowed. Use GET." }, 405);
  }
  if (paymentsClosed) return paymentsClosedResponse();

  const url = new URL(request.url);
  const address = (url.searchParams.get("address") || "").trim();
  const year = (url.searchParams.get("year") || "2026").trim().toLowerCase();
  const format = (url.searchParams.get("format") || "all").trim().toLowerCase();

  if (!isValidEvmAddress(address)) {
    return jsonResponse(
      { error: "Invalid or missing Hyperliquid wallet address. Provide ?address=0x... (42 chars)." },
      400
    );
  }
  if (!SUPPORTED_YEARS.includes(year)) {
    return jsonResponse(
      { error: `Unsupported tax year '${year}'. Expected one of: ${SUPPORTED_YEARS.join(", ")}.` },
      400
    );
  }
  if (format !== "all" && !EXPORT_FORMATS.includes(format)) {
    return jsonResponse(
      { error: `Unsupported format '${format}'. Expected all, ${EXPORT_FORMATS.join(", ")}.` },
      400
    );
  }

  const cfg = getX402Config(env);

  // Phase 1: Verify payment (x402 signature, tx:<0xhash>, arbitrum:tx:<0xhash>, payer:<0xaddr>, or arbitrum:payer:<0xaddr>) BEFORE fetching or settling
  const verification = await verifyX402Payment(
    request,
    url.toString(),
    FULL_EXPORT_PRICING,
    env,
    fetchFn
  );
  if (!verification.valid) {
    return buildPaymentRequiredResponse(
      url.toString(),
      FULL_EXPORT_PRICING,
      verification.reason,
      CORS_HEADERS,
      env
    );
  }

  // Prevent double-unlock: reject already-consumed tx hashes before fetching or settling
  if (verification.txHash) {
    const alreadyUsed = await hasConsumedPaymentTx(env, { txHash: verification.txHash });
    if (alreadyUsed) {
      return buildPaymentRequiredResponse(
        url.toString(),
        FULL_EXPORT_PRICING,
        "Payment transaction has already been used to unlock an export.",
        CORS_HEADERS,
        env
      );
    }
  }

  // Phase 2: Fetch Hyperliquid history BEFORE settling x402
  let history;
  try {
    history = await fetchHyperliquidTaxHistory(address, {
      year,
      fetchFn,
      maxFillPages: 12,
      maxFundingPages: 20,
      maxLedgerPages: 10,
      pageDelayMs: 120
    });
  } catch (err) {
    return jsonResponse(
      {
        error: "Upstream Hyperliquid API error (payment not settled)",
        detail: err instanceof Error ? err.message : String(err)
      },
      502
    );
  }

  // Phase 3: Settle x402 payment (no-op for already-confirmed plain Base USDC tx)
  const settlement = await settleX402Payment(verification, fetchFn);
  if (!settlement.settled) {
    if (settlement.status === 402) {
      return buildPaymentRequiredResponse(
        url.toString(),
        FULL_EXPORT_PRICING,
        settlement.reason,
        CORS_HEADERS,
        env
      );
    }
    return jsonResponse({ error: "Payment settlement error", detail: settlement.reason }, 502);
  }

  const txHash = settlement.txHash || null;
  const paymentChain = settlement.chain || verification.chain || "base";
  const chainCfg = getChainPaymentConfig(paymentChain, env) || cfg;

  if (txHash) {
    const alreadyUsed = await hasConsumedPaymentTx(env, { txHash });
    if (alreadyUsed) {
      return buildPaymentRequiredResponse(
        url.toString(),
        FULL_EXPORT_PRICING,
        "Payment transaction has already been used to unlock an export.",
        CORS_HEADERS,
        env
      );
    }
  }

  await recordPaySuccessMetric(env, { chain: paymentChain, txHash, request }).catch(() => {});

  const paymentReceipt = {
    success: true,
    settled: true,
    mode: settlement.mode,
    chain: paymentChain,
    network: settlement.network || chainCfg.network,
    asset: settlement.asset || chainCfg.asset,
    payTo: settlement.payTo || chainCfg.payTo,
    payer: settlement.payer || "",
    amountPaid: settlement.amountPaid,
    transaction: txHash || "",
    txHash
  };

  const paymentResponseB64 = toBase64Json({
    success: true,
    transaction: paymentReceipt.transaction,
    network: paymentReceipt.network,
    payer: paymentReceipt.payer
  });

  const baseHeaders = {
    "Cache-Control": "no-store",
    "PAYMENT-RESPONSE": paymentResponseB64,
    "X-PAYMENT-RESPONSE": JSON.stringify(paymentReceipt),
    ...CORS_HEADERS
  };

  const shortAddr = normalizeAddress(address).slice(0, 10);

  if (format === "all") {
    const files = {};
    for (const fmt of EXPORT_FORMATS) {
      const built = buildExportForFormat(history, fmt);
      files[fmt] = {
        filename: `cipherhouse-hyperliquid-${shortAddr}-${year}-${fmt}.csv`,
        rowCount: built.rows.length,
        csv: built.csv
      };
    }
    return new Response(
      JSON.stringify(
        {
          venue: "hyperliquid",
          address: history.address,
          year: history.year,
          fetchedAtUtc: history.fetchedAtUtc,
          summary: history.summary,
          truncation: history.truncation,
          payment: paymentReceipt,
          files
        },
        null,
        2
      ),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          ...baseHeaders
        }
      }
    );
  }

  const built = buildExportForFormat(history, format);
  const filename = `cipherhouse-hyperliquid-${shortAddr}-${year}-${format}.csv`;
  return new Response(built.csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      ...baseHeaders
    }
  });
}
