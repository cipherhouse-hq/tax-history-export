import { jsonResponse, optionsResponse } from "../../src/http.mjs";
import {
  getPublicMetrics,
  recordAwakenRefClickMetric,
  recordDiffRunMetric,
  recordOwnWalletPreviewMetric,
  recordPayStepViewMetric,
  recordPreferArbitrumUsdcMetric,
  recordPreferCardFiatMetric,
  recordSampleViewMetric
} from "../../src/metrics.mjs";

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === "OPTIONS") return optionsResponse();

  if (request.method === "POST") {
    let body = {};
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON body." }, 400);
    }

    if (body?.event === "sample_view") {
      const result = await recordSampleViewMetric(env, request, { src: body?.src });
      return jsonResponse({ ok: true, event: "sample_view", ...result }, 200, {
        "Cache-Control": "no-store"
      });
    }
    if (body?.event === "own_wallet_preview") {
      const result = await recordOwnWalletPreviewMetric(env, request, { src: body?.src });
      return jsonResponse({ ok: true, event: "own_wallet_preview", ...result }, 200, {
        "Cache-Control": "no-store"
      });
    }
    if (body?.event === "pay_step_view") {
      const result = await recordPayStepViewMetric(env, request, { src: body?.src });
      return jsonResponse({ ok: true, event: "pay_step_view", ...result }, 200, {
        "Cache-Control": "no-store"
      });
    }
    if (body?.event === "diff_runs") {
      const result = await recordDiffRunMetric(env, request);
      return jsonResponse({ ok: true, event: "diff_runs", ...result }, 200, {
        "Cache-Control": "no-store"
      });
    }
    if (body?.event === "awaken_ref_clicks") {
      const result = await recordAwakenRefClickMetric(env, request);
      return jsonResponse({ ok: true, event: "awaken_ref_clicks", ...result }, 200, {
        "Cache-Control": "no-store"
      });
    }
    if (body?.event === "prefer_arbitrum_usdc") {
      const result = await recordPreferArbitrumUsdcMetric(env, request);
      return jsonResponse({ ok: true, event: "prefer_arbitrum_usdc", ...result }, 200, {
        "Cache-Control": "no-store"
      });
    }
    if (body?.event === "prefer_card_fiat") {
      const result = await recordPreferCardFiatMetric(env, request);
      return jsonResponse({ ok: true, event: "prefer_card_fiat", ...result }, 200, {
        "Cache-Control": "no-store"
      });
    }
    return jsonResponse(
      {
        error:
          "Unsupported metrics event. Expected 'sample_view', 'own_wallet_preview', 'pay_step_view', 'diff_runs', 'awaken_ref_clicks', 'prefer_arbitrum_usdc', or 'prefer_card_fiat'."
      },
      400
    );
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return jsonResponse({ error: "Method Not Allowed. Use GET or POST." }, 405);
  }

  const metrics = await getPublicMetrics(env);
  return jsonResponse(metrics, metrics.ok ? 200 : 500, { "Cache-Control": "no-store" });
}
