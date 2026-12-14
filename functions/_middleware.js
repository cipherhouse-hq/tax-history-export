import { recordPageViewMetric } from "../src/metrics.mjs";

const PAGE_PATHS = new Set(["/", "/index.html", "/diff", "/diff.html"]);

function withPagesNoindex(request, response) {
  if (!response) return response;
  try {
    const host = new URL(request.url).hostname.toLowerCase();
    if (!/\.pages\.dev$/i.test(host) || response.headers.has("X-Robots-Tag")) {
      return response;
    }
    const headers = new Headers(response.headers);
    headers.set("X-Robots-Tag", "noindex");
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  } catch {
    return response;
  }
}

// Server-side page-view logging (no third-party script). Bot filter lives in classifyTraffic.
export async function onRequest(context) {
  const { request, env } = context;
  const response = await context.next();
  try {
    if (request.method === "GET" && PAGE_PATHS.has(new URL(request.url).pathname)) {
      const accept = request.headers.get("accept") || "";
      if (accept.includes("text/html") && response.status === 200) {
        const p = recordPageViewMetric(env, request).catch(() => {});
        if (typeof context.waitUntil === "function") context.waitUntil(p);
        else await p;
      }
    }
  } catch {
    // never break page serving
  }
  return withPagesNoindex(request, response);
}
