import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DeepSeekAbortError,
  DeepSeekAuthError,
  DeepSeekBadRequestError,
  DeepSeekNetworkError,
  DeepSeekRateLimitError,
  DeepSeekServerError,
  DeepSeekUnknownError,
  errorFromResponse,
} from '../errors'
import {
  DEFAULT_BASE_DELAY_MS,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_DELAY_MS,
  exponentialDelayMs,
  retryDelayMs,
  withRetry,
} from '../retry'

const SERVER_ERROR_BODY = {
  error: { message: 'Internal server error', type: 'server_error', param: null, code: null },
}
const RATE_LIMIT_BODY = {
  error: { message: 'Rate limit reached', type: 'rate_limit_error', param: null, code: 'rate_limit_exceeded' },
}

const serverError = () => errorFromResponse(500, SERVER_ERROR_BODY)
const rateLimitError = (retryAfterSeconds?: string) =>
  errorFromResponse(
    429,
    RATE_LIMIT_BODY,
    retryAfterSeconds === undefined ? undefined : { 'retry-after': retryAfterSeconds },
  )

/** Always-failing attempt that rejects with `error`. */
function failing(error: unknown) {
  return vi.fn(async (): Promise<never> => {
    throw error
  })
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('retryDelayMs() / exponentialDelayMs()', () => {
  it('defaults to 500 ms base, 8000 ms cap and 3 attempts', () => {
    expect(DEFAULT_BASE_DELAY_MS).toBe(500)
    expect(DEFAULT_MAX_DELAY_MS).toBe(8000)
    expect(DEFAULT_MAX_ATTEMPTS).toBe(3)
  })

  it('doubles the base delay per attempt and stops at maxDelayMs', () => {
    expect(exponentialDelayMs(1)).toBe(500)
    expect(exponentialDelayMs(2)).toBe(1000)
    expect(exponentialDelayMs(3)).toBe(2000)
    expect(exponentialDelayMs(4)).toBe(4000)
    expect(exponentialDelayMs(5)).toBe(8000)
    expect(exponentialDelayMs(6)).toBe(8000)
    expect(exponentialDelayMs(3, { maxDelayMs: 1500 })).toBe(1500)
  })

  it('applies symmetric jitter around the base delay', () => {
    expect(retryDelayMs(2, { jitter: false })).toBe(1000)
    expect(retryDelayMs(2, { jitter: 0 })).toBe(1000)

    expect(retryDelayMs(1, { jitter: 0.5, randomImpl: () => 0 })).toBe(250)
    expect(retryDelayMs(1, { jitter: 0.5, randomImpl: () => 0.5 })).toBe(500)
    expect(retryDelayMs(1, { jitter: 0.5, randomImpl: () => 1 })).toBe(750)
  })

  it('honours retryAfterMs exactly, ignoring backoff and jitter', () => {
    const error = rateLimitError('2') as DeepSeekRateLimitError

    expect(error.retryAfterMs).toBe(2000)
    expect(retryDelayMs(1, { jitter: 0.5, randomImpl: () => 1 }, error)).toBe(2000)
    // Server-mandated waits are not clamped by maxDelayMs either.
    expect(retryDelayMs(4, { maxDelayMs: 100 }, error)).toBe(2000)
  })
})

describe('withRetry() — retryable failures', () => {
  it('retries a 429 and waits exactly as long as Retry-After said', async () => {
    const attempt = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(rateLimitError('2'))
      .mockResolvedValueOnce('DEEPSEEK_CONNECTED')

    const promise = withRetry(attempt)
    const settled = promise.catch((error: unknown) => error)

    // 1999 ms in: still waiting on the server-mandated 2000 ms.
    await vi.advanceTimersByTimeAsync(1999)
    expect(attempt).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1)
    await expect(settled).resolves.toBe('DEEPSEEK_CONNECTED')
    expect(attempt).toHaveBeenCalledTimes(2)
  })

  it('backs off exponentially and gives up after 3 attempts by default', async () => {
    const onRetry = vi.fn()
    const attempt = failing(serverError())

    const settled = withRetry(attempt, { jitter: false, onRetry }).catch((error: unknown) => error)

    await vi.advanceTimersByTimeAsync(499)
    expect(attempt).toHaveBeenCalledTimes(1)

    // Attempt 2 after 500 ms.
    await vi.advanceTimersByTimeAsync(1)
    expect(attempt).toHaveBeenCalledTimes(2)

    // Attempt 3 after another 1000 ms.
    await vi.advanceTimersByTimeAsync(999)
    expect(attempt).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(attempt).toHaveBeenCalledTimes(3)

    const error = await settled
    expect(error).toBeInstanceOf(DeepSeekServerError)
    expect(onRetry.mock.calls.map(([info]) => info.delayMs)).toEqual([500, 1000])
    expect(onRetry.mock.calls.map(([info]) => info.attempt)).toEqual([1, 2])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('respects maxAttempts and hands back the last error', async () => {
    const attempt = failing(rateLimitError())

    const settled = withRetry(attempt, { maxAttempts: 4, jitter: false }).catch(
      (error: unknown) => error,
    )

    await vi.advanceTimersByTimeAsync(500 + 1000 + 2000)

    const error = await settled
    expect(error).toBeInstanceOf(DeepSeekRateLimitError)
    expect(attempt).toHaveBeenCalledTimes(4)
  })

  it('passes the 1-based attempt number to the attempt function', async () => {
    const seen: number[] = []
    const attempt = vi.fn(async (n: number): Promise<string> => {
      seen.push(n)
      if (n < 3) throw serverError()
      return 'ok'
    })

    const settled = withRetry(attempt, { jitter: false })
    await vi.advanceTimersByTimeAsync(500 + 1000)

    await expect(settled).resolves.toBe('ok')
    expect(seen).toEqual([1, 2, 3])
  })

  it('normalizes non-DeepSeekError throws before deciding', async () => {
    const networkAttempt = failing(new TypeError('Failed to fetch'))

    const network = withRetry(networkAttempt, { maxAttempts: 1 }).catch((error: unknown) => error)
    await expect(network).resolves.toBeInstanceOf(DeepSeekNetworkError)

    // A throw that normalizes to a non-retryable error is not retried.
    const weirdAttempt = failing('kaboom')
    const error = await withRetry(weirdAttempt).catch((thrown: unknown) => thrown)

    expect(error).toBeInstanceOf(DeepSeekUnknownError)
    expect(weirdAttempt).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('withRetry() — non-retryable failures', () => {
  it('does not retry a 401 and rethrows on the first attempt', async () => {
    const attempt = failing(new DeepSeekAuthError('bad key', { status: 401 }))

    const error = await withRetry(attempt).catch((thrown: unknown) => thrown)

    expect(error).toBeInstanceOf(DeepSeekAuthError)
    expect(attempt).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not retry a non-retryable throw even when attempts remain', async () => {
    const onRetry = vi.fn()
    const attempt = failing(errorFromResponse(400, { error: { message: 'bad shape' } }))

    const error = await withRetry(attempt, { onRetry }).catch((thrown: unknown) => thrown)

    expect(error).toBeInstanceOf(DeepSeekBadRequestError)
    expect((error as DeepSeekBadRequestError).retryable).toBe(false)
    expect(onRetry).not.toHaveBeenCalled()
    expect(attempt).toHaveBeenCalledTimes(1)
  })
})

describe('withRetry() — abort short-circuits', () => {
  it('never calls the attempt when the signal is already aborted', async () => {
    const attempt = failing(serverError())

    const error = await withRetry(attempt, { signal: AbortSignal.abort() }).catch(
      (thrown: unknown) => thrown,
    )

    expect(error).toBeInstanceOf(DeepSeekAbortError)
    expect(attempt).not.toHaveBeenCalled()
  })

  it('does not retry an attempt that failed because of an abort', async () => {
    const attempt = failing(new DeepSeekAbortError('aborted mid-flight'))

    const error = await withRetry(attempt).catch((thrown: unknown) => thrown)

    expect(error).toBeInstanceOf(DeepSeekAbortError)
    expect(attempt).toHaveBeenCalledTimes(1)
  })

  it('stops waiting between attempts as soon as the signal fires', async () => {
    const controller = new AbortController()
    const attempt = failing(serverError())

    const settled = withRetry(attempt, { signal: controller.signal }).catch(
      (thrown: unknown) => thrown,
    )

    // First attempt fails, the loop starts its 500–1000 ms wait, then we abort.
    await vi.advanceTimersByTimeAsync(1)
    expect(attempt).toHaveBeenCalledTimes(1)

    controller.abort()

    const error = await settled
    expect(error).toBeInstanceOf(DeepSeekAbortError)
    expect(attempt).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('uses the injected sleep seam when one is supplied', async () => {
    const sleeps: number[] = []
    const attempt = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(serverError())
      .mockResolvedValueOnce('ok')

    const result = await withRetry(attempt, {
      jitter: false,
      sleepImpl: async (ms) => {
        sleeps.push(ms)
      },
    })

    expect(result).toBe('ok')
    expect(sleeps).toEqual([500])
  })
})

