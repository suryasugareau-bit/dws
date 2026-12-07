import { describe, expect, it } from 'vitest'

import {
  MODEL_LIMITS,
  clampMaxTokens,
  fitsInContext,
  getModelLimits,
} from '../prompt/model-limits'

const CANONICAL = ['deepseek-flash', 'deepseek-v4-pro'] as const

describe('MODEL_LIMITS', () => {
  it('gives both canonical models the published window and output ceiling', () => {
    for (const model of CANONICAL) {
      expect(MODEL_LIMITS[model]).toEqual({
        contextWindow: 1_048_576,
        maxOutputTokens: 393_216,
      })
      expect(getModelLimits(model)).toBe(MODEL_LIMITS[model])
    }
  })

  it('keeps the output ceiling below the context window', () => {
    for (const model of CANONICAL) {
      expect(MODEL_LIMITS[model].maxOutputTokens).toBeLessThan(MODEL_LIMITS[model].contextWindow)
    }
  })
})

describe('clampMaxTokens', () => {
  it('defaults to the full output ceiling', () => {
    for (const model of CANONICAL) {
      expect(clampMaxTokens(model)).toBe(393_216)
    }
  })

  it('passes a legal request through untouched', () => {
    expect(clampMaxTokens('deepseek-flash', 4096)).toBe(4096)
    expect(clampMaxTokens('deepseek-v4-pro', 393_216)).toBe(393_216)
  })

  it('clamps a request above the ceiling', () => {
    expect(clampMaxTokens('deepseek-flash', 1_000_000)).toBe(393_216)
  })

  it('floors fractions and never drops below one token', () => {
    expect(clampMaxTokens('deepseek-flash', 4096.9)).toBe(4096)
    expect(clampMaxTokens('deepseek-flash', 0)).toBe(1)
    expect(clampMaxTokens('deepseek-flash', -500)).toBe(1)
  })

  it('falls back to the ceiling for non-finite values', () => {
    expect(clampMaxTokens('deepseek-flash', Number.NaN)).toBe(393_216)
    expect(clampMaxTokens('deepseek-flash', Number.POSITIVE_INFINITY)).toBe(393_216)
  })
})

describe('fitsInContext', () => {
  it('accepts the exact window and rejects one token more', () => {
    for (const model of CANONICAL) {
      expect(fitsInContext(model, 1_048_576)).toBe(true)
      expect(fitsInContext(model, 1_048_577)).toBe(false)
    }
  })

  it('rejects negative prompt sizes', () => {
    expect(fitsInContext('deepseek-flash', -1)).toBe(false)
  })
})
