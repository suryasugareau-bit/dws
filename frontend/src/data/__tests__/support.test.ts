// `support.ts` touches no storage, so it is pinned directly here rather than only being
// observed through the three repositories that share it.
import { describe, expect, it } from 'vitest'

import {
  newId,
  normalizeOrder,
  normalizeText,
  normalizeWordCount,
  pruneUndefined,
} from '../repositories/support'

/** What `crypto.randomUUID()` must look like: v4, RFC 4122 variant. */
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

describe('newId', () => {
  it('hands out distinct v4 UUIDs', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newId()))

    expect(ids.size).toBe(50)
    for (const id of ids) expect(id).toMatch(UUID_V4)
  })
})

describe('normalizeText', () => {
  it('trims what it keeps and falls back when nothing is left', () => {
    expect(normalizeText('  Tidewater  ', 'Untitled')).toBe('Tidewater')
    expect(normalizeText('', 'Untitled')).toBe('Untitled')
    expect(normalizeText('   ', 'Untitled')).toBe('Untitled')
    expect(normalizeText(undefined, 'Untitled')).toBe('Untitled')
    expect(normalizeText(undefined, '')).toBe('')
  })

  it('keeps inner whitespace — only the edges are noise', () => {
    expect(normalizeText('  The  Salt  Flats ', 'x')).toBe('The  Salt  Flats')
  })
})

describe('pruneUndefined', () => {
  it('drops undefined keys but keeps every other falsy value', () => {
    expect(pruneUndefined({ a: undefined, b: '', c: 0, d: null, e: false })).toEqual({
      b: '',
      c: 0,
      d: null,
      e: false,
    })
  })

  it('returns an empty object when everything is undefined', () => {
    expect(pruneUndefined({ a: undefined })).toEqual({})
  })
})

describe('normalizeOrder', () => {
  it('accepts zero and midpoints so a future insert-between needs no renumbering', () => {
    expect(normalizeOrder(0)).toBe(0)
    expect(normalizeOrder(1.5)).toBe(1.5)
  })

  it('rejects anything a range index cannot hold in a correct position', () => {
    expect(() => normalizeOrder(-1)).toThrow(RangeError)
    expect(() => normalizeOrder(Number.NaN)).toThrow(RangeError)
    expect(() => normalizeOrder(Number.POSITIVE_INFINITY)).toThrow(RangeError)
  })
})

describe('normalizeWordCount', () => {
  it('accepts whole counts, including zero', () => {
    expect(normalizeWordCount(0)).toBe(0)
    expect(normalizeWordCount(1234)).toBe(1234)
  })

  it('rejects fractions and negatives', () => {
    expect(() => normalizeWordCount(1.5)).toThrow(RangeError)
    expect(() => normalizeWordCount(-1)).toThrow(RangeError)
    expect(() => normalizeWordCount(Number.NaN)).toThrow(RangeError)
  })
})
