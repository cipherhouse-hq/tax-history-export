import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { onRequest as manifestRequest } from "../functions/.well-known/x402.json.js";
import { onRequest as paymentCheck } from "../functions/api/payment/check.js";
import { onRequest as healthRequest } from "../functions/health.js";
import { handlePaidExport } from "../src/http.mjs";

const ADDRESS = "0x1111111111111111111111111111111111111111";
const TX = `0x${"a".repeat(64)}`;
const PAY_TO = /0x9bf9be52795B16B15984Cb031bA26A8718a05737/i;
const neverFetch = () => assert.fail("a closed route must not read or settle anything");

test("paid export answers 503 without a payment challenge", async () => {
  const cases = [
    ["GET", "", {}],
    ["GET", `?address=${ADDRESS}&year=2026&format=all`, {}],
    ["HEAD", `?address=${ADDRESS}&year=2026`, {}],
    ["GET", `?address=${ADDRESS}&year=2026`, { "X-PAYMENT": `base:tx:${TX}` }],
    ["GET", `?address=${ADDRESS}&year=2026`, { "PAYMENT-SIGNATURE": "e30=" }]
  ];
  for (const [method, query, headers] of cases) {
    const request = new Request(`https://example.com/api/export${query}`, { method, headers });
    const res = await handlePaidExport({ request, env: {} }, { fetchFn: neverFetch });
    assert.equal(res.status, 503, `${method} ${query}`);
    for (const name of ["payment-required", "www-authenticate", "x-402-payto", "x-402-amount"]) {
      assert.equal(res.headers.get(name), null, name);
    }
    assert.doesNotMatch(await res.text(), PAY_TO);
  }
});

test("payment check does not accept a transaction", async () => {
  const request = new Request(`https://example.com/api/payment/check?payer=${ADDRESS}&chain=base`);
  assert.equal((await paymentCheck({ request, env: {} })).status, 503);
});

test("no page, manifest or health answer carries pay data", async () => {
  for (const [handler, path] of [[manifestRequest, "/.well-known/x402.json"], [healthRequest, "/health"]]) {
    const res = await handler({ request: new Request(`https://example.com${path}`), env: {} });
    assert.doesNotMatch(await res.text(), PAY_TO, path);
  }
  for (const file of ["index.html", "app.js", "diff.html", "terms.html"]) {
    const text = readFileSync(new URL(`../public/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(text, PAY_TO, file);
    assert.doesNotMatch(text, /"offers"|\b5(\.00)? USDC on Base|Pay 5 USDC/, file);
  }
});
