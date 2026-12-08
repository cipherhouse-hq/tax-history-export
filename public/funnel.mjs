export const SAMPLE_ADDRESSES = Object.freeze([
  "0xff4cd3826ecee12acd4329aada4a2d3419fc463c",
  "0x6f19ef62facdfde5a96be1fafe82a8a5ba6fa71b"
]);

export const HEADLINE_TRUNCATED = "Your Hyperliquid fills stop where the API cuts off.";
export const HEADLINE_COMPLETE = "Your Hyperliquid fills are complete in the API.";

const SAMPLE_ADDRESS_SET = new Set(SAMPLE_ADDRESSES);
const VALID_EVM_RE = /^0x[0-9a-fA-F]{40}$/;
const SUPPORTED_YEARS = new Set(["2026", "2025", "2024", "all"]);

export function formatCount(n, singular, plural = `${singular}s`) {
  const num = Number(n || 0);
  const formatted = num.toLocaleString("en-US");
  return `${formatted} ${Math.abs(num) === 1 ? singular : plural}`;
}

export function getHeroHeadline(truncation) {
  if (truncation && truncation.isTruncated === false) {
    return HEADLINE_COMPLETE;
  }
  return HEADLINE_TRUNCATED;
}

export function isSampleAddress(address) {
  return SAMPLE_ADDRESS_SET.has(String(address || "").trim().toLowerCase());
}

export function isValidEvmAddress(address) {
  return VALID_EVM_RE.test(String(address || "").trim());
}

/**
 * Decides what should happen after a preview succeeds for `address`.
 */
export function decidePreviewOutcome(address) {
  const sample = isSampleAddress(address);
  return {
    isSample: sample,
    showSampleBanner: sample,
    trackOwnWalletPreview: !sample
  };
}

/**
 * Parses URL query parameters (?address=...&year=...) on initial page load.
 */
export function getInitialPreviewIntent(searchString, defaultYear = "2026") {
  const params = new URLSearchParams(searchString || "");
  const address = (params.get("address") || "").trim();
  const rawYear = (params.get("year") || "").trim().toLowerCase();
  const year = SUPPORTED_YEARS.has(rawYear) ? rawYear : defaultYear;

  if (!address) {
    return {
      address: "",
      year,
      shouldRunPreview: false,
      isSample: true,
      showSampleBanner: true,
      shouldTrackSampleView: true,
      error: null
    };
  }

  if (!isValidEvmAddress(address)) {
    return {
      address,
      year,
      shouldRunPreview: false,
      isSample: true,
      showSampleBanner: true,
      shouldTrackSampleView: true,
      error: "Enter a valid 42-character Hyperliquid 0x wallet address."
    };
  }

  const sample = isSampleAddress(address);
  return {
    address,
    year,
    shouldRunPreview: true,
    isSample: sample,
    showSampleBanner: sample,
    shouldTrackSampleView: sample,
    error: null
  };
}

/**
 * Applies show/hide state to the sample banner element.
 */
export function applySampleBannerState(bannerEl, show) {
  if (!bannerEl) return false;
  bannerEl.classList.toggle("hidden", !show);
  return Boolean(show);
}

/**
 * Tracks `sample_view` once per browser session using sessionStorage (with in-memory fallback).
 */
export function trackSampleViewOnce({ storage, stateObj, trackFn, key = "cipherhouse_sample_view_v1" }) {
  try {
    if (storage?.getItem?.(key) === "1") {
      return false;
    }
    storage?.setItem?.(key, "1");
  } catch {
    if (stateObj?.sampleViewTracked) {
      return false;
    }
  }
  if (stateObj) {
    stateObj.sampleViewTracked = true;
  }
  trackFn("sample_view");
  return true;
}
