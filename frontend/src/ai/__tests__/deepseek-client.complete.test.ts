import { delay, http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
  DeepSeekAbortError,
  DeepSeekAuthError,
  DeepSeekBadRequestError,
  DeepSeekClient,
  DeepSeekConfigError,
  DeepSeekRateLimitError,
  DeepSeekTimeoutError,
  DeepSeekValidationError,
} from '../deepseek-client'

const ENDPOINT = 'https://api.deepseek.com/v1/chat/completions'

const REQUEST_MESSAGES = [
  { role: 'user' as const, content: 'Respond with exactly: DEEPSEEK_CONNECTED' },
]

const USAGE = {
  prompt_tokens: 1000,
  completion_tokens: 2000,
  total_tokens: 3000,
  prompt_cache_hit_tokens: 0,
  prompt_cache_miss_tokens: 1000,
}

const server = setupServer()

/** Whatever the last mocked request carried, for wire-shape assertions. */
let lastRequest: { body: Record<string, unknown>; headers: Headers } | null = null

beforeAll(() => {
  // MSW v3 renamed the v2 `onUnhandledRequest` option to `onUnhandledFrame`.
  server.listen({ onUnhandledFrame: 'error' })
})

afterEach(() => {
  server.resetHandlers()
  lastRequest = null
})

afterAll(() => {
  server.close()
})

interface CompletionPayloadOptions {
  model?: 'deepseek-flash' | 'deepseek-v4-pro'
  content?: string | null
  reasoningContent?: string | null
  usage?: typeof USAGE | null
}

function completionPayload(options: CompletionPayloadOptions = {}) {
  const {
    model = 'deepseek-flash',
    content = 'DEEPSEEK_CONNECTED',
    reasoningContent = null,
    usage = USAGE,
  } = options

  return {
    id: 'chatcmpl-dws-1',
    object: 'chat.completion',
    created: 1_767_211_200,
    model,
    system_fingerprint: 'fp_dws_phase1',
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content,
          ...(reasoningContent === null ? {} : { reasoning_content: reasoningContent }),
        },
        finish_reason: 'stop',
        logprobs: null,
      },
    ],
    ...(usage === null ? {} : { usage }),
  }
}

/** Captures the outgoing request and replies with `payload`. */
function respondWith(payload: unknown) {
  server.use(
    http.post(ENDPOINT, async ({ request }) => {
      lastRequest = { body: (await request.json()) as Record<string, unknown>, headers: request.headers }
      return HttpResponse.json(payload as Record<string, unknown>)
    }),
  )
}

/** Awaits a rejection and hands the error back for `instanceof` / message checks. */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('Expected the promise to reject, but it resolved.')
    },
    (error: unknown) => error,
  )
}

function makeClient(overrides: Partial<ConstructorParameters<typeof DeepSeekClient>[0]> = {}) {
  return new DeepSeekClient({ apiKey: 'test-key-dws', ...overrides })
}

