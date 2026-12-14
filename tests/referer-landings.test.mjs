import assert from "node:assert/strict";
import test from "node:test";
import { onRequest as middlewareOnRequest } from "../functions/_middleware.js";
import { onRequest as metricsOnRequest } from "../functions/api/metrics.js";
import { MAX_REFERER_HOSTS_PER_DAY, recordPageViewMetric, refererLandingHost } from "../src/metrics.mjs";

const HUMAN = {
  accept: "text/html",
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "accept-language": "en-US,en;q=0.9",
  "sec-fetch-mode": "navigate"
};
const BOT = { accept: "text/html", "user-agent": "cipherhouse-selftest-bot" };
const HOST = "https://cipherhouse-tax-history.pages.dev";

function makeKvEnv() {
  const store = new Map();
  return {
    METRICS_KV: {
      async get(key) {
        return store.has(key) ? store.get(key) : null;
      },
      async put(key, val) {
        store.set(key, val);
      }
    }
  };
}

const req = (referer, headers = HUMAN, path = "/") =>
  new Request(HOST + path, { headers: referer ? { ...headers, referer } : headers });

test("refererLandingHost: none, own host, external with path/query, www stripping, garbage", () => {
  assert.equal(refererLandingHost(req()), "(direct)");
  assert.equal(refererLandingHost(req(HOST + "/diff")), "(internal)");
  assert.equal(refererLandingHost(req("https://abc.cipherhouse-tax-history.pages.dev/")), "(internal)");
  assert.equal(refererLandingHost(req("https://tax.ratingplay.cc/")), "(internal)");
  assert.equal(refererLandingHost(req("https://AlternativeTo.net/software/x?y=1#z")), "alternativeto.net");
  assert.equal(refererLandingHost(req("https://www.cipherhouse-selftest.example/path?x=1")), "cipherhouse-selftest.example");
  assert.equal(refererLandingHost(req("not a url")), "other");
});

test("landings count by referer host with human/bot split, independent of utm; 30 zero-filled days", async () => {
  const env = makeKvEnv();
  const visit = (r) => middlewareOnRequest({ request: r, env, next: async () => new Response("<html>ok</html>") });
  await visit(req());
  await visit(req(HOST + "/"));
  await visit(req("https://www.alternativeto.net/software/x?q=1", HUMAN, "/?utm_source=dev.to&utm_medium=directory"));
  await visit(req("https://www.cipherhouse-selftest.example/path?x=1", BOT));

  const m = await (await metricsOnRequest({ request: new Request(HOST + "/api/metrics"), env })).json();
  const r = m.referer_landings_utc;
  assert.equal(r.window_days, 30);
  assert.equal(r.daily.length, 30);
  assert.deepEqual(r.daily[0].by_host, {});
  assert.deepEqual(r.daily[0].direct, { human: 0, bot: 0 });
  assert.deepEqual(r.direct, { human: 1, bot: 0 });
  assert.deepEqual(r.internal, { human: 1, bot: 0 });
  assert.deepEqual(r.by_host["alternativeto.net"], { human: 1, bot: 0 });
  assert.deepEqual(r.by_host["cipherhouse-selftest.example"], { human: 0, bot: 1 });
  assert.deepEqual(r.daily.at(-1).by_host["cipherhouse-selftest.example"], { human: 0, bot: 1 });
  assert.deepEqual(m.utm_landings.by_source["dev.to"], { human: 1, bot: 0 });
  assert.equal(JSON.stringify(m).includes("software"), false);
  // Existing per-day referrers key is unchanged (human, raw host).
  assert.equal(m.daily.at(-1).referrers["www.alternativeto.net"], 1);
});

test("more than 200 hosts in a day overflow into other", async () => {
  const env = makeKvEnv();
  for (let i = 0; i < MAX_REFERER_HOSTS_PER_DAY + 5; i++) {
    await recordPageViewMetric(env, req(`https://site${i}.example/`));
  }
  await recordPageViewMetric(env, req("https://site0.example/"));
  const m = await (await metricsOnRequest({ request: new Request(HOST + "/api/metrics"), env })).json();
  const today = m.referer_landings_utc.daily.at(-1).by_host;
  assert.equal(Object.keys(today).length, MAX_REFERER_HOSTS_PER_DAY + 1);
  assert.deepEqual(today.other, { human: 5, bot: 0 });
  assert.deepEqual(today["site0.example"], { human: 2, bot: 0 });
});
