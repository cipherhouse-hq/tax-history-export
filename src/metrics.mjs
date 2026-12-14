import { metricsKv } from "./d1-store.mjs";
const METRICS_KEY = "tax_history_metrics_v1";

const BOT_UA_PATTERN =
  /bot|crawler|spider|slurp|curl|wget|python-requests|httpx|aiohttp|go-http-client|java\/|okhttp|axios|node-fetch|undici|headless|playwright|puppeteer|selenium|phantomjs|lighthouse|pagespeed|uptimerobot|pingdom|datadog|monitor|scanner|checker|ops-metrics|postman|insomnia|httpie/i;

const DEFAULT_STATE = () => ({
  page_view: 0,
  page_view_bot: 0,
  first_day: null,
  backfilled_days: [],
  sample_view: 0,
  sample_view_bot: 0,
  own_wallet_preview: 0,
  own_wallet_preview_bot: 0,
  preview_human: 0,
  preview_bot: 0,
  pay_step_view: 0,
  pay_step_view_bot: 0,
  pay_success: 0,
  pay_success_tx_hashes: [],
  pay_success_txs: [],
  prefer_arbitrum_usdc: 0,
  prefer_card_fiat: 0,
  diff_runs_human: 0,
  diff_runs_bot: 0,
  awaken_ref_clicks: 0,
  daily: {},
  updated_at: null
});

const MAX_DAILY_DAYS = 365;
const MAX_STORED_TX_HASHES = 500;

function utcDateKey(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  return d.toISOString().slice(0, 10);
}

function ensureDayBucket(state, dateKey) {
  if (!state.daily || typeof state.daily !== "object" || Array.isArray(state.daily)) {
    state.daily = {};
  }
  if (!state.daily[dateKey]) {
    state.daily[dateKey] = {
      page_view: 0,
      page_view_bot: 0,
      by_src: {},
      referrers: {},
      utm_landings: {},
      sample_view: 0,
      sample_view_bot: 0,
      own_wallet_preview: 0,
      own_wallet_preview_bot: 0,
      preview_human: 0,
      preview_bot: 0,
      pay_step_view: 0,
      pay_step_view_bot: 0,
      pay_success: 0,
      prefer_arbitrum_usdc: 0,
      prefer_card_fiat: 0,
      diff_runs_human: 0,
      diff_runs_bot: 0,
      awaken_ref_clicks: 0
    };
  }
  if (!state.first_day || dateKey < state.first_day) {
    state.first_day = dateKey;
  }
  const keys = Object.keys(state.daily).sort();
  if (keys.length > MAX_DAILY_DAYS) {
    for (const oldKey of keys.slice(0, keys.length - MAX_DAILY_DAYS)) {
      delete state.daily[oldKey];
    }
  }
  return state.daily[dateKey];
}

export function classifyTraffic(request) {
  const ua = String(request?.headers?.get?.("user-agent") || "").trim();
  const acceptLang = String(request?.headers?.get?.("accept-language") || "").trim();
  const secFetchMode = String(request?.headers?.get?.("sec-fetch-mode") || "").trim();
  const cf = request?.cf || {};

  if (!ua || ua.length < 12) {
    return { isBot: true, reason: "empty_or_short_ua" };
  }
  if (BOT_UA_PATTERN.test(ua)) {
    return { isBot: true, reason: "bot_ua" };
  }
  if (cf.botManagement && typeof cf.botManagement.score === "number" && cf.botManagement.score < 30) {
    return { isBot: true, reason: "cf_bot_score" };
  }
  if (cf.botManagement?.verifiedBot) {
    return { isBot: true, reason: "cf_verified_bot" };
  }
  if (typeof cf.clientTrustScore === "number" && cf.clientTrustScore < 30) {
    return { isBot: true, reason: "cf_trust_score" };
  }
  if (!acceptLang && !secFetchMode) {
    return { isBot: true, reason: "missing_browser_headers" };
  }
  return { isBot: false, reason: "human" };
}


const MAX_SRC_KEYS = 50;
const SRC_FIELDS = ["page_view", "sample_view", "own_wallet_preview", "pay_step_view", "pay_success"];

export function sanitizeSrc(value) {
  const v = String(value || "").trim().toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 32);
  return v || null;
}

// UTM values: lowercase, [a-z0-9.-] only, at most 40 chars, otherwise "other".
export function normalizeUtm(value) {
  const v = String(value ?? "").trim().toLowerCase();
  return /^[a-z0-9.-]{1,40}$/.test(v) ? v : "other";
}

