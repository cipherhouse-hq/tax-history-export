import { recordPageViewMetric } from "../src/metrics.mjs";

const PAGE_PATHS = new Set(["/", "/index.html", "/diff", "/diff.html"]);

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
  return response;
}
