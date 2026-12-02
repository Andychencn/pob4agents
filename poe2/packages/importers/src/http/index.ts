// SPDX-License-Identifier: GPL-3.0-only

export { isLoopbackUrl, shouldBypassProxy } from "@pob4agents/updater";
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