/** src, utm_medium, utm_campaign from a URL. src wins; utm_source is used only when src is absent. */
export function attributionFromUrl(urlString) {
  try {
    const q = new URL(urlString).searchParams;
    const src = sanitizeSrc(q.get("src"));
    const utm = q.get("utm_source");
    const out = { src: src || (utm ? normalizeUtm(utm) : "(none)"), attributed: Boolean(src || utm) };
    if (q.get("utm_medium")) out.medium = normalizeUtm(q.get("utm_medium"));
    if (q.get("utm_campaign")) out.campaign = normalizeUtm(q.get("utm_campaign"));
    return out;
  } catch {
    return { src: "(none)", attributed: false };
  }
}

/** ?src= (preferred) or ?utm_source= from a URL string; "(none)" when absent. */
export function srcFromUrl(urlString) {
  return attributionFromUrl(urlString).src;
}

// Landing referer host: lowercase, leading "www." stripped, host only. Empty referer is "(direct)";
// this product's own hosts (its *.pages.dev, ratingplay.cc) are "(internal)". Stored per UTC day.
export const MAX_REFERER_HOSTS_PER_DAY = 200;
const OWN_REFERER_HOST = /(^|\.)cipherhouse-tax-history\.pages\.dev$|(^|\.)ratingplay\.cc$/;

export function refererLandingHost(request) {
  const raw = String(request?.headers?.get?.("referer") || "").trim();
  if (!raw) return "(direct)";
  let host;
  let self = "";
  try {
    host = new URL(raw).hostname.toLowerCase();
  } catch {
    return "other";
  }
  try {
    self = new URL(request.url).hostname.toLowerCase();
  } catch {
    // ignore
  }
  if (!host) return "(direct)";
  if (host === self || OWN_REFERER_HOST.test(host)) return "(internal)";
  host = host.replace(/^www\./, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) && host.length <= 100 ? host : "other";
}

function bumpRefererLanding(day, host, isBot) {
  if (!day.referer_landings || typeof day.referer_landings !== "object") day.referer_landings = {};
  const r = day.referer_landings;
  const kind = isBot ? "bot" : "human";
  let target;
  if (host === "(direct)" || host === "(internal)") {
    const k = host === "(direct)" ? "direct" : "internal";
    target = r[k] = r[k] || { human: 0, bot: 0 };
  } else {
    if (!r.by_host || typeof r.by_host !== "object") r.by_host = {};
    const known = Object.keys(r.by_host).filter((h) => h !== "other").length;
    const k = r.by_host[host] || known < MAX_REFERER_HOSTS_PER_DAY ? host : "other";
    target = r.by_host[k] = r.by_host[k] || { human: 0, bot: 0 };
  }
  target[kind] = Number(target[kind] || 0) + 1;
}

function refererLandingsView(dailyMap, now) {
  const end = new Date(now ? new Date(now) : new Date());
  const pair = (v) => ({ human: Number(v?.human || 0), bot: Number(v?.bot || 0) });
  const add = (t, v) => {
    t.human += v.human;
    t.bot += v.bot;
  };
  const out = { window_days: 30, direct: pair(), internal: pair(), by_host: {}, daily: [] };
  for (let i = 29; i >= 0; i--) {
    const date = new Date(end.getTime() - i * 86400000).toISOString().slice(0, 10);
    const r = (dailyMap && dailyMap[date] && dailyMap[date].referer_landings) || {};
    const row = { date, direct: pair(r.direct), internal: pair(r.internal), by_host: {} };
    for (const h of Object.keys(r.by_host || {}).sort()) {
      row.by_host[h] = pair(r.by_host[h]);
      add((out.by_host[h] = out.by_host[h] || pair()), row.by_host[h]);
    }
    add(out.direct, row.direct);
    add(out.internal, row.internal);
    out.daily.push(row);
  }
  return out;
}

const UTM_MAPS = ["by_source", "by_medium", "by_campaign", "directory_by_source"];

// Attributed landings (src or utm_source) by source, utm_medium and utm_campaign, human/bot split.
function bumpUtmLanding(day, { src, medium, campaign }, isBot) {
  if (!day.utm_landings || typeof day.utm_landings !== "object") day.utm_landings = {};
  const u = day.utm_landings;
  const kind = isBot ? "bot" : "human";
  const bump = (name, key) => {
    if (!u[name] || typeof u[name] !== "object") u[name] = {};
    const k = capKey(u[name], key);
    u[name][k] = u[name][k] || { human: 0, bot: 0 };
    u[name][k][kind] = Number(u[name][k][kind] || 0) + 1;
  };
  bump("by_source", src);
  bump("by_medium", medium || "(none)");
  bump("by_campaign", campaign || "(none)");
  if (medium === "directory") bump("directory_by_source", src);
}

