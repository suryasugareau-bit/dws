/**
 * Retry policy for the DeepSeek client (Phase 1, Step 1.9).
 *
 * `withRetry()` is a small, dependency-free loop that retries only errors the error
 * hierarchy marked `retryable` (429, 500, 503, timeout, network). Everything else —
 * auth, balance, bad request, validation, abort — is rethrown on the first attempt.
 *
 * Delays are exponential (`baseDelayMs * 2^(attempt-1)`, capped by `maxDelayMs`) with
 * symmetric jitter, except when the server told us how long to wait: `retryAfterMs`
 * from a `Retry-After` header is honoured exactly, unjittered and uncapped, because
 * ignoring it would just earn another 429.
 *
 * `complete()` / `completeJson()` opt in by default; `stream()` never retries once the
 * first byte is on the wire. Callers can pass `retry: false` or a `RetryOptions` object
 * per request.
 */
import { DeepSeekAbortError, normalizeError, type DeepSeekError } from './errors'

/** Total attempts, first one included. */
export const DEFAULT_MAX_ATTEMPTS = 3
export const DEFAULT_BASE_DELAY_MS = 500
export const DEFAULT_MAX_DELAY_MS = 8_000
/** Fraction of the delay that jitter may add or subtract (0.5 → ±50 %). */
export const DEFAULT_JITTER = 0.5

export interface RetryOptions {
  /** Total attempts, first one included. Defaults to 3; `1` disables retrying. */
  maxAttempts?: number
  /** Delay before the second attempt. Defaults to 500 ms, doubling each time. */
  baseDelayMs?: number
  /** Ceiling for the exponential delay (ignored for a server-mandated `retryAfterMs`). */
  maxDelayMs?: number
  /** `true`/omitted → ±50 %, a number → ± that fraction, `false` → deterministic. */
  jitter?: boolean | number
  /** Cancels the loop, including while waiting between attempts. */
  signal?: AbortSignal
  /** Observability hook: fired once per scheduled retry, before the wait. */
  onRetry?: (info: RetryAttemptInfo) => void
  /** Test/DI seam; defaults to a `setTimeout`-based sleep. */
  sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>
  /** Test/DI seam for jitter; defaults to `Math.random`. */
  randomImpl?: () => number
}

export interface RetryAttemptInfo {
  /** 1-based index of the attempt that just failed. */
  attempt: number
  error: DeepSeekError
  /** How long the loop will wait before the next attempt. */
  delayMs: number
}

/** `true` when the error (after `normalizeError`) is worth another attempt. */
export function isRetryable(error: unknown): boolean {
  return normalizeError(error).retryable
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * The un-jittered delay before attempt `attempt + 1`, i.e. after `attempt` failures.
 *
 * `attempt` is 1-based: the wait between attempt 1 and 2 is `baseDelayMs`.
 */
export function exponentialDelayMs(attempt: number, opts: RetryOptions = {}): number {
  const base = opts.baseDelayMs ?? DEFAULT_BASE_DELAY_MS
  const max = opts.maxDelayMs ?? DEFAULT_MAX_DELAY_MS
  const exponent = Math.max(0, attempt - 1)

  return clamp(base * 2 ** exponent, 0, max)
}

function jitterFraction(jitter: RetryOptions['jitter']): number {
  if (jitter === false) return 0
  if (jitter === undefined || jitter === true) return DEFAULT_JITTER
  return clamp(jitter, 0, 1)
}

/**
 * The actual wait before the next attempt: a server-mandated `retryAfterMs` when
 * present, otherwise the exponential backoff plus symmetric jitter.
 */
export function retryDelayMs(
  attempt: number,
  opts: RetryOptions = {},
  error?: DeepSeekError,
): number {
  if (error?.retryAfterMs !== undefined) return Math.max(0, Math.floor(error.retryAfterMs))

  const base = exponentialDelayMs(attempt, opts)
  const fraction = jitterFraction(opts.jitter)
  if (fraction === 0) return base

  const random = opts.randomImpl ?? Math.random
  const offset = base * fraction * (random() * 2 - 1)
  const max = opts.maxDelayMs ?? DEFAULT_MAX_DELAY_MS

  return clamp(Math.round(base + offset), 0, max)
}

/* -------------------------------------------------------------------------- *
 * Waiting
 * -------------------------------------------------------------------------- */

/** `setTimeout` sleep that rejects with `DeepSeekAbortError` the moment the signal fires. */
export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DeepSeekAbortError('DeepSeek retry cancelled before the wait started.'))
      return
    }

    function cleanup(): void {
      signal?.removeEventListener('abort', onAbort)
    }

    function onAbort(): void {
      cleanup()
      clearTimeout(timer)
      reject(
        new DeepSeekAbortError('DeepSeek retry cancelled while waiting to retry.', {
          cause: signal?.reason,
        }),
      )
    }

    const timer = setTimeout(() => {
      cleanup()
      resolve()
    }, ms)

    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/* -------------------------------------------------------------------------- *
 * The loop
 * -------------------------------------------------------------------------- */

/**
 * Runs `fn` until it resolves, throws a non-retryable error, or attempts run out.
 *
 * `fn` receives the 1-based attempt number (handy for logging). Non-`DeepSeekError`
 * throws are normalized first, so the rejection is always a `DeepSeekError` subclass.
 * An already-aborted signal short-circuits before the first call.
 *
 * @throws DeepSeekAbortError the signal fired — before, during, or between attempts
 * @throws DeepSeekError the last error, once it is non-retryable or attempts run out
 */
export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  opts: RetryOptions = {},
): Promise<T> {
  const rawMax = opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
  const maxAttempts = Number.isFinite(rawMax) ? Math.max(1, Math.trunc(rawMax)) : DEFAULT_MAX_ATTEMPTS
  const sleep = opts.sleepImpl ?? defaultSleep

  for (let attempt = 1; ; attempt += 1) {
    if (opts.signal?.aborted) {
      throw new DeepSeekAbortError('DeepSeek request aborted before it was sent.', {
        cause: opts.signal.reason,
      })
    }

    try {
      return await fn(attempt)
    } catch (thrown) {
      const error = normalizeError(thrown)

      // Abort is a decision, not a failure: never retry it, never wrap it twice.
      if (error instanceof DeepSeekAbortError) throw error
      if (!error.retryable || attempt >= maxAttempts) throw error

      const delayMs = retryDelayMs(attempt, opts, error)
      opts.onRetry?.({ attempt, error, delayMs })
      await sleep(delayMs, opts.signal)
    }
  }
}

