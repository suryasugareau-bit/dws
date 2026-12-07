/**
 * DeepSeek client — non-streaming Chat Completions for DWS (Phase 1, Step 1.7).
 *
 * Scope: `complete()`, `completeJson<T>()` and `stream()` (SSE). JSON-mode streaming
 * is intentionally unsupported.
 *
 * Guarantees:
 *  - one endpoint: `POST ${baseUrl}/chat/completions`, bearer auth, JSON body;
 *  - camelCase options are mapped to the wire names (`stream_options`, `max_tokens`, `top_p`);
 *  - every non-streaming request is bounded by `timeoutMs` (default 120 s) and by the caller's `AbortSignal`;
 *  - every non-streaming request is retried on transient failures via `withRetry()` (Step 1.9);
 *  - every response is validated by `DeepSeekResponseSchema` / `DeepSeekStreamChunkSchema` before use;
 *  - `reasoning_content` and `content` are extracted into two separate fields, never merged;
 *  - a `CostBreakdown` (see `cost.ts`) is attached to every result that carried `usage`;
 *  - every `throw` is a `DeepSeekError` subclass (see `errors.ts`).
 */
import { z } from 'zod'

import { estimateCost, type CostBreakdown } from './cost'
import {
  DeepSeekAbortError,
  DeepSeekAuthError,
  DeepSeekConfigError,
  DeepSeekNetworkError,
  DeepSeekTimeoutError,
  DeepSeekValidationError,
  errorFromResponse,
  normalizeError,
} from './errors'
import { withRetry, type RetryOptions } from './retry'
import {
  CanonicalModelIdSchema,
  DeepSeekRoleSchema,
  DeepSeekStreamChunkSchema,
  DeepSeekUsageSchema,
  FinishReasonSchema,
  toStreamOptionsPayload,
  type CanonicalModelId,
  type DeepSeekChatRequest,
  type DeepSeekMessage,
  type ResponseFormat,
  type StreamCallbacks,
  type StreamOptions,
  type StreamResult,
  type ThinkingConfig,
} from './types'

// Re-exported so callers can `import { DeepSeekClient, DeepSeekAuthError } from '@/ai/deepseek-client'`.
export * from './errors'
export * from './retry'


export const DEFAULT_BASE_URL = 'https://api.deepseek.com/v1'
export const DEFAULT_MODEL: CanonicalModelId = 'deepseek-flash'
export const DEFAULT_TIMEOUT_MS = 120_000

export interface DeepSeekClientConfig {
  /** DeepSeek key from the repository-root `.env`; never hard-code it in `src/`. */
  apiKey: string
  /** Defaults to `https://api.deepseek.com/v1`. A trailing slash is stripped. */
  baseUrl?: string
  /** Defaults to `deepseek-flash`. */
  defaultModel?: CanonicalModelId
  /** Hard per-request ceiling. Defaults to 120 000 ms. */
  timeoutMs?: number
  /** Test/DI seam; defaults to the global `fetch`. */
  fetchImpl?: typeof fetch
}

/* -------------------------------------------------------------------------- *
 * Response contract (non-streaming: `object: 'chat.completion'`)
 * -------------------------------------------------------------------------- */

export const DeepSeekResponseSchema = z.object({
  id: z.string(),
  object: z.literal('chat.completion'),
  created: z.number().int(),
  model: CanonicalModelIdSchema,
  system_fingerprint: z.string().nullish(),
  choices: z
    .array(
      z.object({
        index: z.number().int().nonnegative(),
        message: z.object({
          role: DeepSeekRoleSchema,
          content: z.string().nullish(),
          reasoning_content: z.string().nullish(),
        }),
        finish_reason: FinishReasonSchema.nullish(),
        logprobs: z.unknown().nullish(),
      }),
    )
    .min(1),
  usage: DeepSeekUsageSchema.optional(),
})

