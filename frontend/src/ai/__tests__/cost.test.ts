import { describe, expect, it } from 'vitest'

import { DEEPSEEK_PRICING, pricingFor } from '../../config/deepseek-pricing'
import { TOKENS_PER_UNIT, estimateCost, formatUsd, splitPromptTokens } from '../cost'

const flash = DEEPSEEK_PRICING['deepseek-flash']
const pro = DEEPSEEK_PRICING['deepseek-v4-pro']

describe('estimateCost — cache-hit / cache-miss split (deepseek-flash)', () => {
  it('prices 800 cache hits and 200 misses on deepseek-flash', () => {
    const cost = estimateCost(
      {
        prompt_tokens: 1000,
        completion_tokens: 0,
        total_tokens: 1000,
        prompt_cache_hit_tokens: 800,
        prompt_cache_miss_tokens: 200,
      },
      'deepseek-flash',
    )

    expect(cost.model).toBe('deepseek-flash')
    expect(cost.currency).toBe('USD')
    expect(cost.cacheHitTokens).toBe(800)
    expect(cost.cacheMissTokens).toBe(200)
    expect(cost.completionTokens).toBe(0)

    // 800 * 0.028/1M and 200 * 0.28/1M — the hit bucket is a tenth of the miss bucket.
    expect(cost.inputCacheHitUsd).toBeCloseTo(0.0000224, 12)
    expect(cost.inputCacheMissUsd).toBeCloseTo(0.000056, 12)
    expect(cost.outputUsd).toBe(0)
    expect(cost.totalUsd).toBeCloseTo(0.0000784, 12)
    expect(cost.totalUsd).toBeCloseTo(cost.inputCacheHitUsd + cost.inputCacheMissUsd, 12)
  })

  it('adds the completion bucket on top of both prompt buckets', () => {
    const cost = estimateCost(
      {
        prompt_tokens: 1000,
        completion_tokens: 2000,
        total_tokens: 3000,
        prompt_cache_hit_tokens: 800,
        prompt_cache_miss_tokens: 200,
      },
      'deepseek-flash',
    )

    expect(cost.outputUsd).toBeCloseTo(0.00084, 12)
    expect(cost.totalUsd).toBeCloseTo(0.0000784 + 0.00084, 12)
  })

  it('bills a full million of each direction at the table rates', () => {
    const usage = {
      prompt_tokens: TOKENS_PER_UNIT,
      completion_tokens: TOKENS_PER_UNIT,
      total_tokens: 2 * TOKENS_PER_UNIT,
      prompt_cache_hit_tokens: 0,
      prompt_cache_miss_tokens: TOKENS_PER_UNIT,
    }

    const flashCost = estimateCost(usage, 'deepseek-flash')
    expect(flashCost.inputCacheMissUsd).toBe(flash.inputCacheMiss)
    expect(flashCost.outputUsd).toBe(flash.output)
    expect(flashCost.totalUsd).toBe(0.7)

    const proCost = estimateCost(usage, 'deepseek-v4-pro')
    expect(proCost.inputCacheMissUsd).toBe(pro.inputCacheMiss)
    expect(proCost.outputUsd).toBe(pro.output)
    expect(proCost.totalUsd).toBe(2.24)
  })

  it('bills an all-hit prompt at the cached rate only', () => {
    const cost = estimateCost(
      {
        prompt_tokens: TOKENS_PER_UNIT,
        completion_tokens: 0,
        total_tokens: TOKENS_PER_UNIT,
        prompt_cache_hit_tokens: TOKENS_PER_UNIT,
      },
      'deepseek-flash',
    )

    expect(cost.inputCacheMissUsd).toBe(0)
    expect(cost.inputCacheHitUsd).toBe(flash.inputCacheHit)
    expect(cost.totalUsd).toBe(0.028)
  })

  it('derives the miss bucket when only prompt_tokens and hits are reported', () => {
    const usage = {
      prompt_tokens: TOKENS_PER_UNIT,
      completion_tokens: 0,
      total_tokens: TOKENS_PER_UNIT,
      prompt_cache_hit_tokens: 250_000,
    }

    expect(splitPromptTokens(usage)).toEqual({
      cacheHitTokens: 250_000,
      cacheMissTokens: 750_000,
    })

    const cost = estimateCost(usage, 'deepseek-flash')
    expect(cost.inputCacheHitUsd).toBeCloseTo(0.007, 12)
    expect(cost.inputCacheMissUsd).toBeCloseTo(0.21, 12)
  })

  it('never reports a negative miss bucket when hits exceed prompt_tokens', () => {
    expect(
      splitPromptTokens({
        prompt_tokens: 100,
        completion_tokens: 0,
        total_tokens: 100,
        prompt_cache_hit_tokens: 500,
      }),
    ).toEqual({ cacheHitTokens: 500, cacheMissTokens: 0 })
  })

  it('returns a zeroed breakdown for every bucket when usage is missing', () => {
    expect(estimateCost(undefined, 'deepseek-v4-pro')).toEqual({
      model: 'deepseek-v4-pro',
      currency: 'USD',
      cacheHitTokens: 0,
      cacheMissTokens: 0,
      completionTokens: 0,
      inputCacheHitUsd: 0,
      inputCacheMissUsd: 0,
      outputUsd: 0,
      totalUsd: 0,
    })
  })

  it('keeps nano-dollar precision instead of rounding tiny costs to zero', () => {
    const cost = estimateCost(
      { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      'deepseek-flash',
    )

    expect(cost.totalUsd).toBeGreaterThan(0)
    expect(cost.totalUsd).toBeCloseTo(0.0000007, 12)
  })
})

describe('formatUsd', () => {
  it('keeps sub-cent precision instead of rounding to $0.00', () => {
    expect(formatUsd(0.00112)).toBe('$0.00112')
    expect(formatUsd(0.0000004)).toBe('$0.0000004')
    expect(formatUsd(0.0001)).toBe('$0.0001')
  })

  it('reports zero as $0 rather than inventing a figure', () => {
    expect(formatUsd(0)).toBe('$0')
    expect(formatUsd(-1)).toBe('$0')
    expect(formatUsd(Number.NaN)).toBe('$0')
    expect(formatUsd(Number.POSITIVE_INFINITY)).toBe('$0')
  })
})

describe('DEEPSEEK_PRICING', () => {
  it('prices both canonical models with a dated, attributable source', () => {
    for (const model of ['deepseek-flash', 'deepseek-v4-pro'] as const) {
      const pricing = pricingFor(model)

      expect(pricing.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(pricing.source).toMatch(/^https:\/\//)
      expect(pricing.inputCacheHit).toBeGreaterThan(0)
      expect(pricing.inputCacheMiss).toBeGreaterThan(0)
      expect(pricing.output).toBeGreaterThan(0)
      // A cache hit is only worth tracking because it is the cheaper bucket.
      expect(pricing.inputCacheHit).toBeLessThan(pricing.inputCacheMiss)
    }
  })

  it('charges the pro tier more than flash on every bucket', () => {
    expect(pro.inputCacheHit).toBeGreaterThan(flash.inputCacheHit)
    expect(pro.inputCacheMiss).toBeGreaterThan(flash.inputCacheMiss)
    expect(pro.output).toBeGreaterThan(flash.output)
  })
})
