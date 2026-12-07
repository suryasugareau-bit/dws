/**
 * DeepSeek price list — the single source of truth for DWS cost accounting.
 *
 * Rates are **USD per 1,000,000 tokens** and are split the way DeepSeek bills a
 * prompt: `inputCacheHit` for prompt tokens served from the context cache (an
 * order of magnitude cheaper) and `inputCacheMiss` for the rest. Completion
 * tokens are priced by `output`; reasoning tokens are billed as completion
 * tokens, so they need no separate rate.
 *
 * `asOf` / `source` are not decoration: a stale table silently mis-reports spend,
 * so a pricing change is a code change against a dated, attributable source.
 * Re-verify against the pricing page before any billing-facing UI ships.
 */
import type { CanonicalModelId } from '../ai/types'

export interface ModelPricing {
  /** USD per 1M prompt tokens served from the context cache. */
  inputCacheHit: number
  /** USD per 1M prompt tokens **not** served from the context cache. */
  inputCacheMiss: number
  /** USD per 1M completion tokens (reasoning tokens included). */
  output: number
  /** ISO date (`YYYY-MM-DD`) the rates above were last verified. */
  asOf: string
  /** Where the rates came from — a URL or a named price sheet. */
  source: string
}

/**
 * Date the table below was last touched by a human.
 *
 * DWS inherited these figures when the pricing module was split out of `cost.ts`;
 * they have **not** been re-checked against a live price sheet yet. Re-verify
 * before any billing-facing UI ships and bump this date with the correction.
 */
export const PRICING_AS_OF = '2026-12-07'

/** Published DeepSeek price sheet the table below was read from. */
export const PRICING_SOURCE = 'https://api-docs.deepseek.com/quick_start/pricing'

/**
 * The only two canonical model IDs, both priced. Keyed by `CanonicalModelId`, so
 * dropping a model from `CANONICAL_MODEL_IDS` breaks this table at compile time
 * instead of leaving an orphan rate behind.
 */
export const DEEPSEEK_PRICING: Record<CanonicalModelId, ModelPricing> = {
  'deepseek-flash': {
    inputCacheHit: 0.028,
    inputCacheMiss: 0.28,
    output: 0.42,
    asOf: PRICING_AS_OF,
    source: PRICING_SOURCE,
  },
  'deepseek-v4-pro': {
    inputCacheHit: 0.056,
    inputCacheMiss: 0.56,
    output: 1.68,
    asOf: PRICING_AS_OF,
    source: PRICING_SOURCE,
  },
}

/** Rates for one canonical model; throws only if an unknown id slips past the type system. */
export function pricingFor(model: CanonicalModelId): ModelPricing {
  return DEEPSEEK_PRICING[model]
}