function utmView(list) {
  const maps = Object.fromEntries(UTM_MAPS.map((n) => [n, {}]));
  for (const u of list) {
    for (const n of UTM_MAPS) {
      for (const [k, v] of Object.entries(u?.[n] || {})) {
        const t = (maps[n][k] ||= { human: 0, bot: 0 });
        t.human += Number(v?.human || 0);
        t.bot += Number(v?.bot || 0);
      }
    }
  }
  const dir = Object.values(maps.directory_by_source);
  return {
    by_source: maps.by_source,
    by_medium: maps.by_medium,
    by_campaign: maps.by_campaign,
    directory: {
      human: dir.reduce((n, v) => n + v.human, 0),
      bot: dir.reduce((n, v) => n + v.bot, 0),
      by_source: maps.directory_by_source
    }
  };
}

/** src for an API event: explicit body src, else ?src= on the page URL carried in Referer. */
export function resolveSrc(request, explicit = null) {
  const direct = sanitizeSrc(explicit);
  if (direct) return direct;
  const ref = request?.headers?.get?.("referer");
  return ref ? srcFromUrl(ref) : "(none)";
}

export function referrerHost(request) {
  const ref = request?.headers?.get?.("referer");
  if (!ref) return "(direct)";
  try {
    const host = new URL(ref).hostname.toLowerCase();
    const self = new URL(request.url).hostname.toLowerCase();
    return host === self ? "(direct)" : host.slice(0, 80);
  } catch {
    return "(direct)";
  }
}

function capKey(map, key) {
  if (key in map || Object.keys(map).length < MAX_SRC_KEYS) return key;
  return "(other)";
}

function bumpSrc(day, src, field) {
  if (!day.by_src || typeof day.by_src !== "object") day.by_src = {};
  const k = capKey(day.by_src, src || "(none)");
  if (!day.by_src[k]) {
    day.by_src[k] = Object.fromEntries(SRC_FIELDS.map((f) => [f, 0]));
  }
  day.by_src[k][field] = Number(day.by_src[k][field] || 0) + 1;
}

