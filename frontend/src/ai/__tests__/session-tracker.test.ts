import { describe, expect, it } from 'vitest'

import { estimateCost } from '../cost'
import { SessionUsageTracker } from '../session-tracker'

/** 800 cache hits, 200 misses, 2000 out — 0.0009184 USD on flash. */
const FLASH_TURN = {
  prompt_tokens: 1000,
  completion_tokens: 2000,
  total_tokens: 3000,
  prompt_cache_hit_tokens: 800,
  prompt_cache_miss_tokens: 200,
}

/** 1000 hits, 3000 misses, 500 out — 0.002576 USD on pro. */
const PRO_TURN = {
  prompt_tokens: 4000,
  completion_tokens: 500,
  total_tokens: 4500,
  prompt_cache_hit_tokens: 1000,
  prompt_cache_miss_tokens: 3000,
}

let tick = 0

/** Deterministic clock: `at` values are 1000, 2000, 3000 … */
function makeTracker(): SessionUsageTracker {
  tick = 0
  return new SessionUsageTracker({ now: () => (tick += 1000) })
}

describe('SessionUsageTracker — aggregation', () => {
  it('sums tokens and cost across turns of the same model', () => {
    const tracker = makeTracker()

    tracker.record('deepseek-flash', FLASH_TURN)
    tracker.record('deepseek-flash', FLASH_TURN)

    const totals = tracker.totals

    expect(totals.turns).toBe(2)
    expect(totals.promptTokens).toBe(2000)
    expect(totals.cacheHitTokens).toBe(1600)
    expect(totals.cacheMissTokens).toBe(400)
    expect(totals.completionTokens).toBe(4000)
    expect(totals.totalTokens).toBe(6000)
    expect(totals.costUsd).toBeCloseTo(0.0018368, 12)
  })

  it('keeps the per-model buckets separate and zeroes the unused tier', () => {
    const tracker = makeTracker()

    tracker.record('deepseek-flash', FLASH_TURN)
    tracker.record('deepseek-flash', FLASH_TURN)
    tracker.record('deepseek-v4-pro', PRO_TURN)

    const totals = tracker.totals

    expect(totals.turns).toBe(3)
    expect(totals.promptTokens).toBe(6000)
    expect(totals.cacheHitTokens).toBe(2600)
    expect(totals.cacheMissTokens).toBe(3400)
    expect(totals.completionTokens).toBe(4500)
    expect(totals.totalTokens).toBe(10_500)
    // 2 × 0.0009184 (flash) + 0.002576 (pro).
    expect(totals.costUsd).toBeCloseTo(0.0044128, 12)

    expect(totals.byModel['deepseek-flash']).toMatchObject({
      model: 'deepseek-flash',
      turns: 2,
      costUsd: 0.0018368,
    })
    expect(totals.byModel['deepseek-v4-pro']).toMatchObject({
      model: 'deepseek-v4-pro',
      turns: 1,
      completionTokens: 500,
      costUsd: 0.002576,
    })

    // Both buckets always exist, so the UI never has to guard a lookup.
    expect(Object.keys(totals.byModel).sort()).toEqual(['deepseek-flash', 'deepseek-v4-pro'])
  })

  it('returns a fresh snapshot that cannot be mutated through the read', () => {
    const tracker = makeTracker()
    tracker.record('deepseek-flash', FLASH_TURN)

    const first = tracker.totals
    first.turns = 99
    first.costUsd = 42

    expect(tracker.totals.turns).toBe(1)
    expect(tracker.totals.costUsd).toBeCloseTo(0.0009184, 12)
    expect(tracker.totals).not.toBe(first)
  })

  it('starts empty and counts nothing before the first call', () => {
    const tracker = makeTracker()

    expect(tracker.turnCount).toBe(0)
    expect(tracker.turns()).toEqual([])
    expect(tracker.totals).toMatchObject({ turns: 0, promptTokens: 0, costUsd: 0 })
    expect(tracker.totals.byModel['deepseek-flash'].turns).toBe(0)
  })
})


