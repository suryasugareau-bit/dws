import { describe, expect, it } from 'vitest'

import {
  DeepSeekAbortError,
  DeepSeekApiError,
  DeepSeekAuthError,
  DeepSeekBadRequestError,
  DeepSeekBalanceError,
  DeepSeekConfigError,
  DeepSeekError,
  DeepSeekNetworkError,
  DeepSeekOverloadedError,
  DeepSeekRateLimitError,
  DeepSeekServerError,
  DeepSeekTimeoutError,
  DeepSeekUnknownError,
  DeepSeekValidationError,
  errorFromResponse,
  normalizeError,
  parseRetryAfterMs,
} from '../errors'

const RATE_LIMIT_BODY = {
  error: {
    message: 'Rate limit reached for requests',
    type: 'rate_limit_error',
    param: null,
    code: 'rate_limit_exceeded',
  },
}

describe('errorFromResponse() — status buckets', () => {
  it.each([
    [401, DeepSeekAuthError],
    [403, DeepSeekAuthError],
    [402, DeepSeekBalanceError],
    [400, DeepSeekBadRequestError],
    [422, DeepSeekBadRequestError],
    [429, DeepSeekRateLimitError],
    [500, DeepSeekServerError],
    [503, DeepSeekOverloadedError],
    [418, DeepSeekUnknownError],
    [502, DeepSeekUnknownError],
  ])('maps HTTP %i to %s', (status, expected) => {
    const error = errorFromResponse(status, RATE_LIMIT_BODY)

    expect(error).toBeInstanceOf(expected)
    expect(error).toBeInstanceOf(DeepSeekApiError)
    expect(error).toBeInstanceOf(DeepSeekError)
    expect(error.status).toBe(status)
    expect(error.payload?.error.code).toBe('rate_limit_exceeded')
    // Never the bare body: the API message and the status both survive.
    expect(error.message).toContain('Rate limit reached for requests')
    expect(error.message).toContain(`HTTP ${status}`)
  })

  it('marks only the transient buckets retryable', () => {
    expect(errorFromResponse(429, RATE_LIMIT_BODY).retryable).toBe(true)
    expect(errorFromResponse(500, RATE_LIMIT_BODY).retryable).toBe(true)
    expect(errorFromResponse(503, RATE_LIMIT_BODY).retryable).toBe(true)

    expect(errorFromResponse(401, RATE_LIMIT_BODY).retryable).toBe(false)
    expect(errorFromResponse(402, RATE_LIMIT_BODY).retryable).toBe(false)
    expect(errorFromResponse(400, RATE_LIMIT_BODY).retryable).toBe(false)
    expect(errorFromResponse(422, RATE_LIMIT_BODY).retryable).toBe(false)
    expect(errorFromResponse(418, RATE_LIMIT_BODY).retryable).toBe(false)
  })

  it('accepts the raw response text as well as an already-parsed body', () => {
    const fromText = errorFromResponse(401, JSON.stringify(RATE_LIMIT_BODY))
    const fromObject = errorFromResponse(401, RATE_LIMIT_BODY)

    expect(fromText.message).toBe(fromObject.message)
    expect(fromText.payload?.error.type).toBe('rate_limit_error')
  })

  it('falls back to the raw text, then to the status, when the body is not a payload', () => {
    expect(errorFromResponse(500, 'upstream exploded').message).toBe(
      'DeepSeek API error (HTTP 500): upstream exploded',
    )
    expect(errorFromResponse(404, '').message).toBe('DeepSeek API error (HTTP 404): HTTP 404')
    expect(errorFromResponse(404, '').payload).toBeUndefined()
  })
})

describe('errorFromResponse() — Retry-After extraction', () => {
  const rateLimited = (headers?: Headers | Record<string, string>) =>
    errorFromResponse(429, RATE_LIMIT_BODY, headers)

  it('reads delta-seconds from a Headers instance', () => {
    const error = rateLimited(new Headers({ 'Retry-After': '2' }))

    expect(error).toBeInstanceOf(DeepSeekRateLimitError)
    expect(error.retryAfterMs).toBe(2000)
  })

  it('reads delta-seconds from a plain record, case-insensitively', () => {
    expect(rateLimited({ 'retry-after': '7' }).retryAfterMs).toBe(7000)
    expect(rateLimited({ 'ReTrY-AfTeR': '0.5' }).retryAfterMs).toBe(500)
  })

  it('reads an HTTP-date, relative to now', () => {
    const when = new Date(Date.now() + 60_000).toUTCString()
    const { retryAfterMs } = rateLimited({ 'retry-after': when })

    expect(retryAfterMs).toBeGreaterThan(58_000)
    expect(retryAfterMs).toBeLessThanOrEqual(60_000)
  })

  it('leaves retryAfterMs undefined when the header is absent or unusable', () => {
    expect(rateLimited().retryAfterMs).toBeUndefined()
    expect(rateLimited({ 'retry-after': 'soon' }).retryAfterMs).toBeUndefined()
    expect(rateLimited({ 'retry-after': '' }).retryAfterMs).toBeUndefined()
  })

  it('ignores Retry-After on a non-429 response', () => {
    expect(errorFromResponse(500, RATE_LIMIT_BODY, { 'retry-after': '2' }).retryAfterMs).toBeUndefined()
  })
})