/**
 * The validated wire body **plus** its cost record.
 *
 * `DeepSeekResponseSchema` still describes the wire shape exactly; `cost` is added
 * by the client because pricing is DWS's concern, not the API's. It is estimated
 * from `usage` as soon as the body validates, and is zeroed (never `undefined`)
 * when the API omits `usage`, so a caller can read `cost.totalUsd` unguarded.
 */
export type DeepSeekResponse = z.infer<typeof DeepSeekResponseSchema> & {
  cost: CostBreakdown
}

/* -------------------------------------------------------------------------- *
 * Call options + result
 * -------------------------------------------------------------------------- */

/**
 * Everything both `complete()` and `stream()` accept.
 *
 * `retry` only applies to `complete()` / `completeJson()`: a stream that has already
 * delivered tokens is never replayed from the start.
 */
export interface DeepSeekRequestOptions extends SamplingOptions {
  messages: DeepSeekMessage[]
  /** Defaults to the client's `defaultModel`, which defaults to `deepseek-flash`. */
  model?: CanonicalModelId
  /** Caller cancellation, combined with the internal timeout controller. */
  signal?: AbortSignal
  /**
   * Retry policy for `complete()` / `completeJson()`. Defaults to the `withRetry()`
   * standard policy (3 attempts, exponential backoff); `false` disables it; an object
   * overrides parts of it. Ignored by `stream()`.
   */
  retry?: boolean | RetryOptions
}

export interface CompleteOptions extends DeepSeekRequestOptions {
  /** Mapped to `stream_options` (`includeUsage` → `include_usage`). */
  streamOptions?: StreamOptions
  /** Mapped to `response_format`; `completeJson()` forces `json_object`. */
  responseFormat?: ResponseFormat
  /** Non-streaming only: `true` is a programming error and throws `DeepSeekConfigError`. */
  stream?: boolean
}

/** Same shape as a finished stream, with `cost` guaranteed: `complete()` always prices. */
export interface DeepSeekCompletion extends StreamResult {
  cost: CostBreakdown
}

/** Options for {@link DeepSeekClient.stream} — no `stream` flag, no JSON mode. */
export interface StreamRequestOptions extends DeepSeekRequestOptions {
  callbacks?: StreamCallbacks
}

/* -------------------------------------------------------------------------- *
 * SSE transport
 * -------------------------------------------------------------------------- */

export interface ConsumeSseStreamOptions {
  /** Called with each complete `data:` payload; `[DONE]` is never delivered. */
  onData: (data: string) => void
  /** Stops the drain; the reader is cancelled on the way out. */
  signal?: AbortSignal
}

export interface ConsumeSseStreamResult {
  /** `true` when `data: [DONE]` terminated the stream. */
  done: boolean
  /** `true` when `signal` stopped the drain early. */
  aborted: boolean
  /** Reader failure (dropped connection, abort mid-read), when there was one. */
  error?: unknown
}

/**
 * Drains a `text/event-stream` body into `data:` payloads.
 *
 * - `TextDecoder` runs with `{ stream: true }` and is flushed at EOF, so a
 *   multi-byte UTF-8 character split across two chunks is reassembled intact;
 * - partial lines stay buffered until their `\n` arrives, so half a line never leaks;
 * - blank line terminates an event (SSE framing); `data: [DONE]` ends the stream;
 * - `:` comments and other fields (`event:`, `id:`, `retry:`) are ignored;
 * - the reader is cancelled when the drain stops early and always released;
 * - never throws: transport failures come back as `{ error }`.
 */
