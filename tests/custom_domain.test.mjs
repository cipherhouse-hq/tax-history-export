import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../functions/_middleware.js";
import { onRequest as x402ManifestRequest } from "../functions/.well-known/x402.json.js";

test("middleware adds X-Robots-Tag: noindex on pages.dev and omits it on taxhistory.ratingplay.cc", async () => {
  const next = async () => new Response("<html></html>", {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });

  const customRes = await onRequest({
    request: new Request("https://taxhistory.ratingplay.cc/", { headers: { accept: "text/html" } }),
    env: {},
    next,
  });
  assert.equal(customRes.headers.get("X-Robots-Tag"), null);

  const pagesRes = await onRequest({
    request: new Request("https://cipherhouse-tax-history.pages.dev/", { headers: { accept: "text/html" } }),
    env: {},
    next,
  });
  assert.equal(pagesRes.headers.get("X-Robots-Tag"), "noindex");
});

test("well-known x402 manifest points to taxhistory.ratingplay.cc on production hosts", async () => {
  for (const host of ["https://taxhistory.ratingplay.cc", "https://cipherhouse-tax-history.pages.dev"]) {
    const res = await x402ManifestRequest({
      request: new Request(`${host}/.well-known/x402.json`),
      env: {},
    });
    assert.equal(res.status, 200);
    const text = JSON.stringify(await res.json());
    assert.ok(text.includes("https://taxhistory.ratingplay.cc"), `Expected manifest on ${host} to use custom host`);
    assert.equal(text.includes("cipherhouse-tax-history.pages.dev"), false);
  }
});