describe('parseRetryAfterMs()', () => {
  it('parses seconds and dates, and rejects garbage', () => {
    expect(parseRetryAfterMs('3')).toBe(3000)
    expect(parseRetryAfterMs(' 1.25 ')).toBe(1250)
    expect(parseRetryAfterMs(null)).toBeUndefined()
    expect(parseRetryAfterMs(undefined)).toBeUndefined()
    expect(parseRetryAfterMs('')).toBeUndefined()
    expect(parseRetryAfterMs('later')).toBeUndefined()
  })

  it('never returns a negative wait for a date in the past', () => {
    expect(parseRetryAfterMs(new Date(Date.now() - 60_000).toUTCString())).toBe(0)
  })
})

describe('retryable flags on the local classes', () => {
  it('retries only the failures that can plausibly succeed on a second try', () => {
    expect(new DeepSeekTimeoutError('t').retryable).toBe(true)
    expect(new DeepSeekNetworkError('n').retryable).toBe(true)

    expect(new DeepSeekAuthError('a').retryable).toBe(false)
    expect(new DeepSeekBalanceError('b').retryable).toBe(false)
    expect(new DeepSeekBadRequestError('r').retryable).toBe(false)
    expect(new DeepSeekConfigError('c').retryable).toBe(false)
    expect(new DeepSeekValidationError('v').retryable).toBe(false)
    expect(new DeepSeekAbortError('x').retryable).toBe(false)
    expect(new DeepSeekUnknownError('u').retryable).toBe(false)
  })

  it('keeps the subclass name, the cause and an explicit retryAfterMs', () => {
    const cause = new Error('boom')
    const error = new DeepSeekRateLimitError('429', { status: 429, cause, retryAfterMs: 1500 })

    expect(error.name).toBe('DeepSeekRateLimitError')
    expect(error.retryable).toBe(true)
    expect(error.retryAfterMs).toBe(1500)
    expect(error.cause).toBe(cause)
  })
})

describe('normalizeError()', () => {
  it('returns an already-typed error untouched', () => {
    const original = errorFromResponse(429, RATE_LIMIT_BODY, { 'retry-after': '4' })

    expect(normalizeError(original)).toBe(original)
    expect(normalizeError(original).retryAfterMs).toBe(4000)
  })

  it('classifies timeouts by name, code and message', () => {
    const byName = new Error('anything')
    byName.name = 'TimeoutError'

    const byCode = Object.assign(new Error('socket gave up'), { code: 'UND_ERR_HEADERS_TIMEOUT' })
    const byMessage = new Error('Request timed out after 120000 ms')

    for (const raw of [byName, byCode, byMessage]) {
      const error = normalizeError(raw)
      expect(error).toBeInstanceOf(DeepSeekTimeoutError)
      expect(error.retryable).toBe(true)
      expect(error.cause).toBe(raw)
    }
  })

  it('classifies aborts before network failures', () => {
    const domAbort = new Error('aborted')
    domAbort.name = 'AbortError'

    expect(normalizeError(domAbort)).toBeInstanceOf(DeepSeekAbortError)
    expect(normalizeError(domAbort).retryable).toBe(false)
  })

  it('classifies transport failures as network', () => {
    const fetchFailed = new TypeError('Failed to fetch')
    const reset = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })

    for (const raw of [fetchFailed, reset]) {
      const error = normalizeError(raw)
      expect(error).toBeInstanceOf(DeepSeekNetworkError)
      expect(error.retryable).toBe(true)
    }
  })

  it('falls back to a non-retryable DeepSeekUnknownError', () => {
    const error = normalizeError(new Error('something odd happened'))

    expect(error).toBeInstanceOf(DeepSeekUnknownError)
    expect(error.retryable).toBe(false)
    expect(error.message).toContain('something odd happened')
  })

  it('normalizes non-Error throws too', () => {
    const error = normalizeError('boom')

    expect(error).toBeInstanceOf(DeepSeekError)
    expect(error.message).toContain('boom')
  })
})

