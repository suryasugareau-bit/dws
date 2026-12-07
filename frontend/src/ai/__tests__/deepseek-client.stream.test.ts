import { delay, http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  DeepSeekAuthError,
  DeepSeekClient,
  DeepSeekValidationError,
  consumeSseStream,
} from '../deepseek-client'

const ENDPOINT = 'https://api.deepseek.com/v1/chat/completions'

const REQUEST_MESSAGES = [
  { role: 'user' as const, content: 'Respond with exactly: DEEPSEEK_CONNECTED' },
]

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

function makeClient() {
  return new DeepSeekClient({ apiKey: 'test-key-dws' })
}

/** One `chat.completion.chunk` payload, as the API sends it. */
function chunk(delta: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  return {
    id: 'chatcmpl-stream-1',
    object: 'chat.completion.chunk',
    created: 1_767_211_200,
    model: 'deepseek-flash',
    system_fingerprint: 'fp_dws_phase1',
    choices: [{ index: 0, delta, finish_reason: null, logprobs: null }],
    usage: null,
    ...overrides,
  }
}

function finishChunk(reason = 'stop') {
  return {
    id: 'chatcmpl-stream-1',
    object: 'chat.completion.chunk',
    created: 1_767_211_200,
    model: 'deepseek-flash',
    choices: [{ index: 0, delta: {}, finish_reason: reason, logprobs: null }],
    usage: null,
  }
}

const USAGE = {
  prompt_tokens: 1000,
  completion_tokens: 2000,
  total_tokens: 3000,
  prompt_cache_hit_tokens: 0,
  prompt_cache_miss_tokens: 1000,
}

function usageChunk() {
  return {
    id: 'chatcmpl-stream-1',
    object: 'chat.completion.chunk',
    created: 1_767_211_200,
    model: 'deepseek-flash',
    choices: [],
    usage: USAGE,
  }
}