describe('complete() — happy path (deepseek-flash)', () => {
  it('returns the answer, maps camelCase options to wire names and attaches cost', async () => {
    respondWith(completionPayload())

    const result = await makeClient().complete({
      messages: REQUEST_MESSAGES,
      streamOptions: { includeUsage: true },
      maxTokens: 32,
      topP: 0.9,
      temperature: 0,
    })

    expect(result.id).toBe('chatcmpl-dws-1')
    expect(result.model).toBe('deepseek-flash')
    expect(result.content).toBe('DEEPSEEK_CONNECTED')
    expect(result.reasoning).toBe('')
    expect(result.finishReason).toBe('stop')

    // Wire body: stream_options / max_tokens / top_p, never the camelCase names.
    expect(lastRequest?.body).toMatchObject({
      model: 'deepseek-flash',
      stream: false,
      stream_options: { include_usage: true },
      max_tokens: 32,
      top_p: 0.9,
      temperature: 0,
    })
    expect(lastRequest?.body).not.toHaveProperty('streamOptions')
    expect(lastRequest?.body).not.toHaveProperty('maxTokens')
    expect(lastRequest?.body).not.toHaveProperty('topP')
    expect(lastRequest?.body.messages).toEqual(REQUEST_MESSAGES)

    // Auth + content type.
    expect(lastRequest?.headers.get('authorization')).toBe('Bearer test-key-dws')
    expect(lastRequest?.headers.get('content-type')).toBe('application/json')

    // Cost: 1000 uncached input @ 0.28/1M + 2000 output @ 0.42/1M.
    expect(result.cost.currency).toBe('USD')
    expect(result.cost.model).toBe('deepseek-flash')
    expect(result.cost.cacheHitTokens).toBe(0)
    expect(result.cost.inputCacheHitUsd).toBe(0)
    expect(result.cost.inputCacheMissUsd).toBeCloseTo(0.00028, 10)
    expect(result.cost.outputUsd).toBeCloseTo(0.00084, 10)
    expect(result.cost.totalUsd).toBeCloseTo(0.00112, 10)
  })

  it('strips a trailing slash from baseUrl and defaults to deepseek-flash', async () => {
    server.use(
      http.post('https://api.deepseek.test/v1/chat/completions', () => HttpResponse.json(completionPayload())),
    )

    const result = await makeClient({ baseUrl: 'https://api.deepseek.test/v1//' }).complete({
      messages: REQUEST_MESSAGES,
    })

    expect(result.model).toBe('deepseek-flash')
    expect(result.content).toBe('DEEPSEEK_CONNECTED')
  })

  it('treats null content as an empty string instead of crashing', async () => {
    respondWith(completionPayload({ content: null, usage: null }))

    const result = await makeClient().complete({ messages: REQUEST_MESSAGES })

    expect(result.content).toBe('')
    expect(result.reasoning).toBe('')
    expect(result.cost.totalUsd).toBe(0)
  })
})

describe('complete() — reasoning_content (deepseek-v4-pro)', () => {
  it('keeps reasoning_content separate from content', async () => {
    const usage = {
      prompt_tokens: 1000,
      completion_tokens: 2000,
      total_tokens: 3000,
      prompt_cache_hit_tokens: 800,
      prompt_cache_miss_tokens: 200,
    }
    respondWith(
      completionPayload({
        model: 'deepseek-v4-pro',
        reasoningContent: 'Plan: echo the token verbatim. ',
        content: 'DEEPSEEK_CONNECTED',
        usage,
      }),
    )

    const result = await makeClient().complete({
      messages: REQUEST_MESSAGES,
      model: 'deepseek-v4-pro',
      thinking: { type: 'enabled' },
    })

    expect(result.model).toBe('deepseek-v4-pro')
    expect(result.reasoning).toBe('Plan: echo the token verbatim. ')
    expect(result.content).toBe('DEEPSEEK_CONNECTED')
    // Never concatenated in either direction.
    expect(result.content).not.toContain('Plan:')
    expect(result.reasoning).not.toContain('DEEPSEEK_CONNECTED')

    expect(lastRequest?.body.thinking).toEqual({ type: 'enabled' })

    // Cache-aware cost: 200 miss @ 0.56/1M, 800 hit @ 0.056/1M, 2000 out @ 1.68/1M.
    expect(result.cost.model).toBe('deepseek-v4-pro')
    expect(result.cost.cacheHitTokens).toBe(800)
    expect(result.cost.cacheMissTokens).toBe(200)
    expect(result.cost.inputCacheMissUsd).toBeCloseTo(0.000112, 10)
    expect(result.cost.inputCacheHitUsd).toBeCloseTo(0.0000448, 10)
    expect(result.cost.outputUsd).toBeCloseTo(0.00336, 10)
    expect(result.cost.totalUsd).toBeCloseTo(0.0035168, 10)
  })

  it('returns an empty reasoning string when the tier emits none', async () => {
    respondWith(completionPayload({ model: 'deepseek-v4-pro' }))

    const result = await makeClient().complete({
      messages: REQUEST_MESSAGES,
      model: 'deepseek-v4-pro',
    })

    expect(result.reasoning).toBe('')
    expect(result.content).toBe('DEEPSEEK_CONNECTED')
  })
})

