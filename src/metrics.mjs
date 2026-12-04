const METRICS_KEY = "tax_history_metrics_v1";

const BOT_UA_PATTERN =
  /bot|crawler|spider|slurp|curl|wget|python-requests|httpx|aiohttp|go-http-client|java\/|okhttp|axios|node-fetch|undici|headless|playwright|puppeteer|selenium|phantomjs|lighthouse|pagespeed|uptimerobot|pingdom|datadog|monitor|scanner|checker|ops-metrics|postman|insomnia|httpie/i;

const DEFAULT_STATE = () => ({
  preview_human: 0,
  preview_bot: 0,
  pay_step_view: 0,
  pay_step_view_bot: 0,
  pay_success: 0,
  pay_success_tx_hashes: [],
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
      preview_human: 0,
      preview_bot: 0,
      pay_step_view: 0,
      pay_step_view_bot: 0,
      pay_success: 0,
      diff_runs_human: 0,
      diff_runs_bot: 0,
      awaken_ref_clicks: 0
    };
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

let memoryFallback = DEFAULT_STATE();

export function resetMemoryMetrics() {
  memoryFallback = DEFAULT_STATE();
}

async function loadState(env) {
  if (env?.METRICS_KV) {
    try {
      const raw = await env.METRICS_KV.get(METRICS_KEY);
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
  if (env?.METRICS_KV) {
    try {
      await env.METRICS_KV.put(METRICS_KEY, JSON.stringify(state));
      return true;
    } catch {
      return false;
    }
  }
  memoryFallback = state;
  return true;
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

export async function recordPayStepViewMetric(env, request, { now } = {}) {
  const { isBot } = classifyTraffic(request);
  const state = await loadState(env);
  const day = ensureDayBucket(state, utcDateKey(now));

  if (isBot) {
    state.pay_step_view_bot += 1;
    day.pay_step_view_bot += 1;
  } else {
    state.pay_step_view += 1;
    day.pay_step_view += 1;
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

/**
 * Records a confirmed paid export. Stores ONLY the tx hash (never wallet address or CSV data).
 * Deduplicates by txHash so downloading all 4 CSV formats with the same tx counts once.
 */
export async function recordPaySuccessMetric(env, { txHash = null, now } = {}) {
  const state = await loadState(env);
  const cleanHash = String(txHash || "").trim().toLowerCase();
  const hasValidHash = /^0x[0-9a-f]{64}$/.test(cleanHash);

  if (!Array.isArray(state.pay_success_tx_hashes)) {
    state.pay_success_tx_hashes = [];
  }

  if (hasValidHash && state.pay_success_tx_hashes.includes(cleanHash)) {
    return { counted: false, duplicateTx: true };
  }

  const day = ensureDayBucket(state, utcDateKey(now));
  state.pay_success += 1;
  day.pay_success += 1;

  if (hasValidHash) {
    state.pay_success_tx_hashes.push(cleanHash);
    if (state.pay_success_tx_hashes.length > MAX_STORED_TX_HASHES) {
      state.pay_success_tx_hashes = state.pay_success_tx_hashes.slice(-MAX_STORED_TX_HASHES);
    }
  }

  await saveState(env, state);
  return { counted: true, duplicateTx: false };
}

export async function getPublicMetrics(env) {
  const state = await loadState(env);
  const dailyMap =
    state.daily && typeof state.daily === "object" && !Array.isArray(state.daily) ? state.daily : {};
  const daily = Object.keys(dailyMap)
    .sort()
    .map((date) => {
      const d = dailyMap[date] || {};
      return {
        date,
        preview_human: Number(d.preview_human || 0),
        preview_bot: Number(d.preview_bot || 0),
        pay_step_view: Number(d.pay_step_view || 0),
        pay_step_view_bot: Number(d.pay_step_view_bot || 0),
        pay_success: Number(d.pay_success || 0),
        diff_runs_human: Number(d.diff_runs_human || 0),
        diff_runs_bot: Number(d.diff_runs_bot || 0),
        awaken_ref_clicks: Number(d.awaken_ref_clicks || 0)
      };
    });

  return {
    source: "cipherhouse-tax-history",
    storage: env?.METRICS_KV ? "cloudflare_kv" : "memory_fallback",
    preview_human: Number(state.preview_human || 0),
    preview_bot: Number(state.preview_bot || 0),
    pay_step_view: Number(state.pay_step_view || 0),
    pay_step_view_bot: Number(state.pay_step_view_bot || 0),
    pay_success: Number(state.pay_success || 0),
    pay_success_tx_hashes: Array.isArray(state.pay_success_tx_hashes)
      ? state.pay_success_tx_hashes
      : [],
    diff_runs_human: Number(state.diff_runs_human || 0),
    diff_runs_bot: Number(state.diff_runs_bot || 0),
    awaken_ref_clicks: Number(state.awaken_ref_clicks || 0),
    daily,
    updated_at: state.updated_at || new Date().toISOString()
  };
}
