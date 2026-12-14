import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { metricsKv } from "../src/d1-store.mjs";
import { getPublicMetrics, recordPageViewMetric } from "../src/metrics.mjs";

// Minimal D1 stand-in on node:sqlite.
function fakeD1() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync(new URL("../scripts/kv-store.sql", import.meta.url), "utf8"));
  const stmt = (text, args = []) => ({
    text, args,
    bind: (...a) => stmt(text, a),
    async all() { return { results: sql.prepare(text).all(...args) }; },
    async first() { return sql.prepare(text).get(...args) ?? null; },
    async run() { sql.prepare(text).run(...args); return { success: true }; },
  });
  return {
    prepare: text => stmt(text),
    async batch(list) {
      sql.exec("BEGIN");
      try { for (const s of list) sql.prepare(s.text).run(...s.args); sql.exec("COMMIT"); }
      catch (e) { sql.exec("ROLLBACK"); throw e; }
    },
  };
}

function kvMock(seed = {}) {
  const map = new Map(Object.entries(seed));
  const kv = { puts: 0, map };
  kv.get = async k => map.get(k) ?? null;
  kv.put = async (k, v) => { kv.puts++; map.set(k, String(v)); };
  kv.delete = async k => { map.delete(k); };
  return kv;
}

const browser = new Request("https://taxhistory.ratingplay.cc/", { headers: {
  "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36",
  "accept-language": "en", "sec-fetch-mode": "navigate", accept: "text/html" } });

test("metrics carry the KV blob forward and then write only to D1", async () => {
  const legacy = kvMock();
  await recordPageViewMetric({ METRICS_KV: legacy }, browser);
  const before = await getPublicMetrics({ METRICS_KV: legacy });
  const puts = legacy.puts;
  const env = { METRICS_KV: legacy, METRICS_DB: fakeD1() };
  await recordPageViewMetric(env, browser);
  const after = await getPublicMetrics(env);
  assert.equal(legacy.puts, puts);
  assert.equal(metricsKv(env).backend, "d1");
  assert.equal(after.storage, "cloudflare_d1");
  assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
  assert.equal(after.page_view, before.page_view + 1);
});
