/**
 * Cost accounting for DeepSeek responses (Phase 1).
 *
 * `src/config/deepseek-pricing.ts` owns the rates; this module only does the
 * arithmetic, so a price change never touches the client or the UI.
 *
 * A DeepSeek prompt is billed in **two** buckets — `prompt_cache_hit_tokens` at a
 * heavily discounted rate and `prompt_cache_miss_tokens` at the full rate — so a
 * breakdown keeps them apart instead of blending an average. All figures are USD.
 */
import { DEEPSEEK_PRICING } from '../config/deepseek-pricing'
import type { CanonicalModelId, DeepSeekUsage } from './types'

/** Rates in the pricing table are per this many tokens. */
export const TOKENS_PER_UNIT = 1_000_000

/**
 * What one call cost, with the prompt split into its two priced buckets.
 *
 * Always fully populated: a missing `usage` block yields zeros rather than
 * `undefined`, so no caller has to guard `cost.totalUsd`.
 */
export interface CostBreakdown {
  model: CanonicalModelId
  currency: 'USD'
  /** Prompt tokens billed at the discounted cache-hit rate. */
  cacheHitTokens: number
  /** Prompt tokens billed at the full rate. */
  cacheMissTokens: number
  completionTokens: number
  inputCacheHitUsd: number
  inputCacheMissUsd: number
  outputUsd: number
  totalUsd: number
}

/**
 * Splits `prompt_tokens` into its two priced buckets.
 *
 * `prompt_cache_miss_tokens` is optional on the wire, so it is derived from
 * `prompt_tokens - prompt_cache_hit_tokens` when the API omits it (never below 0).
 */
export function splitPromptTokens(usage: DeepSeekUsage): {
  cacheHitTokens: number
  cacheMissTokens: number
} {
  const cacheHitTokens = usage.prompt_cache_hit_tokens ?? 0
  const cacheMissTokens =
    usage.prompt_cache_miss_tokens ?? Math.max(usage.prompt_tokens - cacheHitTokens, 0)

  return { cacheHitTokens, cacheMissTokens }
}

/** Keeps float noise (e.g. 0.0008400000000000001) out of the reported figures. */
export function roundUsd(value: number): number {
  return Math.round(value * 1_000_000_000) / 1_000_000_000
}

/**
 * Formats a USD amount for display: sub-cent precision, trailing zeros trimmed.
 *
 * A single short call costs fractions of a cent, so `toFixed(2)` would print
 * `$0.00` and hide that metering works at all. Zero, negative and non-finite
 * values render `$0` rather than a figure the API never charged.
 */
export function formatUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '$0'

  const fixed = value.toFixed(9).replace(/0+$/, '').replace(/\.$/, '')
  return `$${fixed}`
}

/**
 * Prices one call for `model`.
 *
 * @param usage the `usage` block from a completion, a stream terminator chunk or a
 *   session turn; `undefined` (the API may omit it) prices as zero.
 * @param model the canonical model that produced the tokens — rates differ, so pass
 *   the model the API answered with, not necessarily the one requested.
 */
export function estimateCost(
  usage: DeepSeekUsage | undefined,
  model: CanonicalModelId,
): CostBreakdown {
  const pricing = DEEPSEEK_PRICING[model]
  const { cacheHitTokens, cacheMissTokens } = usage
    ? splitPromptTokens(usage)
    : { cacheHitTokens: 0, cacheMissTokens: 0 }
  const completionTokens = usage?.completion_tokens ?? 0

  const inputCacheHitUsd = (cacheHitTokens / TOKENS_PER_UNIT) * pricing.inputCacheHit
  const inputCacheMissUsd = (cacheMissTokens / TOKENS_PER_UNIT) * pricing.inputCacheMiss
  const outputUsd = (completionTokens / TOKENS_PER_UNIT) * pricing.output

  return {
    model,
    currency: 'USD',
    cacheHitTokens,
    cacheMissTokens,
    completionTokens,
    inputCacheHitUsd: roundUsd(inputCacheHitUsd),
    inputCacheMissUsd: roundUsd(inputCacheMissUsd),
    outputUsd: roundUsd(outputUsd),
    totalUsd: roundUsd(inputCacheHitUsd + inputCacheMissUsd + outputUsd),
  }
}
