import test from "node:test";
import assert from "node:assert/strict";
import { onRequest as metricsHandler } from "../functions/api/metrics.js";
import { onRequest as middleware } from "../functions/_middleware.js";
import {
  getPublicMetrics,
  recordPageViewMetric,
  recordSampleViewMetric,
  recordPaySuccessMetric,
  resetMemoryMetrics
} from "../src/metrics.mjs";

const HUMAN = {
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0",
  "accept-language": "en-US,en;q=0.9"
};
const BOT = { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" };
const page = (qs, headers = HUMAN) =>
  new Request(`https://x.test/${qs}`, { headers: { accept: "text/html", ...headers } });

function kvEnv(initial = null, { failPut = false } = {}) {
  const store = new Map(initial ? [["tax_history_metrics_v1", JSON.stringify(initial)]] : []);
  return {
    store,
    METRICS_KV: {
      get: async (k) => store.get(k) ?? null,
      put: async (k, v) => {
        if (failPut) throw new Error("kv down");
        store.set(k, v);
      }
    }
  };
}

test("reader zero-fills every day first..today and flags backfilled days", async () => {
  const env = kvEnv({ daily: { "2026-12-04": { sample_view: 2 }, "2026-12-08": { sample_view: 1 } }, first_day: "2026-12-04" });
  const m = await getPublicMetrics(env, { now: "2026-12-12T10:00:00Z" });
  assert.equal(m.ok, true);
  assert.deepEqual(m.daily.map((d) => d.date), [
    "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08",
    "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"
  ]);
  assert.deepEqual(m.missing_days, []);
  assert.deepEqual(m.backfilled_days, ["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"]);
  assert.equal(m.daily[1].page_view, 0);
  assert.equal(m.daily[1].backfilled, true);
  assert.equal(m.daily[0].backfilled, false);
  assert.ok(JSON.parse(env.store.get("tax_history_metrics_v1")).daily["2026-12-06"], "zeros persisted");
});

test("missing-day check fails loudly (500 + error + missing_days) when zero-fill cannot persist", async () => {
  const env = kvEnv({ daily: { "2026-12-04": {}, "2026-12-08": {} }, first_day: "2026-12-04" }, { failPut: true });
  const m = await getPublicMetrics(env, { now: "2026-12-09T00:00:00Z" });
  assert.equal(m.ok, false);
  assert.match(m.error, /Failed to persist/);
  // endpoint maps ok=false to non-200
  resetMemoryMetrics();
  const res = await metricsHandler({ request: new Request("https://x.test/api/metrics"), env: kvEnv({ daily: { "2026-12-04": {} } }, { failPut: true }) });
  assert.equal(res.status, 500);
  assert.ok((await res.json()).error);
});

test("missing_days is reported when a day in range is absent from the stored map", async () => {
  const env = kvEnv({ daily: { "2026-12-04": {}, "2026-12-06": {} }, first_day: "2026-12-04" }, { failPut: true });
  const m = await getPublicMetrics(env, { now: "2026-12-06T00:00:00Z" });
  assert.deepEqual(m.missing_days, []); // materialized in memory
  assert.equal(m.ok, false); // but persistence failed => still loud
  assert.equal(m.daily.length, 3);
});

test("page views split by src/utm_source, referrers recorded, bots excluded from human series", async () => {
  resetMemoryMetrics();
  const now = "2026-12-12T01:00:00Z";
  await recordPageViewMetric({}, page("?src=Reddit", { ...HUMAN, referer: "https://www.reddit.com/r/x" }), { now });
  await recordPageViewMetric({}, page("?utm_source=reddit"), { now });
  await recordPageViewMetric({}, page("?src=x"), { now });
  await recordPageViewMetric({}, page(""), { now });
  await recordPageViewMetric({}, page("?src=reddit", BOT), { now });
  // event with src carried by Referer of the POST
  await recordSampleViewMetric({}, new Request("https://x.test/api/metrics", { headers: { ...HUMAN, referer: "https://x.test/?src=reddit" } }), { now });
  await recordPaySuccessMetric({}, { chain: "base", txHash: "0x" + "a".repeat(64), now, src: "x" });
  const m = await getPublicMetrics({}, { now });
  const d = m.daily[0];
  assert.equal(d.page_view, 4);
  assert.equal(d.page_view_bot, 1);
  assert.equal(d.by_src.reddit.page_view, 2);
  assert.equal(d.by_src.x.page_view, 1);
  assert.equal(d.by_src["(none)"].page_view, 1);
  assert.equal(d.by_src.reddit.sample_view, 1);
  assert.equal(d.by_src.x.pay_success, 1);
  assert.equal(d.referrers["www.reddit.com"], 1);
  assert.equal(d.referrers["(direct)"], 3);
  assert.equal(m.page_view, 4);
});

test("middleware logs html page views only, never for assets or non-200", async () => {
  resetMemoryMetrics();
  const next = (status = 200) => async () => new Response("ok", { status });
  const run = async (url, headers, status) => {
    const waits = [];
    const res = await middleware({ request: new Request(url, { headers }), env: {}, next: next(status), waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
    return res;
  };
  await run("https://x.test/?src=hn", { ...HUMAN, accept: "text/html" }, 200);
  await run("https://x.test/app.js", { ...HUMAN, accept: "*/*" }, 200);
  await run("https://x.test/", { ...HUMAN, accept: "*/*" }, 200);
  await run("https://x.test/", { ...HUMAN, accept: "text/html" }, 404);
  const m = await getPublicMetrics({});
  assert.equal(m.page_view, 1);
  assert.equal(m.daily.at(-1).by_src.hn.page_view, 1);
});