function nextDay(key) {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function expectedDays(first, last) {
  const out = [];
  for (let k = first; k <= last && out.length <= MAX_DAILY_DAYS + 1; k = nextDay(k)) out.push(k);
  return out;
}

/**
 * Creates explicit zero buckets for every day from first_day to `today`.
 * Days created here (no event ever wrote them) are listed in state.backfilled_days.
 * Returns the list of days newly created.
 */
function materializeDays(state, today) {
  if (!state.daily || typeof state.daily !== "object" || Array.isArray(state.daily)) state.daily = {};
  const stored = Object.keys(state.daily).sort();
  const first = state.first_day && state.first_day < (stored[0] || today) ? state.first_day : stored[0] || today;
  const created = [];
  for (const key of expectedDays(first, today)) {
    if (!state.daily[key]) {
      ensureDayBucket(state, key);
      created.push(key);
    }
  }
  if (created.length) {
    const prior = Array.isArray(state.backfilled_days) ? state.backfilled_days : [];
    state.backfilled_days = [...new Set([...prior, ...created])].sort().slice(-MAX_DAILY_DAYS);
  }
  return created;
}

export async function recordPageViewMetric(env, request, { now } = {}) {
  const { isBot } = classifyTraffic(request);
  const state = await loadState(env);
  const today = utcDateKey(now);
  materializeDays(state, today);
  const day = ensureDayBucket(state, today);
  const attribution = attributionFromUrl(request.url);
  if (attribution.attributed) bumpUtmLanding(day, attribution, isBot);
  bumpRefererLanding(day, refererLandingHost(request), isBot);
  if (isBot) {
    state.page_view_bot = Number(state.page_view_bot || 0) + 1;
    day.page_view_bot = Number(day.page_view_bot || 0) + 1;
  } else {
    state.page_view = Number(state.page_view || 0) + 1;
    day.page_view = Number(day.page_view || 0) + 1;
    bumpSrc(day, attribution.src, "page_view");
    if (!day.referrers || typeof day.referrers !== "object") day.referrers = {};
    const host = capKey(day.referrers, referrerHost(request));
    day.referrers[host] = Number(day.referrers[host] || 0) + 1;
  }
  await saveState(env, state);
  return { isBot, counted: !isBot };
}

let memoryFallback = DEFAULT_STATE();

export function resetMemoryMetrics() {
  memoryFallback = DEFAULT_STATE();
}

async function loadState(env) {
  if (metricsKv(env)) {
    try {
      const raw = await metricsKv(env).get(METRICS_KEY);
      if (raw) {
        return { ...DEFAULT_STATE(), ...JSON.parse(raw) };
      }
    } catch {
      // Fallback gracefully
    }
    return DEFAULT_STATE();
  }
  return memoryFallback;
}

async function saveState(env, state) {
  state.updated_at = new Date().toISOString();
  if (metricsKv(env)) {
    try {
      await metricsKv(env).put(METRICS_KEY, JSON.stringify(state));
      return true;
    } catch {
      return false;
    }
  }
  memoryFallback = state;
  return true;
}

export async function recordSampleViewMetric(env, request, { now, src } = {}) {
  const { isBot } = classifyTraffic(request);
  const state = await loadState(env);
  const day = ensureDayBucket(state, utcDateKey(now));

  if (isBot) {
    state.sample_view_bot = Number(state.sample_view_bot || 0) + 1;
    day.sample_view_bot = Number(day.sample_view_bot || 0) + 1;
  } else {
    state.sample_view = Number(state.sample_view || 0) + 1;
    day.sample_view = Number(day.sample_view || 0) + 1;
    bumpSrc(day, resolveSrc(request, src), "sample_view");
  }

  await saveState(env, state);
  return { isBot, counted: !isBot };
}

export async function recordOwnWalletPreviewMetric(env, request, { now, src } = {}) {
  const { isBot } = classifyTraffic(request);
  const state = await loadState(env);
  const day = ensureDayBucket(state, utcDateKey(now));

  if (isBot) {
    state.own_wallet_preview_bot = Number(state.own_wallet_preview_bot || 0) + 1;
    day.own_wallet_preview_bot = Number(day.own_wallet_preview_bot || 0) + 1;
  } else {
    state.own_wallet_preview = Number(state.own_wallet_preview || 0) + 1;
    day.own_wallet_preview = Number(day.own_wallet_preview || 0) + 1;
    bumpSrc(day, resolveSrc(request, src), "own_wallet_preview");
  }

  await saveState(env, state);
  return { isBot, counted: !isBot };
}

export async function recordPreviewMetric(env, request, { now } = {}) {
  const { isBot } = classifyTraffic(request);
  const state = await loadState(env);
  const day = ensureDayBucket(state, utcDateKey(now));

  if (isBot) {
    state.preview_bot += 1;
    day.preview_bot += 1;
  } else {
    state.preview_human += 1;
    day.preview_human += 1;
  }

  await saveState(env, state);
  return { isBot };
}

export async function recordPayStepViewMetric(env, request, { now, src } = {}) {
  const { isBot } = classifyTraffic(request);
  const state = await loadState(env);
  const day = ensureDayBucket(state, utcDateKey(now));

  if (isBot) {
    state.pay_step_view_bot += 1;
    day.pay_step_view_bot += 1;
  } else {
    state.pay_step_view += 1;
    day.pay_step_view += 1;
    bumpSrc(day, resolveSrc(request, src), "pay_step_view");
  }

  await saveState(env, state);
  return { isBot };
}

export async function recordDiffRunMetric(env, request, { now } = {}) {
  const { isBot } = classifyTraffic(request);
  const state = await loadState(env);
  const day = ensureDayBucket(state, utcDateKey(now));

  if (isBot) {
    state.diff_runs_bot += 1;
    day.diff_runs_bot += 1;
  } else {
    state.diff_runs_human += 1;
    day.diff_runs_human += 1;
  }

  await saveState(env, state);
  return { isBot };
}

export async function recordAwakenRefClickMetric(env, request, { now } = {}) {
  const { isBot } = classifyTraffic(request);
  if (isBot) {
    return { isBot: true, counted: false };
  }
  const state = await loadState(env);
  const day = ensureDayBucket(state, utcDateKey(now));
  state.awaken_ref_clicks = Number(state.awaken_ref_clicks || 0) + 1;
  day.awaken_ref_clicks = Number(day.awaken_ref_clicks || 0) + 1;
  await saveState(env, state);
  return { isBot: false, counted: true };
}

export async function recordPreferArbitrumUsdcMetric(env, request, { now } = {}) {
  const { isBot } = classifyTraffic(request);
  if (isBot) {
    return { isBot: true, counted: false };
  }
  const state = await loadState(env);
  const day = ensureDayBucket(state, utcDateKey(now));
  state.prefer_arbitrum_usdc = Number(state.prefer_arbitrum_usdc || 0) + 1;
  day.prefer_arbitrum_usdc = Number(day.prefer_arbitrum_usdc || 0) + 1;
  await saveState(env, state);
  return { isBot: false, counted: true };
}

export async function recordPreferCardFiatMetric(env, request, { now } = {}) {
  const { isBot } = classifyTraffic(request);
  if (isBot) {
    return { isBot: true, counted: false };
  }
  const state = await loadState(env);
  const day = ensureDayBucket(state, utcDateKey(now));
  state.prefer_card_fiat = Number(state.prefer_card_fiat || 0) + 1;
  day.prefer_card_fiat = Number(day.prefer_card_fiat || 0) + 1;
  await saveState(env, state);
  return { isBot: false, counted: true };
}

function normalizeMetricChain(chain) {
  const raw = String(chain || "").trim().toLowerCase();
  if (raw === "arbitrum" || raw === "arbitrum-one" || raw === "arb" || raw === "eip155:42161") {
    return "arbitrum";
  }
  return "base";
}

/**
 * Checks whether a txHash has already been consumed to unlock an export (prevents double-unlock).
 */
export async function hasConsumedPaymentTx(env, { txHash = null } = {}) {
  const cleanHash = String(txHash || "").trim().toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(cleanHash)) {
    return false;
  }
  const state = await loadState(env);
  if (Array.isArray(state.pay_success_tx_hashes) && state.pay_success_tx_hashes.includes(cleanHash)) {
    return true;
  }
  if (
    Array.isArray(state.pay_success_txs) &&
    state.pay_success_txs.some((entry) => entry && entry.txHash === cleanHash)
  ) {
    return true;
  }
  return false;
}