/** `data: <json>` + blank line — one whole SSE event. */
function event(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`
}

const DONE = 'data: [DONE]\n\n'

/**
 * W3C-style SSE body: each entry is written as its own chunk, so events really do
 * arrive one network chunk at a time (which is what the buffering must survive).
 */
function sseBody(
  parts: Array<string | Uint8Array>,
  options: { delayMs?: number; keepOpenMs?: number } = {},
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  const { delayMs = 0, keepOpenMs = 0 } = options

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for (const part of parts) {
          if (delayMs > 0) await delay(delayMs)
          controller.enqueue(typeof part === 'string' ? encoder.encode(part) : part)
        }
        if (keepOpenMs > 0) await delay(keepOpenMs)
        controller.close()
      } catch {
        // The client aborted and cancelled the body; nothing left to write.
      }
    },
  })
}

function respondWithStream(
  parts: Array<string | Uint8Array>,
  options: { delayMs?: number; keepOpenMs?: number } = {},
) {
  server.use(
    http.post(ENDPOINT, async ({ request }) => {
      lastRequest = { body: (await request.json()) as Record<string, unknown>, headers: request.headers }
      return new HttpResponse(sseBody(parts, options), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      })
    }),
  )
}

describe('stream() — reasoning then content (thinking on)', () => {
  it('streams reasoning and content as separate channels and aggregates both', async () => {
    respondWithStream([
      event(chunk({ role: 'assistant', reasoning_content: 'Thinking: ' })),
      event(chunk({ reasoning_content: 'the user wants the token. ' })),
      event(chunk({ content: 'DEEPSEEK_' })),
      event(chunk({ content: 'CONNECTED' })),
      event(finishChunk()),
      DONE,
    ])

    const channels: string[] = []
    const onReasoningDelta = vi.fn((delta: string) => channels.push(`reasoning:${delta}`))
    const onContentDelta = vi.fn((delta: string) => channels.push(`content:${delta}`))
    const onDone = vi.fn()
    const onFinish = vi.fn()
    const onError = vi.fn()

    const result = await makeClient().stream({
      messages: REQUEST_MESSAGES,
      thinking: { type: 'enabled' },
      callbacks: { onReasoningDelta, onContentDelta, onDone, onFinish, onError },
    })

    // Per-delta dispatch, each non-empty fragment exactly once.
    expect(onReasoningDelta.mock.calls).toEqual([['Thinking: '], ['the user wants the token. ']])
    expect(onContentDelta.mock.calls).toEqual([['DEEPSEEK_'], ['CONNECTED']])

    // Reasoning arrives before the answer and the two never mix.
    expect(channels).toEqual([
      'reasoning:Thinking: ',
      'reasoning:the user wants the token. ',
      'content:DEEPSEEK_',
      'content:CONNECTED',
    ])
    expect(result.reasoning).toBe('Thinking: the user wants the token. ')
    expect(result.content).toBe('DEEPSEEK_CONNECTED')
    expect(result.reasoning).not.toContain('DEEPSEEK')
    expect(result.content).not.toContain('Thinking')

    expect(result.id).toBe('chatcmpl-stream-1')
    expect(result.model).toBe('deepseek-flash')
    expect(result.finishReason).toBe('stop')

    // Terminal callbacks: exactly once, and no error.
    expect(onError).not.toHaveBeenCalled()
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(onFinish).toHaveBeenCalledTimes(1)
    expect(onDone.mock.calls[0][0]).toMatchObject({ content: 'DEEPSEEK_CONNECTED' })

    // Wire body: stream: true + include_usage are forced.
    expect(lastRequest?.body).toMatchObject({
      model: 'deepseek-flash',
      stream: true,
      stream_options: { include_usage: true },
      thinking: { type: 'enabled' },
    })
    expect(lastRequest?.headers.get('accept')).toContain('text/event-stream')
    expect(lastRequest?.headers.get('authorization')).toBe('Bearer test-key-dws')
  })

  it('skips empty deltas instead of firing callbacks for them', async () => {
    respondWithStream([
      event(chunk({ role: 'assistant' })),
      event(chunk({ reasoning_content: '' })),
      event(chunk({ content: '' })),
      event(chunk({ content: 'DEEPSEEK_CONNECTED' })),
      event(finishChunk()),
      DONE,
    ])

    const onReasoningDelta = vi.fn()
    const onContentDelta = vi.fn()

    const result = await makeClient().stream({
      messages: REQUEST_MESSAGES,
      callbacks: { onReasoningDelta, onContentDelta },
    })

    expect(onReasoningDelta).not.toHaveBeenCalled()
    expect(onContentDelta).toHaveBeenCalledTimes(1)
    expect(onContentDelta).toHaveBeenCalledWith('DEEPSEEK_CONNECTED')
    expect(result.reasoning).toBe('')
    expect(result.content).toBe('DEEPSEEK_CONNECTED')
  })
})

describe('stream() — usage + [DONE]', () => {
  it('reports the usage chunk and stores it on the result', async () => {
    respondWithStream([
      event(chunk({ role: 'assistant', content: 'DEEPSEEK_CONNECTED' })),
      event(finishChunk()),
      event(usageChunk()),
      DONE,
    ])

    const onUsage = vi.fn()
    const result = await makeClient().stream({ messages: REQUEST_MESSAGES, callbacks: { onUsage } })

    expect(onUsage).toHaveBeenCalledTimes(1)
    expect(onUsage).toHaveBeenCalledWith(USAGE)
    expect(result.usage).toEqual(USAGE)
    expect(result.content).toBe('DEEPSEEK_CONNECTED')
    expect(result.finishReason).toBe('stop')
  })

  it('prices the run from the usage chunk, and only then', async () => {
    respondWithStream([
      event(chunk({ role: 'assistant', content: 'DEEPSEEK_CONNECTED' })),
      event(finishChunk()),
      event(usageChunk()),
      DONE,
    ])

    const priced = await makeClient().stream({ messages: REQUEST_MESSAGES })

    // Same usage block as `complete()` prices: 1000 uncached in, 2000 out.
    expect(priced.cost?.model).toBe('deepseek-flash')
    expect(priced.cost?.inputCacheMissUsd).toBeCloseTo(0.00028, 12)
    expect(priced.cost?.outputUsd).toBeCloseTo(0.00084, 12)
    expect(priced.cost?.totalUsd).toBeCloseTo(0.00112, 12)

    // No usage chunk → nothing to price, so `cost` stays absent rather than zero.
    respondWithStream([event(chunk({ role: 'assistant', content: 'DEEPSEEK_CONNECTED' })), DONE])

    const unpriced = await makeClient().stream({ messages: REQUEST_MESSAGES })

    expect(unpriced.usage).toBeUndefined()
    expect(unpriced.cost).toBeUndefined()
  })

  it('stops at data: [DONE] and ignores anything after it', async () => {
    respondWithStream([event(chunk({ content: 'DEEPSEEK_CONNECTED' })), DONE, event(chunk({ content: 'AFTER_DONE' }))])

    const onDone = vi.fn()
    const result = await makeClient().stream({ messages: REQUEST_MESSAGES, callbacks: { onDone } })

    expect(result.content).toBe('DEEPSEEK_CONNECTED')
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('reassembles a multi-byte character split across network chunks', async () => {
    const payload = event(chunk({ content: 'Hello 🚀 world 👩‍👩‍👧‍👦' })) + DONE
    const bytes = new TextEncoder().encode(payload)
    const rocketByte = new TextEncoder().encode(payload.slice(0, payload.indexOf('🚀'))).length

    // Split inside the 4-byte rocket sequence and again inside the final emoji.
    respondWithStream([
      bytes.slice(0, rocketByte + 2),
      bytes.slice(rocketByte + 2, bytes.length - 3),
      bytes.slice(bytes.length - 3),
    ])

    const deltas: string[] = []
    const result = await makeClient().stream({
      messages: REQUEST_MESSAGES,
      callbacks: { onContentDelta: (delta) => deltas.push(delta) },
    })

    expect(result.content).toBe('Hello 🚀 world 👩‍👩‍👧‍👦')
    expect(result.content).not.toContain('\uFFFD')
    expect(deltas.join('')).toBe('Hello 🚀 world 👩‍👩‍👧‍👦')
  })
})

describe('stream() — abort', () => {
  it('stops mid-stream without throwing and fires the done callback once', async () => {
    respondWithStream(
      [event(chunk({ content: 'A' })), event(chunk({ content: 'B' })), event(chunk({ content: 'C' })), DONE],
      { delayMs: 25 },
    )

    const controller = new AbortController()
    const deltas: string[] = []
    const onDone = vi.fn()
    const onError = vi.fn()

    const result = await makeClient().stream({
      messages: REQUEST_MESSAGES,
      signal: controller.signal,
      callbacks: {
        onContentDelta: (delta) => {
          deltas.push(delta)
          if (delta === 'A') controller.abort()
        },
        onDone,
        onError,
      },
    })

    // Resolved (never threw), partial text kept, nothing from after the abort.
    expect(deltas).toEqual(['A'])
    expect(result.content).toBe('A')
    expect(result.reasoning).toBe('')
    expect(result.finishReason).toBeNull()
    // Aborted before the usage chunk: nothing was reported, so nothing is priced.
    expect(result.cost).toBeUndefined()

    // Abort is a normal stop: no onError, exactly one terminal callback.
    expect(onError).not.toHaveBeenCalled()
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(onDone).toHaveBeenCalledWith(result)
  })

  it('returns immediately when the signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()

    const onDone = vi.fn()
    const onError = vi.fn()

    const result = await makeClient().stream({
      messages: REQUEST_MESSAGES,
      signal: controller.signal,
      callbacks: { onDone, onError },
    })

    expect(result).toMatchObject({ content: '', reasoning: '', finishReason: null })
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(onError).not.toHaveBeenCalled()
    expect(lastRequest).toBeNull() // never hit the network
  })
})

describe('stream() — malformed chunks', () => {
  it('reports one error for invalid JSON, then stops without throwing', async () => {
    respondWithStream([
      event(chunk({ content: 'OK' })),
      'data: {"id":"chatcmpl-broken",\n\n',
      event(chunk({ content: 'NEVER' })),
      DONE,
    ])

    const deltas: string[] = []
    const errors: unknown[] = []
    const onDone = vi.fn()

    const result = await makeClient().stream({
      messages: REQUEST_MESSAGES,
      callbacks: {
        onContentDelta: (delta) => deltas.push(delta),
        onError: (error) => errors.push(error),
        onDone,
      },
    })

    expect(errors).toHaveLength(1)
    expect(errors[0]).toBeInstanceOf(DeepSeekValidationError)
    expect(deltas).toEqual(['OK']) // the stream stopped at the bad chunk
    expect(result.content).toBe('OK')
    expect(onDone).not.toHaveBeenCalled() // never after onError
  })

  it('reports one error for a schema-invalid chunk, then stops', async () => {
    respondWithStream([
      event(chunk({ content: 'OK' })),
      // Wrong `object` literal: parses as JSON but is not a chat.completion.chunk.
      event(chunk({ content: 'NEVER' }, { object: 'chat.completion' })),
      DONE,
    ])

    const errors: unknown[] = []
    const onError = vi.fn((error: unknown) => errors.push(error))
    const onDone = vi.fn()

    const result = await makeClient().stream({ messages: REQUEST_MESSAGES, callbacks: { onError, onDone } })

    expect(onError).toHaveBeenCalledTimes(1)
    expect(errors[0]).toBeInstanceOf(DeepSeekValidationError)
    expect(result.content).toBe('OK')
    expect(onDone).not.toHaveBeenCalled()
  })
})

describe('stream() — setup failures', () => {
  it('throws DeepSeekAuthError for a 401 response', async () => {
    server.use(
      http.post(ENDPOINT, () =>
        HttpResponse.json({ error: { message: 'Authentication Fails' } }, { status: 401 }),
      ),
    )

    const onError = vi.fn()
    const onDone = vi.fn()

    await expect(
      makeClient().stream({ messages: REQUEST_MESSAGES, callbacks: { onError, onDone } }),
    ).rejects.toBeInstanceOf(DeepSeekAuthError)

    // Setup failures throw; they do not go through the streaming callbacks.
    expect(onError).not.toHaveBeenCalled()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('throws DeepSeekAuthError for a blank API key before touching the network', async () => {
    const client = new DeepSeekClient({ apiKey: '   ' })

    await expect(client.stream({ messages: REQUEST_MESSAGES })).rejects.toBeInstanceOf(DeepSeekAuthError)
    expect(lastRequest).toBeNull()
  })
})

describe('consumeSseStream()', () => {
  const encoder = new TextEncoder()

  /** One event per `read()`, so a test controls exactly when data arrives. */
  function chunkedStream(parts: string[]): { stream: ReadableStream<Uint8Array>; cancelled: () => boolean } {
    let index = 0
    let wasCancelled = false

    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (index < parts.length) {
          controller.enqueue(encoder.encode(parts[index]))
          index += 1
          return
        }
        controller.close()
      },
      cancel() {
        wasCancelled = true
      },
    })

    return { stream, cancelled: () => wasCancelled }
  }

  it('reassembles a multi-byte character split inside one chunk', async () => {
    const bytes = encoder.encode('data: {"text":"🚀"}\n\n')
    const splitAt = bytes.indexOf(0xf0) + 2 // inside the 4-byte rocket sequence

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, splitAt))
        controller.enqueue(bytes.slice(splitAt))
        controller.close()
      },
    })

    const seen: string[] = []
    const outcome = await consumeSseStream(stream, { onData: (data) => seen.push(data) })

    expect(seen).toEqual(['{"text":"🚀"}'])
    expect(outcome).toEqual({ done: false, aborted: false, error: undefined })
  })

  it('ends at data: [DONE] and ignores later events', async () => {
    const { stream } = chunkedStream(['data: {"a":1}\n\n', 'data: [DONE]\n\n', 'data: {"b":2}\n\n'])

    const seen: string[] = []
    const outcome = await consumeSseStream(stream, { onData: (data) => seen.push(data) })

    expect(seen).toEqual(['{"a":1}'])
    expect(outcome.done).toBe(true)
    expect(outcome.aborted).toBe(false)
  })

  it('cancels the reader when the signal aborts', async () => {
    const { stream, cancelled } = chunkedStream(['data: {"a":1}\n\n', 'data: {"b":2}\n\n'])
    const controller = new AbortController()

    const seen: string[] = []
    const outcome = await consumeSseStream(stream, {
      signal: controller.signal,
      onData: (data) => {
        seen.push(data)
        controller.abort()
      },
    })

    expect(seen).toEqual(['{"a":1}'])
    expect(outcome.aborted).toBe(true)
    expect(outcome.done).toBe(false)
    expect(cancelled()).toBe(true)
  })

  it('ignores comments and unknown fields, handles CRLF, and flushes a final event', async () => {
    const { stream } = chunkedStream([
      ': keep-alive\r\n',
      'event: message\r\n',
      'id: 7\r\n',
      'data: {"a":1}\r\n\r\n',
      'data: {"b":2}\n', // no trailing blank line before EOF
    ])

    const seen: string[] = []
    const outcome = await consumeSseStream(stream, { onData: (data) => seen.push(data) })

    expect(seen).toEqual(['{"a":1}', '{"b":2}'])
    expect(outcome).toEqual({ done: false, aborted: false, error: undefined })
  })

  it('returns the reader failure instead of throwing', async () => {
    // Deliver one chunk, then drop the connection — a real mid-stream failure.
    let step = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (step === 0) {
          step += 1
          controller.enqueue(encoder.encode('data: {"a":1}\n\n'))
          return
        }
        controller.error(new Error('socket hang up'))
      },
    })

    const seen: string[] = []
    const outcome = await consumeSseStream(stream, { onData: (data) => seen.push(data) })

    expect(seen).toEqual(['{"a":1}'])
    expect(outcome.done).toBe(false)
    expect(outcome.error).toBeInstanceOf(Error)
  })
})



