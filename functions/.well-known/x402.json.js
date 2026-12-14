import { jsonResponse, optionsResponse } from "../../src/http.mjs";
import { buildX402DiscoveryManifest } from "../../src/x402.mjs";

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === "OPTIONS") return optionsResponse();
  const url = new URL(request.url);
  const origin = url.hostname.endsWith(".cipherhouse-tax-history.pages.dev")
    ? url.origin
    : "https://taxhistory.ratingplay.cc";
  return jsonResponse(buildX402DiscoveryManifest(origin, env), 200, {
    "Cache-Control": "public, max-age=300"
  });
}