describe('SessionUsageTracker — recording', () => {
  it('record() returns the turn breakdown and stamps it with the clock', () => {
    const tracker = makeTracker()

    const cost = tracker.record('deepseek-flash', FLASH_TURN)
    tracker.record('deepseek-v4-pro', PRO_TURN)

    expect(cost).toEqual(estimateCost(FLASH_TURN, 'deepseek-flash'))
    expect(tracker.turnCount).toBe(2)

    const [first, second] = tracker.turns()
    expect(first).toMatchObject({ model: 'deepseek-flash', at: 1000 })
    expect(first.cost).toEqual(estimateCost(FLASH_TURN, 'deepseek-flash'))
    expect(second).toMatchObject({ model: 'deepseek-v4-pro', at: 2000 })
  })

  it('recordResult() reuses a cost the client already computed', () => {
    const tracker = makeTracker()
    const precomputed = { ...estimateCost(FLASH_TURN, 'deepseek-flash'), totalUsd: 1 }

    const cost = tracker.recordResult({
      model: 'deepseek-flash',
      usage: FLASH_TURN,
      cost: precomputed,
    })

    expect(cost).toBe(precomputed)
    expect(tracker.totals.costUsd).toBe(1)
    expect(tracker.totals.completionTokens).toBe(2000)
  })

  it('recordResult() derives the cost when the result carries none', () => {
    const tracker = makeTracker()

    // A `StreamResult` that stopped before the usage chunk: model only.
    const cost = tracker.recordResult({ model: 'deepseek-flash' })

    expect(cost.totalUsd).toBe(0)
    expect(tracker.totals.turns).toBe(1)
    expect(tracker.totals.promptTokens).toBe(0)
  })

  it('counts a call with no usage as a turn without spend', () => {
    const tracker = makeTracker()

    tracker.record('deepseek-v4-pro')
    tracker.record('deepseek-v4-pro', PRO_TURN)

    expect(tracker.totals.turns).toBe(2)
    expect(tracker.totals.byModel['deepseek-v4-pro'].turns).toBe(2)
    // Only the second turn had tokens to price.
    expect(tracker.totals.costUsd).toBeCloseTo(0.002576, 12)
  })

  it('reset() drops every turn but keeps the instance usable', () => {
    const tracker = makeTracker()
    tracker.record('deepseek-flash', FLASH_TURN)
    tracker.record('deepseek-v4-pro', PRO_TURN)

    tracker.reset()

    expect(tracker.turnCount).toBe(0)
    expect(tracker.totals).toMatchObject({ turns: 0, costUsd: 0 })
    expect(tracker.totals.byModel['deepseek-flash'].turns).toBe(0)

    tracker.record('deepseek-flash', FLASH_TURN)
    expect(tracker.totals.turns).toBe(1)
    expect(tracker.totals.costUsd).toBeCloseTo(0.0009184, 12)
  })

  it('keeps nano-dollar precision when summing many tiny turns', () => {
    const tracker = makeTracker()
    const tiny = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }

    for (let i = 0; i < 3; i += 1) tracker.record('deepseek-flash', tiny)

    // 3 × (0.28 + 0.42) / 1M, without float drift.
    expect(tracker.totals.costUsd).toBeCloseTo(0.0000021, 12)
  })
})

describe('SessionUsageTracker — summary', () => {
  it('says so when nothing has been recorded', () => {
    expect(makeTracker().summary()).toBe('No calls recorded yet.')
  })

  it('reports calls, tokens and cost for one model', () => {
    const tracker = makeTracker()
    tracker.record('deepseek-flash', FLASH_TURN)

    expect(tracker.summary()).toBe('1 call · 3,000 tokens · $0.0009184 · deepseek-flash ×1')
  })

  it('lists every model that was used, with its own call count', () => {
    const tracker = makeTracker()
    tracker.record('deepseek-flash', FLASH_TURN)
    tracker.record('deepseek-v4-pro', PRO_TURN)

    const summary = tracker.summary()

    expect(summary).toContain('2 calls')
    expect(summary).toContain('7,500 tokens')
    expect(summary).toContain('deepseek-flash ×1, deepseek-v4-pro ×1')
    expect(summary).not.toContain('deepseek-chat')
  })

  it('agrees with `totals` and resets with the session', () => {
    const tracker = makeTracker()
    tracker.record('deepseek-flash', FLASH_TURN)

    expect(tracker.summary()).toContain(`$${tracker.totals.costUsd.toFixed(7)}`)

    tracker.reset()
    expect(tracker.summary()).toBe('No calls recorded yet.')
  })
})