export async function consumeSseStream(
  body: ReadableStream<Uint8Array>,
  options: ConsumeSseStreamOptions,
): Promise<ConsumeSseStreamResult> {
  const reader = body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let dataLines: string[] = []
  let done = false
  let aborted = false
  let error: unknown

  /** Blank line: the event is complete. Returns `true` for `[DONE]`. */
  const flushEvent = (): boolean => {
    if (dataLines.length === 0) return false
    const payload = dataLines.join('\n')
    dataLines = []
    if (payload.trim() === '[DONE]') return true
    options.onData(payload)
    return false
  }

  const handleLine = (line: string): boolean => {
    if (line === '') return flushEvent()
    if (!line.startsWith('data:')) return false // comments, event:, id:, retry:
    const value = line.slice(5)
    dataLines.push(value.startsWith(' ') ? value.slice(1) : value)
    return false
  }

  /** Consumes every complete line currently buffered. Returns `true` for `[DONE]`. */
  const drainLines = (): boolean => {
    let newline = buffer.indexOf('\n')
    while (newline !== -1) {
      const rawLine = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
      if (handleLine(line)) return true
      newline = buffer.indexOf('\n')
    }
    return false
  }

  try {
    while (true) {
      if (options.signal?.aborted) {
        aborted = true
        break
      }

      const read = await reader.read()

      if (read.done) {
        // Flush the decoder's pending bytes, then any unterminated final event.
        buffer += decoder.decode()
        done = drainLines() || flushEvent()
        break
      }

      buffer += decoder.decode(read.value, { stream: true })
      if (drainLines()) {
        done = true
        break
      }
    }
  } catch (caught) {
    error = caught
  } finally {
    if (done || aborted || error !== undefined) {
      await reader.cancel().catch(() => undefined)
    }
    reader.releaseLock()
  }

  return { done, aborted, error }
}

/* -------------------------------------------------------------------------- *
 * Client
 * -------------------------------------------------------------------------- */

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '')
}

/** Sampling knobs shared by the streaming and non-streaming bodies. */
export interface SamplingOptions {
  /** Mapped to `max_tokens`. */
  maxTokens?: number
  /** Mapped to `top_p`. */
  topP?: number
  temperature?: number
  stop?: string[]
  /** deepseek-v4-pro's extended reasoning switch. */
  thinking?: ThinkingConfig
}


/** Copies the camelCase sampling options onto the wire body, skipping absent ones. */
function applySamplingParams(body: DeepSeekChatRequest, opts: SamplingOptions): void {
  if (opts.maxTokens !== undefined) body.max_tokens = opts.maxTokens
  if (opts.topP !== undefined) body.top_p = opts.topP
  if (opts.temperature !== undefined) body.temperature = opts.temperature
  if (opts.stop !== undefined) body.stop = opts.stop
  if (opts.thinking !== undefined) body.thinking = opts.thinking
}

export class DeepSeekClient {
  private readonly apiKey: string
  private readonly baseUrl: string
  private readonly defaultModel: CanonicalModelId
  private readonly timeoutMs: number
  private readonly fetchImpl: typeof fetch

  constructor(config: DeepSeekClientConfig) {
    this.apiKey = (config.apiKey ?? '').trim()
    this.baseUrl = stripTrailingSlash(config.baseUrl?.trim() || DEFAULT_BASE_URL)
    this.defaultModel = config.defaultModel ?? DEFAULT_MODEL
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
    // Wrapped (not captured) so MSW/interceptors that patch `globalThis.fetch` still apply.
    this.fetchImpl = config.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
  }

