/**
 * Typed error hierarchy for the DeepSeek client (Phase 1, Step 1.9).
 *
 * Every failure the client — or the retry layer in `retry.ts` — can produce is one
 * of these, so callers and UI can branch on the class instead of sniffing messages or
 * HTTP status codes. All of them extend `DeepSeekError`, which extends `Error`.
 *
 * Two orthogonal axes matter to consumers:
 *  - **what happened** — the class (`DeepSeekAuthError`, `DeepSeekRateLimitError`, …);
 *  - **what to do about it** — `retryable` (plus `retryAfterMs` when the server said so).
 *
 * `retryable` defaults to `false` and is set only by failures that can plausibly
 * succeed on a second try: transport timeouts, network errors, and the transient HTTP
 * statuses (429, 500, 503). A blank key, a bad request or a schema mismatch will fail
 * identically forever, so they are never retried.
 */
import { DeepSeekErrorPayloadSchema, type DeepSeekErrorPayload } from './types'

export interface DeepSeekErrorOptions {
  cause?: unknown
  /** Opt in to `withRetry()`; defaults to `false`. */
  retryable?: boolean
  /** Server-mandated wait (from `Retry-After`); honoured exactly by `withRetry()`. */
  retryAfterMs?: number
}

/** Base class — catch this to handle any DeepSeek failure. */
export class DeepSeekError extends Error {
  readonly retryable: boolean
  readonly retryAfterMs?: number

  constructor(message: string, options: DeepSeekErrorOptions = {}) {
    super(message, { cause: options.cause })
    this.name = new.target.name
    this.retryable = options.retryable ?? false
    if (options.retryAfterMs !== undefined) this.retryAfterMs = options.retryAfterMs
  }
}

/* -------------------------------------------------------------------------- *
 * Local / transport failures — no HTTP status involved
 * -------------------------------------------------------------------------- */

/** Caller misuse: `stream: true` passed to a non-streaming helper, bad base URL, … */
export class DeepSeekConfigError extends DeepSeekError {}

/** The response body was not JSON, did not match the schema, or JSON mode said nothing. */
export class DeepSeekValidationError extends DeepSeekError {}

/** The caller's own `AbortSignal` fired. Never retried: abort is a decision, not a failure. */
export class DeepSeekAbortError extends DeepSeekError {}

/** The request exceeded `timeoutMs` (default 120 000 ms) and was aborted. */
export class DeepSeekTimeoutError extends DeepSeekError {
  constructor(message: string, options: DeepSeekErrorOptions = {}) {
    super(message, { ...options, retryable: true })
  }
}

/** Transport-level failure (DNS, socket, TLS) — never an HTTP status code. */
export class DeepSeekNetworkError extends DeepSeekError {
  constructor(message: string, options: DeepSeekErrorOptions = {}) {
    super(message, { ...options, retryable: true })
  }
}

/* -------------------------------------------------------------------------- *
 * HTTP failures — one class per status bucket
 * -------------------------------------------------------------------------- */

export interface DeepSeekApiErrorInfo extends DeepSeekErrorOptions {
  status?: number
  payload?: DeepSeekErrorPayload
}

/**
 * Base class for anything the API answered with a non-2xx status.
 *
 * `status` is optional only because {@link DeepSeekUnknownError} doubles as the target
 * of {@link normalizeError} for failures that never reached the wire.
 */
export class DeepSeekApiError extends DeepSeekError {
  readonly status?: number
  readonly payload?: DeepSeekErrorPayload

  constructor(message: string, info: DeepSeekApiErrorInfo = {}) {
    super(message, {
      cause: info.payload ?? info.cause,
      retryable: info.retryable,
      retryAfterMs: info.retryAfterMs,
    })
    this.status = info.status
    this.payload = info.payload
  }
}

/** 401 / 403 — missing, blank or rejected key. Retrying cannot help. */
export class DeepSeekAuthError extends DeepSeekApiError {}

/** 402 — the account is out of credit. Retrying cannot help. */
export class DeepSeekBalanceError extends DeepSeekApiError {}

/** 400 / 422 — the request itself is wrong (model id, message shape, token limit). */
export class DeepSeekBadRequestError extends DeepSeekApiError {}

/** 429 — rate limited. Always `retryable`, with `retryAfterMs` when the server said so. */
export class DeepSeekRateLimitError extends DeepSeekApiError {
  constructor(message: string, info: DeepSeekApiErrorInfo = {}) {
    super(message, { ...info, retryable: true })
  }
}

/** 500 — the API failed to process an otherwise valid request. Transient by nature. */
export class DeepSeekServerError extends DeepSeekApiError {
  constructor(message: string, info: DeepSeekApiErrorInfo = {}) {
    super(message, { ...info, retryable: true })
  }
}

/** 503 — the API is overloaded. Transient by nature. */
export class DeepSeekOverloadedError extends DeepSeekApiError {
  constructor(message: string, info: DeepSeekApiErrorInfo = {}) {
    super(message, { ...info, retryable: true })
  }
}

/** Any other non-2xx status, or a failure that fits nowhere else. Never retried. */
export class DeepSeekUnknownError extends DeepSeekApiError {}

/* -------------------------------------------------------------------------- *
 * Mapping a response → a typed error
 * -------------------------------------------------------------------------- */

/**
 * Parses a `Retry-After` header value into milliseconds.
 *
 * The header is either delta-seconds (`"2"`, `"1.5"`) or an HTTP-date
 * (`"Wed, 21 Oct 2026 07:28:00 GMT"`). Anything unparsable yields `undefined`
 * so the caller falls back to exponential backoff instead of waiting forever.
 */