/**
 * Records a confirmed paid export. Stores ONLY chain and tx hash (never wallet address or CSV data).
 * Deduplicates by txHash so the same tx cannot be counted or unlocked twice.
 */
export async function recordPaySuccessMetric(env, { chain = "base", txHash = null, now, request = null, src = null } = {}) {
  const state = await loadState(env);
  const cleanHash = String(txHash || "").trim().toLowerCase();
  const cleanChain = normalizeMetricChain(chain);
  const hasValidHash = /^0x[0-9a-f]{64}$/.test(cleanHash);

  if (!Array.isArray(state.pay_success_tx_hashes)) {
    state.pay_success_tx_hashes = [];
  }
  if (!Array.isArray(state.pay_success_txs)) {
    state.pay_success_txs = [];
  }

  const alreadyRecorded =
    hasValidHash &&
    (state.pay_success_tx_hashes.includes(cleanHash) ||
      state.pay_success_txs.some((entry) => entry && entry.txHash === cleanHash));

  if (alreadyRecorded) {
    return { counted: false, duplicateTx: true };
  }

  const day = ensureDayBucket(state, utcDateKey(now));
  state.pay_success += 1;
  day.pay_success += 1;
  bumpSrc(day, resolveSrc(request, src), "pay_success");

  if (hasValidHash) {
    state.pay_success_tx_hashes.push(cleanHash);
    if (state.pay_success_tx_hashes.length > MAX_STORED_TX_HASHES) {
      state.pay_success_tx_hashes = state.pay_success_tx_hashes.slice(-MAX_STORED_TX_HASHES);
    }
    state.pay_success_txs.push({ chain: cleanChain, txHash: cleanHash });
    if (state.pay_success_txs.length > MAX_STORED_TX_HASHES) {
      state.pay_success_txs = state.pay_success_txs.slice(-MAX_STORED_TX_HASHES);
    }
  }

  await saveState(env, state);
  return { counted: true, duplicateTx: false };
}

