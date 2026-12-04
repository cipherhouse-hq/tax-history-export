import { jsonResponse, optionsResponse } from "../../src/http.mjs";
import {
  getPublicMetrics,
  recordAwakenRefClickMetric,
  recordDiffRunMetric,
  recordPayStepViewMetric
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

    if (body?.event === "pay_step_view") {
      const result = await recordPayStepViewMetric(env, request);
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
    return jsonResponse(
      { error: "Unsupported metrics event. Expected 'pay_step_view', 'diff_runs', or 'awaken_ref_clicks'." },
      400
    );
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return jsonResponse({ error: "Method Not Allowed. Use GET or POST." }, 405);
  }

  const metrics = await getPublicMetrics(env);
  return jsonResponse(metrics, 200, { "Cache-Control": "no-store" });
}