  /**
   * One non-streaming completion, retried on transient failures.
   *
   * The whole request/response cycle is the retried unit, so a retry re-reads the body
   * and re-validates it. Pass `retry: false` for a single attempt.
   *
   * @throws DeepSeekAuthError blank key, or HTTP 401/403
   * @throws DeepSeekBalanceError HTTP 402
   * @throws DeepSeekBadRequestError HTTP 400/422
   * @throws DeepSeekRateLimitError HTTP 429, still rate limited after the last attempt
   * @throws DeepSeekServerError HTTP 500
   * @throws DeepSeekOverloadedError HTTP 503
   * @throws DeepSeekConfigError `stream: true`
   * @throws DeepSeekTimeoutError exceeded `timeoutMs` on every attempt
   * @throws DeepSeekAbortError caller's signal fired
   * @throws DeepSeekValidationError body was not JSON / did not match the schema
   */
  async complete(opts: CompleteOptions): Promise<DeepSeekCompletion> {
    this.assertApiKey()
    this.assertNotStreaming('complete', opts)

    const body = this.buildRequestBody(opts)
    const payload = await this.requestWithRetry(() => this.postChatCompletion(body, opts.signal), opts)

    const parsed = DeepSeekResponseSchema.safeParse(payload)
    if (!parsed.success) {
      throw new DeepSeekValidationError('DeepSeek response did not match the expected schema.', {
        cause: parsed.error,
      })
    }

    // Pricing happens once, right after validation: `cost` is derived from the
    // model the API answered with and the `usage` it reported.
    const response: DeepSeekResponse = {
      ...parsed.data,
      cost: estimateCost(parsed.data.usage, parsed.data.model),
    }
    const choice = response.choices[0]

    return {
      id: response.id,
      model: response.model,
      // Two independent channels: the reasoning trace is never folded into `content`.
      reasoning: choice.message.reasoning_content ?? '',
      content: choice.message.content ?? '',
      finishReason: choice.finish_reason ?? null,
      usage: response.usage,
      cost: response.cost,
    }
  }

  /**
   * JSON-mode completion: forces `response_format: { type: 'json_object' }`,
   * parses the content and validates it against `schema`.
   *
   * @throws DeepSeekConfigError `stream: true` was passed
   * @throws DeepSeekValidationError empty/whitespace content, invalid JSON, or schema mismatch
   */
  async completeJson<T>(opts: CompleteOptions, schema: z.ZodType<T>): Promise<T> {
    this.assertApiKey()
    this.assertNotStreaming('completeJson', opts)

    const completion = await this.complete({
      ...opts,
      stream: false,
      // Forced, whatever the caller passed.
      responseFormat: { type: 'json_object' },
    })

    if (completion.content.trim() === '') {
      throw new DeepSeekValidationError(
        'Model returned empty JSON content. Ensure the prompt explicitly requests JSON.',
      )
    }

    let json: unknown
    try {
      json = JSON.parse(completion.content)
    } catch (error) {
      throw new DeepSeekValidationError('JSON mode content was not valid JSON.', { cause: error })
    }

    const validated = schema.safeParse(json)
    if (!validated.success) {
      throw new DeepSeekValidationError('JSON mode content did not match the supplied schema.', {
        cause: validated.error,
      })
    }

    return validated.data
  }