describe('completeJson()', () => {
  const tokenSchema = z.object({ token: z.string(), confidence: z.number() })

  it('forces json_object mode and returns the validated object', async () => {
    respondWith(
      completionPayload({ content: JSON.stringify({ token: 'DEEPSEEK_CONNECTED', confidence: 0.99 }) }),
    )

    const data = await makeClient().completeJson({ messages: REQUEST_MESSAGES }, tokenSchema)

    expect(data).toEqual({ token: 'DEEPSEEK_CONNECTED', confidence: 0.99 })
    expect(lastRequest?.body.response_format).toEqual({ type: 'json_object' })
    expect(lastRequest?.body.stream).toBe(false)
  })

  it('overrides any responseFormat the caller passed', async () => {
    respondWith(completionPayload({ content: '{"token":"DEEPSEEK_CONNECTED","confidence":1}' }))

    await makeClient().completeJson(
      { messages: REQUEST_MESSAGES, responseFormat: { type: 'text' } },
      tokenSchema,
    )

    expect(lastRequest?.body.response_format).toEqual({ type: 'json_object' })
  })

  it('throws when the content is whitespace only', async () => {
    respondWith(completionPayload({ content: '  \n\t ' }))

    const error = await rejection(
      makeClient().completeJson({ messages: REQUEST_MESSAGES }, tokenSchema),
    )

    expect(error).toBeInstanceOf(DeepSeekValidationError)
    expect((error as Error).message).toBe(
      'Model returned empty JSON content. Ensure the prompt explicitly requests JSON.',
    )
  })

  it('throws when the content is not valid JSON', async () => {
    respondWith(completionPayload({ content: 'heres your json: {token: DEEPSEEK_CONNECTED}' }))

    const error = await rejection(
      makeClient().completeJson({ messages: REQUEST_MESSAGES }, tokenSchema),
    )

    expect(error).toBeInstanceOf(DeepSeekValidationError)
  })

  it('throws when the JSON does not match the supplied schema', async () => {
    respondWith(completionPayload({ content: JSON.stringify({ token: 42 }) }))

    const error = await rejection(
      makeClient().completeJson({ messages: REQUEST_MESSAGES }, tokenSchema),
    )

    expect(error).toBeInstanceOf(DeepSeekValidationError)
    expect((error as Error).message).toContain('did not match the supplied schema')
  })

  it('throws DeepSeekConfigError for stream: true and never calls the API', async () => {
    let requestCount = 0
    server.use(
      http.post(ENDPOINT, () => {
        requestCount += 1
        return HttpResponse.json(completionPayload())
      }),
    )

    const error = await rejection(
      makeClient().completeJson({ messages: REQUEST_MESSAGES, stream: true }, tokenSchema),
    )

    expect(error).toBeInstanceOf(DeepSeekConfigError)
    expect(requestCount).toBe(0)
  })
})

