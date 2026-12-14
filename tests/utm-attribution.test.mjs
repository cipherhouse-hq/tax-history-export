import test from "node:test";
import assert from "node:assert/strict";
import { onRequest as metricsHandler } from "../functions/api/metrics.js";
import { onRequest as middleware } from "../functions/_middleware.js";
import { attributionFromUrl, normalizeUtm, resetMemoryMetrics } from "../src/metrics.mjs";

const HUMAN = {
  accept: "text/html",
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0",
  "accept-language": "en-US,en;q=0.9"
};
const BOT = { accept: "text/html", "user-agent": "cipherhouse-selftest-bot" };
const HOST = "https://cipherhouse-tax-history.pages.dev";

test("attribution: src only, utm only, both, garbage utm_source", () => {
  assert.deepEqual(attributionFromUrl(HOST + "/?src=hn"), { src: "hn", attributed: true });
  assert.deepEqual(
    attributionFromUrl(HOST + "/?utm_source=Dev.To&utm_medium=directory&utm_campaign=tax-history"),
    { src: "dev.to", attributed: true, medium: "directory", campaign: "tax-history" }
  );
  assert.equal(attributionFromUrl(HOST + "/?src=hn&utm_source=dev.to").src, "hn");
  assert.equal(attributionFromUrl(HOST + "/?utm_source=" + encodeURIComponent("<b>x</b>")).src, "other");
  assert.equal(normalizeUtm("a".repeat(41)), "other");
  assert.equal(normalizeUtm("a_b"), "other");
  assert.deepEqual(attributionFromUrl(HOST + "/"), { src: "(none)", attributed: false });
});

test("page views count per utm_source with medium/campaign; bots stay separate; shape is additive", async () => {
  resetMemoryMetrics();
  const visit = async (qs, headers = HUMAN) => {
    const waits = [];
    await middleware({
      request: new Request(HOST + "/" + qs, { headers }),
      env: {},
      next: async () => new Response("ok"),
      waitUntil: (p) => waits.push(p)
    });
    await Promise.all(waits);
  };
  await visit("?src=hn");
  await visit("?utm_source=theresanaiforthat.com&utm_medium=directory&utm_campaign=tax-history");
  await visit("?src=newsletter&utm_source=dev.to&utm_medium=directory");
  await visit("?utm_source=" + encodeURIComponent("bad source!"));
  await visit("?utm_source=cipherhouse-selftest&utm_medium=test", BOT);
  await visit("");

  const m = await (await metricsHandler({ request: new Request(HOST + "/api/metrics"), env: {} })).json();
  assert.equal(m.page_view, 5);
  assert.equal(m.page_view_bot, 1);
  const d = m.daily.at(-1);
  assert.equal(d.by_src["theresanaiforthat.com"].page_view, 1);
  assert.equal(d.by_src.newsletter.page_view, 1);
  assert.equal(d.by_src["dev.to"], undefined);
  assert.equal(d.by_src.other.page_view, 1);
  assert.equal(d.by_src["cipherhouse-selftest"], undefined); // human series excludes bots

  const u = m.utm_landings;
  assert.deepEqual(u.by_source["theresanaiforthat.com"], { human: 1, bot: 0 });
  assert.deepEqual(u.by_source["cipherhouse-selftest"], { human: 0, bot: 1 });
  assert.equal(u.by_source["(none)"], undefined);
  assert.deepEqual(u.by_medium.directory, { human: 2, bot: 0 });
  assert.deepEqual(u.by_medium.test, { human: 0, bot: 1 });
  assert.deepEqual(u.by_campaign["tax-history"], { human: 1, bot: 0 });
  assert.equal(u.directory.human, 2);
  assert.deepEqual(u.directory.by_source.newsletter, { human: 1, bot: 0 });
  assert.deepEqual(d.utm_landings.by_source["cipherhouse-selftest"], { human: 0, bot: 1 });
});
