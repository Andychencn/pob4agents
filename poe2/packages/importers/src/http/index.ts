// SPDX-License-Identifier: GPL-3.0-only

export { isLoopbackUrl, shouldBypassProxy } from "@pob4agents/updater";
export {
  buildGggCxHourUrl,
  computeClosedHourTs,
  type FetchCxPriceBookOptions,
  fetchOfficialCxPriceBook,
  GGG_CX_API_BASE,
  POE_NINJA_EXCHANGE_URL,
  POE2SCOUT_CURRENCY_URL,
  type ResolveCxPriceBookOptions,
  resolveCxPriceBook,
} from "./cx_fetcher.js";
export {
  buildCxPriceBook,
  CX_METADATA_TO_CANONICAL_KEY,
  type CxPriceBook,
  type CxPriceQuote,
  DEFAULT_CHAOS_RATE_EX,
  DEFAULT_CRAFTING_PRICES_EX,
  DEFAULT_DIVINE_RATE_EX,
  HIGH_CONFIDENCE_VOLUME_DIV,
  MIN_TRUSTED_VOLUME_DIV,
  parsePoe2ScoutPayload,
  parsePoeNinjaExchangePayload,
  resolveCxCanonicalKey,
  type SecondaryPriceFeed,
  TIERED_CURRENCY_CHAINS,
} from "./cx_valuation.js";
export {
  type CachedJsonResult,
  createNetHttpClient,
  createNodeHttpTransport,
  type HttpRequestSpec,
  type HttpResponsePayload,
  type HttpTransport,
  isOfflineEnv,
  isTransientHttpStatus,
  NetHttpClient,
  type NetHttpClientOptions,
  writeFileAtomic,
} from "./net_http.js";
export {
  clearGGGRateLimiterCache,
  DEFAULT_POE2_FETCH_WINDOWS,
  DEFAULT_POE2_SEARCH_WINDOWS,
  GGGRateLimiter,
  getGGGRateLimiter,
  type ParsedRateLimitHeaders,
  type ParsedRateLimitRule,
  parseRateLimitHeaders,
  parseRateLimitSpec,
  parseRateLimitStateSpec,
  type RateLimitBucketState,
  type RateLimiterOptions,
  type RateLimitWindow,
} from "./rate_limiter.js";
export {
  type FetchPoeNinjaUniquePricesOptions,
  fetchPoeNinjaUniquePrices,
  inferUniqueOverviewCategoryForSlot,
  lookupUniquePriceEx,
  POE_NINJA_UNIQUE_OVERVIEW_URL,
  type PoeNinjaUniqueCategory,
  parsePoeNinjaUniqueOverviewPayload,
  UNIQUE_PRICE_CACHE_TTL_MS,
} from "./unique_prices.js";