describe('complete() — failures', () => {
  it('maps HTTP 401 to DeepSeekAuthError with the API message', async () => {
    server.use(
      http.post(ENDPOINT, () =>
        HttpResponse.json(
          {
            error: {
              message: 'Authentication Fails, Your api key: ****dws is invalid',
              type: 'authentication_error',
              param: null,
              code: 'invalid_api_key',
            },
          },
          { status: 401 },
        ),
      ),
    )

    const error = await rejection(makeClient().complete({ messages: REQUEST_MESSAGES }))

    expect(error).toBeInstanceOf(DeepSeekAuthError)
    expect((error as Error).message).toContain('Authentication Fails')
    expect((error as Error).message).toContain('HTTP 401')
  })

  it('throws DeepSeekTimeoutError when timeoutMs elapses', async () => {
    server.use(
      http.post(ENDPOINT, async () => {
        await delay(300)
        return HttpResponse.json(completionPayload())
      }),
    )

    // retry: false — a timeout is retryable by default, and three attempts would make
    // this test wait through the backoff. Retry behaviour has its own tests below.
    const client = makeClient({ timeoutMs: 25 })
    const startedAt = Date.now()
    const error = await rejection(client.complete({ messages: REQUEST_MESSAGES, retry: false }))

    expect(error).toBeInstanceOf(DeepSeekTimeoutError)
    expect((error as Error).message).toContain('timed out after 25 ms')
    expect(Date.now() - startedAt).toBeLessThan(2000)
  })

  it('throws DeepSeekValidationError when the body is malformed JSON', async () => {
    server.use(
      http.post(
        ENDPOINT,
        () =>
          new HttpResponse('{"id":"chatcmpl-broken",', {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      ),
    )

    const error = await rejection(makeClient().complete({ messages: REQUEST_MESSAGES }))

    expect(error).toBeInstanceOf(DeepSeekValidationError)
    expect((error as Error).message).toBe('DeepSeek returned malformed JSON.')
  })

  it('throws DeepSeekValidationError when JSON parses but the shape is wrong', async () => {
    respondWith({ id: 'chatcmpl-dws-1', object: 'chat.completion', choices: [] })

    const error = await rejection(makeClient().complete({ messages: REQUEST_MESSAGES }))

    expect(error).toBeInstanceOf(DeepSeekValidationError)
    expect((error as Error).message).toContain('did not match the expected schema')
  })

  it('throws DeepSeekAuthError for a blank API key before any request is made', async () => {
    let requestCount = 0
    server.use(
      http.post(ENDPOINT, () => {
        requestCount += 1
        return HttpResponse.json(completionPayload())
      }),
    )

    const error = await rejection(makeClient({ apiKey: '   ' }).complete({ messages: REQUEST_MESSAGES }))

    expect(error).toBeInstanceOf(DeepSeekAuthError)
    expect(requestCount).toBe(0)
  })

  it('throws DeepSeekConfigError for stream: true without calling the API', async () => {
    let requestCount = 0
    server.use(
      http.post(ENDPOINT, () => {
        requestCount += 1
        return HttpResponse.json(completionPayload())
      }),
    )

    const error = await rejection(
      makeClient().complete({ messages: REQUEST_MESSAGES, stream: true }),
    )

    expect(error).toBeInstanceOf(DeepSeekConfigError)
    expect((error as Error).message).toContain('non-streaming')
    expect(requestCount).toBe(0)
  })

  it('stops on the caller AbortSignal and reports DeepSeekAbortError', async () => {
    server.use(
      http.post(ENDPOINT, async () => {
        await delay(300)
        return HttpResponse.json(completionPayload())
      }),
    )

    const controller = new AbortController()
    const promise = makeClient().complete({ messages: REQUEST_MESSAGES, signal: controller.signal })
    setTimeout(() => controller.abort(), 25)

    const error = await rejection(promise)

    expect(error).toBeInstanceOf(DeepSeekAbortError)
  })
})





describe('complete() — retry policy (Step 1.9)', () => {
  /** Answers each request from `responses` in order, repeating the last one. */
  function queueResponses(...responses: Array<() => Response>) {
    const calls = { count: 0 }
    server.use(
      http.post(ENDPOINT, () => {
        const make = responses[Math.min(calls.count, responses.length - 1)]
        calls.count += 1
        return make()
      }),
    )
    return calls
  }

  const rateLimited = () =>
    HttpResponse.json(
      {
        error: {
          message: 'Rate limit reached for requests',
          type: 'rate_limit_error',
          param: null,
          code: 'rate_limit_exceeded',
        },
      },
      { status: 429, headers: { 'Retry-After': '3' } },
    )

  const serverErrorResponse = () =>
    HttpResponse.json(
      { error: { message: 'Internal server error', type: 'server_error', param: null, code: null } },
      { status: 500 },
    )

  const okResponse = () => HttpResponse.json(completionPayload())

  it('retries a 429 after exactly Retry-After and returns the second answer', async () => {
    const sleeps: number[] = []
    const calls = queueResponses(rateLimited, okResponse)

    const result = await makeClient().complete({
      messages: REQUEST_MESSAGES,
      retry: {
        sleepImpl: async (ms) => {
          sleeps.push(ms)
        },
      },
    })

    expect(result.content).toBe('DEEPSEEK_CONNECTED')
    expect(calls.count).toBe(2)
    // 3 s from the header, not the 500 ms exponential default.
    expect(sleeps).toEqual([3000])
  })

  it('retries a 500 by default, honouring the exponential backoff', async () => {
    const sleeps: number[] = []
    const calls = queueResponses(serverErrorResponse, serverErrorResponse, okResponse)

    const result = await makeClient().complete({
      messages: REQUEST_MESSAGES,
      retry: {
        jitter: false,
        sleepImpl: async (ms) => {
          sleeps.push(ms)
        },
      },
    })

    expect(result.content).toBe('DEEPSEEK_CONNECTED')
    expect(calls.count).toBe(3)
    expect(sleeps).toEqual([500, 1000])
  })

  it('gives up after 3 attempts and throws the typed rate-limit error', async () => {
    const calls = queueResponses(rateLimited)

    const error = await rejection(
      makeClient().complete({ messages: REQUEST_MESSAGES, retry: { sleepImpl: async () => {} } }),
    )

    expect(error).toBeInstanceOf(DeepSeekRateLimitError)
    expect((error as DeepSeekRateLimitError).retryable).toBe(true)
    expect(calls.count).toBe(3)
  })

  it('never retries a 401', async () => {
    const sleeps: number[] = []
    const calls = queueResponses(() =>
      HttpResponse.json({ error: { message: 'Authentication Fails' } }, { status: 401 }),
    )

    const error = await rejection(
      makeClient().complete({
        messages: REQUEST_MESSAGES,
        retry: {
          sleepImpl: async (ms) => {
            sleeps.push(ms)
          },
        },
      }),
    )

    expect(error).toBeInstanceOf(DeepSeekAuthError)
    expect(calls.count).toBe(1)
    expect(sleeps).toEqual([])
  })

  it('does not retry a 400', async () => {
    const calls = queueResponses(() =>
      HttpResponse.json({ error: { message: 'Model Not Exist' } }, { status: 400 }),
    )

    const error = await rejection(
      makeClient().complete({ messages: REQUEST_MESSAGES, retry: { sleepImpl: async () => {} } }),
    )

    expect(error).toBeInstanceOf(DeepSeekBadRequestError)
    expect(calls.count).toBe(1)
  })

  it('respects retry: false', async () => {
    const calls = queueResponses(rateLimited)

    const error = await rejection(
      makeClient().complete({ messages: REQUEST_MESSAGES, retry: false }),
    )

    expect(error).toBeInstanceOf(DeepSeekRateLimitError)
    expect(calls.count).toBe(1)
  })

  it('stops retrying when the caller aborts during the backoff wait', async () => {
    const calls = queueResponses(rateLimited)
    const controller = new AbortController()

    const promise = makeClient().complete({
      messages: REQUEST_MESSAGES,
      signal: controller.signal,
      // Longer than the abort below, so the abort lands inside the wait.
      retry: { baseDelayMs: 5_000, jitter: false },
    })
    setTimeout(() => controller.abort(), 25)

    const error = await rejection(promise)

    expect(error).toBeInstanceOf(DeepSeekAbortError)
    expect(calls.count).toBe(1)
  })
})