export function parseRetryAfterMs(value: string | null | undefined): number | undefined {
  if (value === null || value === undefined) return undefined

  const trimmed = value.trim()
  if (trimmed === '') return undefined

  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed)
    return Number.isFinite(seconds) ? Math.max(0, Math.round(seconds * 1000)) : undefined
  }

  const epochMs = Date.parse(trimmed)
  if (Number.isNaN(epochMs)) return undefined

  return Math.max(0, epochMs - Date.now())
}

/** Case-insensitive header lookup for either a `Headers` instance or a plain record. */
function readHeader(
  headers: Headers | Record<string, string | null | undefined>,
  name: string,
): string | null | undefined {
  if (headers instanceof Headers) return headers.get(name)

  const wanted = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return value ?? undefined
  }

  return undefined
}

/** Accepts either the raw response text or an already-parsed body. Never throws. */
function payloadFromBody(body: unknown): DeepSeekErrorPayload | undefined {
  if (typeof body === 'string') {
    const trimmed = body.trim()
    if (trimmed === '') return undefined

    try {
      return payloadFromBody(JSON.parse(trimmed) as unknown)
    } catch {
      return undefined
    }
  }

  const parsed = DeepSeekErrorPayloadSchema.safeParse(body)
  return parsed.success ? parsed.data : undefined
}

function detailFromBody(body: unknown, status: number): string {
  const payload = payloadFromBody(body)
  if (payload) return payload.error.message
  if (typeof body === 'string' && body.trim() !== '') return body.trim().slice(0, 200)
  return `HTTP ${status}`
}

export type ResponseHeadersInput = Headers | Record<string, string | null | undefined>

/**
 * Maps a non-2xx response to the right error class.
 *
 * | status    | class                     | retryable             |
 * | --------- | ------------------------- | --------------------- |
 * | 401 / 403 | `DeepSeekAuthError`       | no                    |
 * | 402       | `DeepSeekBalanceError`    | no                    |
 * | 400 / 422 | `DeepSeekBadRequestError` | no                    |
 * | 429       | `DeepSeekRateLimitError`  | yes (+ `retryAfterMs`)|
 * | 500       | `DeepSeekServerError`     | yes                   |
 * | 503       | `DeepSeekOverloadedError` | yes                   |
 * | anything  | `DeepSeekUnknownError`    | no                    |
 *
 * `body` may be the raw response text or an already-parsed payload; `headers` is only
 * consulted for `Retry-After`.
 */
export function errorFromResponse(
  status: number,
  body: unknown,
  headers?: ResponseHeadersInput,
): DeepSeekApiError {
  const payload = payloadFromBody(body)
  const message = `DeepSeek API error (HTTP ${status}): ${detailFromBody(body, status)}`
  const info: DeepSeekApiErrorInfo = { status, payload }

  if (status === 401 || status === 403) return new DeepSeekAuthError(message, info)
  if (status === 402) return new DeepSeekBalanceError(message, info)
  if (status === 400 || status === 422) return new DeepSeekBadRequestError(message, info)

  if (status === 429) {
    const retryAfterMs =
      headers === undefined ? undefined : parseRetryAfterMs(readHeader(headers, 'retry-after'))

    return new DeepSeekRateLimitError(
      message,
      retryAfterMs === undefined ? info : { ...info, retryAfterMs },
    )
  }

  if (status === 500) return new DeepSeekServerError(message, info)
  if (status === 503) return new DeepSeekOverloadedError(message, info)

  return new DeepSeekUnknownError(message, info)
}

/* -------------------------------------------------------------------------- *
 * Mapping anything → a typed error
 * -------------------------------------------------------------------------- */

/** `error.code` values that mean "the request took too long". */
const TIMEOUT_CODES = new Set([
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
])

/** `error.code` values that mean "the socket never carried the request". */
const NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_SOCKET',
  'UND_ERR_CLOSED',
])

/** `error.code` values that mean "someone cancelled us". */
const ABORT_CODES = new Set(['ABORT_ERR', 'ERR_CANCELED'])

/**
 * Turns anything thrown into a `DeepSeekError` subclass.
 *
 * Already-typed errors pass through untouched, so a `DeepSeekRateLimitError` keeps its
 * `retryAfterMs`. Everything else is classified by `error.name`, `error.code` and, as a
 * last resort, the message — timeout vs. network vs. abort. The fallback is
 * `DeepSeekUnknownError`, which is not retryable.
 */
export function normalizeError(error: unknown): DeepSeekError {
  if (error instanceof DeepSeekError) return error

  if (error instanceof Error) {
    const rawCode: unknown = (error as { code?: unknown }).code
    const code = typeof rawCode === 'string' ? rawCode : ''

    const timedOut =
      error.name === 'TimeoutError' ||
      TIMEOUT_CODES.has(code) ||
      /\btimed?\s?out\b/i.test(error.message)

    if (timedOut) {
      return new DeepSeekTimeoutError('DeepSeek request timed out.', { cause: error })
    }

    if (error.name === 'AbortError' || ABORT_CODES.has(code)) {
      return new DeepSeekAbortError('DeepSeek request was aborted.', { cause: error })
    }

    const looksLikeTransport =
      NETWORK_CODES.has(code) ||
      error.name === 'TypeError' ||
      /fetch failed|network|socket/i.test(error.message)

    if (looksLikeTransport) {
      return new DeepSeekNetworkError('Network request to DeepSeek failed.', { cause: error })
    }
  }

  const detail = error instanceof Error ? error.message : String(error)
  return new DeepSeekUnknownError(`Unexpected DeepSeek failure: ${detail}`, { cause: error })
}