  /**
   * Streaming completion over SSE (`text/event-stream`).
   *
   * Sends `stream: true` with `stream_options: { include_usage: true }`, validates
   * every chunk with `DeepSeekStreamChunkSchema`, and dispatches per channel:
   * `onReasoningDelta` for `delta.reasoning_content`, `onContentDelta` for
   * `delta.content` (each only when non-empty), `onUsage` for the usage chunk.
   *
   * Terminal contract: exactly one of `onError` **or** the done callback
   * (`onFinish` / `onDone`, fired together from one dispatch point) runs, never both.
   * A malformed chunk, a dropped connection or a caller abort therefore resolves
   * with the partial `StreamResult` instead of throwing.
   *
   * Streaming has no total timeout (a long reasoning trace is legitimate); bound it
   * with `signal` from the caller.
   *
   * Retries are **not** applied here, even when `retry` is passed: once tokens are on
   * the wire, replaying the request would duplicate them. Setup failures (throw before
   * the first chunk) can be retried by the caller.
   *
   * @throws DeepSeekAuthError blank key, or HTTP 401/403 (setup failed, nothing streamed)
   * @throws DeepSeekApiError any other non-2xx status (402/400/429/5xx subclasses included)
   * @throws DeepSeekNetworkError the connection failed before any chunk arrived
   */
  async stream(opts: StreamRequestOptions): Promise<StreamResult> {
    this.assertApiKey()

    const callbacks = opts.callbacks ?? {}
    const result: StreamResult = {
      id: '',
      model: opts.model ?? this.defaultModel,
      reasoning: '',
      content: '',
      finishReason: null,
    }

    // One controller stops consumption: caller aborts and mid-stream failures both use it.
    const controller = new AbortController()
    let settled = false
    let aborted = false

    /** Terminal success/abort dispatch — the only place the done callbacks run. */
    const callFinish = (): void => {
      if (settled) return
      settled = true
      callbacks.onFinish?.(result)
      callbacks.onDone?.(result)
    }

    /** Terminal failure dispatch — suppresses `callFinish` from then on. */
    const callError = (error: unknown): void => {
      if (settled) return
      settled = true
      callbacks.onError?.(error)
    }

    const stopConsumption = (): void => {
      if (!controller.signal.aborted) controller.abort()
    }

    const onAbort = (): void => {
      aborted = true
      stopConsumption()
    }

    if (opts.signal?.aborted) {
      aborted = true
    } else {
      opts.signal?.addEventListener('abort', onAbort, { once: true })
    }

    /** Validates one `data:` payload and fans it out to the callbacks. */
    const handleData = (data: string): void => {
      if (settled) return

      let json: unknown
      try {
        json = JSON.parse(data)
      } catch (error) {
        callError(new DeepSeekValidationError('DeepSeek stream sent a malformed JSON chunk.', { cause: error }))
        stopConsumption()
        return
      }

      const parsed = DeepSeekStreamChunkSchema.safeParse(json)
      if (!parsed.success) {
        callError(
          new DeepSeekValidationError('DeepSeek stream chunk did not match the expected schema.', {
            cause: parsed.error,
          }),
        )
        stopConsumption()
        return
      }

      const chunk = parsed.data
      if (result.id === '') result.id = chunk.id
      result.model = chunk.model

      if (chunk.usage) {
        result.usage = chunk.usage
        // Price the run the moment the terminator chunk reports usage; a stream that
        // ends earlier has nothing to price and leaves `cost` undefined.
        result.cost = estimateCost(chunk.usage, chunk.model)
        callbacks.onUsage?.(chunk.usage)
      }

      for (const choice of chunk.choices) {
        const reasoning = choice.delta.reasoning_content ?? ''
        if (reasoning !== '') {
          result.reasoning += reasoning
          callbacks.onReasoningDelta?.(reasoning)
        }

        const content = choice.delta.content ?? ''
        if (content !== '') {
          result.content += content
          callbacks.onContentDelta?.(content)
        }

        if (choice.finish_reason) result.finishReason = choice.finish_reason
      }
    }

    try {
      if (aborted) {
        callFinish()
        return result
      }

      let response: Response
      try {
        response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
          },
          body: JSON.stringify(this.buildStreamRequestBody(opts)),
          signal: controller.signal,
        })
      } catch (error) {
        // An abort is a normal stop, not a failure.
        if (aborted) {
          callFinish()
          return result
        }
        throw new DeepSeekNetworkError('Network request to DeepSeek failed.', { cause: error })
      }

      if (!response.ok) {
        // readPayload throws the typed auth/api error for every non-2xx status.
        await this.readPayload(response)
      }

      if (!response.body) {
        throw new DeepSeekValidationError('DeepSeek stream response had no body.')
      }

      const consumption = await consumeSseStream(response.body, {
        signal: controller.signal,
        onData: handleData,
      })

      if (!settled && !aborted && consumption.error !== undefined) {
        callError(
          new DeepSeekNetworkError('DeepSeek stream ended unexpectedly.', {
            cause: consumption.error,
          }),
        )
      }

      callFinish() // no-op when onError already fired
      return result
    } finally {
      opts.signal?.removeEventListener('abort', onAbort)
    }
  }

  /* ---------------------------------------------------------------------- *
   * Internals
   * ---------------------------------------------------------------------- */

  /**
   * Runs one logical request through `withRetry()` unless the caller opted out.
   *
   * Per-request overrides win over the defaults; the caller's `signal` is always
   * forwarded so an abort can short-circuit both the attempt and the wait between
   * attempts.
   */
  private requestWithRetry<T>(attempt: () => Promise<T>, opts: CompleteOptions): Promise<T> {
    if (opts.retry === false) return attempt()

    const overrides: RetryOptions = typeof opts.retry === 'object' ? opts.retry : {}

    return withRetry(() => attempt(), { signal: opts.signal, ...overrides })
  }

  private assertApiKey(): void {
    if (this.apiKey === '') {
      throw new DeepSeekAuthError(
        'DeepSeek API key is missing or blank. Set DEEPSEEK_API_KEY in the repository-root .env.',
      )
    }
  }

  private assertNotStreaming(method: string, opts: CompleteOptions): void {
    if (opts.stream) {
      throw new DeepSeekConfigError(
        `${method}() is non-streaming: pass stream: false. Use the streaming API (Phase 1.4) for stream: true.`,
      )
    }
  }

  /** camelCase options → exact wire body. */
  private buildRequestBody(opts: CompleteOptions): DeepSeekChatRequest {
    const body: DeepSeekChatRequest = {
      model: opts.model ?? this.defaultModel,
      messages: opts.messages,
      stream: false,
    }

    if (opts.streamOptions) body.stream_options = toStreamOptionsPayload(opts.streamOptions)
    applySamplingParams(body, opts)
    if (opts.responseFormat !== undefined) body.response_format = opts.responseFormat

    return body
  }

  /** Streaming body: `stream: true` and `include_usage` are not negotiable. */
  private buildStreamRequestBody(opts: StreamRequestOptions): DeepSeekChatRequest {
    const body: DeepSeekChatRequest = {
      model: opts.model ?? this.defaultModel,
      messages: opts.messages,
      stream: true,
      stream_options: { include_usage: true },
    }

    applySamplingParams(body, opts)

    return body
  }

  private async postChatCompletion(
    body: DeepSeekChatRequest,
    externalSignal?: AbortSignal,
  ): Promise<unknown> {
    if (externalSignal?.aborted) {
      throw new DeepSeekAbortError('DeepSeek request aborted before it was sent.', {
        cause: externalSignal.reason,
      })
    }

    // One controller bridges two cancel sources: the caller's signal and our timeout.
    const controller = new AbortController()
    let timedOut = false

    const onExternalAbort = (): void => controller.abort(externalSignal?.reason)
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true })

    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, this.timeoutMs)

    let response: Response
    try {
      response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
    } catch (error) {
      if (timedOut) {
        throw new DeepSeekTimeoutError(`DeepSeek request timed out after ${this.timeoutMs} ms.`, {
          cause: error,
        })
      }
      if (controller.signal.aborted) {
        throw new DeepSeekAbortError('DeepSeek request was aborted by the caller.', { cause: error })
      }
      // Timeout vs. network is decided by `normalizeError`, so socket/TLS/DNS failures
      // and anything else fetch throws still surface as a typed, retryable error.
      throw normalizeError(error)
    } finally {
      clearTimeout(timer)
      externalSignal?.removeEventListener('abort', onExternalAbort)
    }

    return this.readPayload(response)
  }

  /**
   * Parses the body of a non-2xx response into the matching `DeepSeekError` subclass.
   * The status→class bucket lives in `errors.ts#errorFromResponse`, including
   * `Retry-After` extraction for 429.
   */
  private async readPayload(response: Response): Promise<unknown> {
    const text = await response.text()

    if (!response.ok) {
      throw errorFromResponse(response.status, text, response.headers)
    }

    try {
      return JSON.parse(text) as unknown
    } catch (error) {
      throw new DeepSeekValidationError('DeepSeek returned malformed JSON.', { cause: error })
    }
  }


}