function dayView(date, d, backfilled) {
  const bySrc = {};
  for (const [k, v] of Object.entries(d.by_src || {})) {
    bySrc[k] = Object.fromEntries(SRC_FIELDS.map((f) => [f, Number(v?.[f] || 0)]));
  }
  return {
    date,
    backfilled,
    page_view: Number(d.page_view || 0),
    page_view_bot: Number(d.page_view_bot || 0),
    sample_view: Number(d.sample_view || 0),
    sample_view_bot: Number(d.sample_view_bot || 0),
    own_wallet_preview: Number(d.own_wallet_preview || 0),
    own_wallet_preview_bot: Number(d.own_wallet_preview_bot || 0),
    preview_human: Number(d.preview_human || 0),
    preview_bot: Number(d.preview_bot || 0),
    pay_step_view: Number(d.pay_step_view || 0),
    pay_step_view_bot: Number(d.pay_step_view_bot || 0),
    pay_success: Number(d.pay_success || 0),
    prefer_arbitrum_usdc: Number(d.prefer_arbitrum_usdc || 0),
    prefer_card_fiat: Number(d.prefer_card_fiat || 0),
    diff_runs_human: Number(d.diff_runs_human || 0),
    diff_runs_bot: Number(d.diff_runs_bot || 0),
    awaken_ref_clicks: Number(d.awaken_ref_clicks || 0),
    by_src: bySrc,
    referrers: { ...(d.referrers || {}) },
    utm_landings: utmView([d.utm_landings])
  };
}

/**
 * Public reader. Materializes explicit zero buckets for every day first_day..today, persists them,
 * and FAILS LOUDLY (error + missing_days, ok=false) if any expected day is still absent
 * (e.g. KV write failed) instead of silently skipping it.
 */
export async function getPublicMetrics(env, { now } = {}) {
  const state = await loadState(env);
  const today = utcDateKey(now);
  const created = materializeDays(state, today);
  let persisted = true;
  if (created.length) persisted = await saveState(env, state);

  const dailyMap = state.daily;
  const first = Object.keys(dailyMap).sort()[0] || today;
  const missing = expectedDays(first, today).filter((k) => !dailyMap[k]);
  const backfilledSet = new Set(Array.isArray(state.backfilled_days) ? state.backfilled_days : []);
  const daily = Object.keys(dailyMap)
    .sort()
    .map((date) => dayView(date, dailyMap[date] || {}, backfilledSet.has(date)));

  const body = {
    source: "cipherhouse-tax-history",
    ok: missing.length === 0 && persisted,
    error: null,
    missing_days: missing,
    backfilled_days: [...backfilledSet].sort(),
    first_day: first,
    last_day: today,
    storage: metricsKv(env) ? (metricsKv(env).backend === "d1" ? "cloudflare_d1" : "cloudflare_kv") : "memory_fallback",
    page_view: Number(state.page_view || 0),
    page_view_bot: Number(state.page_view_bot || 0),
    sample_view: Number(state.sample_view || 0),
    sample_view_bot: Number(state.sample_view_bot || 0),
    own_wallet_preview: Number(state.own_wallet_preview || 0),
    own_wallet_preview_bot: Number(state.own_wallet_preview_bot || 0),
    preview_human: Number(state.preview_human || 0),
    preview_bot: Number(state.preview_bot || 0),
    pay_step_view: Number(state.pay_step_view || 0),
    pay_step_view_bot: Number(state.pay_step_view_bot || 0),
    pay_success: Number(state.pay_success || 0),
    pay_success_tx_hashes: Array.isArray(state.pay_success_tx_hashes)
      ? state.pay_success_tx_hashes
      : [],
    pay_success_txs: Array.isArray(state.pay_success_txs)
      ? state.pay_success_txs.map((entry) => ({
          chain: normalizeMetricChain(entry?.chain),
          txHash: String(entry?.txHash || "")
        }))
      : [],
    prefer_arbitrum_usdc: Number(state.prefer_arbitrum_usdc || 0),
    prefer_card_fiat: Number(state.prefer_card_fiat || 0),
    diff_runs_human: Number(state.diff_runs_human || 0),
    diff_runs_bot: Number(state.diff_runs_bot || 0),
    awaken_ref_clicks: Number(state.awaken_ref_clicks || 0),
    // All stored days (up to 365) of landings carrying src or utm_source, human/bot split.
    utm_landings: utmView(Object.values(dailyMap).map((d) => d?.utm_landings)),
    referer_landings_utc: refererLandingsView(dailyMap, now),
    daily,
    updated_at: state.updated_at || new Date().toISOString()
  };
  if (missing.length) {
    body.error = `Missing daily buckets: ${missing.join(", ")}`;
  } else if (!persisted) {
    body.error = "Failed to persist zero-filled daily buckets to KV.";
  }
  return body;
}
