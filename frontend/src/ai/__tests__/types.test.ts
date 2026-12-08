import { describe, expect, expectTypeOf, it } from 'vitest'

import {
  CANONICAL_MODEL_IDS,
  CanonicalModelIdSchema,
  DeepSeekChatRequestSchema,
  DeepSeekMessageSchema,
  DeepSeekStreamChunkSchema,
  StreamOptionsSchema,
  ThinkingConfigSchema,
  isCanonicalModelId,
  ignoresSamplingParams,
  supportsSamplingParams,
  toStreamOptionsPayload,
  type CanonicalModelId,
  type DeepSeekMessage,
  type StreamOptions,
  type ThinkingConfig,
} from '../types'

/** A realistic non-terminal SSE chunk carrying answer text. */
const contentChunk = {
  id: 'chatcmpl-7f3c1a2b-stream',
  object: 'chat.completion.chunk',
  created: 1_767_211_200,
  model: 'deepseek-flash',
  system_fingerprint: 'fp_dws_phase1',
  choices: [
    {
      index: 0,
      delta: { role: 'assistant', content: 'DEEPSEEK_' },
      finish_reason: null,
      logprobs: null,
    },
  ],
  usage: null,
} as const

/** The reasoning-tier variant: the delta carries only `reasoning_content`. */
const reasoningChunk = {
  id: 'chatcmpl-7f3c1a2b-stream',
  object: 'chat.completion.chunk',
  created: 1_767_211_200,
  model: 'deepseek-v4-pro',
  system_fingerprint: 'fp_dws_phase1',
  choices: [
    {
      index: 0,
      delta: { role: 'assistant', reasoning_content: 'The user wants one literal token. ' },
      finish_reason: null,
      logprobs: null,
    },
  ],
  usage: null,
} as const

describe('canonical model IDs', () => {
  it('exposes exactly the two canonical IDs, in order', () => {
    expect(CANONICAL_MODEL_IDS).toEqual(['deepseek-flash', 'deepseek-v4-pro'])
    expect(CANONICAL_MODEL_IDS).toHaveLength(2)
  })

  it('accepts both canonical IDs and nothing else', () => {
    expect(CanonicalModelIdSchema.safeParse('deepseek-flash').success).toBe(true)
    expect(CanonicalModelIdSchema.safeParse('deepseek-v4-pro').success).toBe(true)
    expect(CanonicalModelIdSchema.safeParse('deepseek-chat').success).toBe(false)
  })

  it('rejects both retired aliases at runtime', () => {
    for (const retired of ['deepseek-chat', 'deepseek-reasoner']) {
      expect(CanonicalModelIdSchema.safeParse(retired).success).toBe(false)
      expect(isCanonicalModelId(retired)).toBe(false)
    }

    expect(isCanonicalModelId('deepseek-flash')).toBe(true)
    expect(isCanonicalModelId(undefined)).toBe(false)
    expect(isCanonicalModelId(42)).toBe(false)
  })

  it('is a two-member union with no alias in the type', () => {
    expectTypeOf<CanonicalModelId>().toEqualTypeOf<'deepseek-flash' | 'deepseek-v4-pro'>()

    // @ts-expect-error — 'deepseek-chat' is retired and must not be assignable.
    const retiredId: CanonicalModelId = 'deepseek-chat'

    expect(retiredId).toBe('deepseek-chat')
  })
})

describe('DeepSeekStreamChunkSchema — well-formed chunk', () => {
  it('parses a content-delta chunk', () => {
    const parsed = DeepSeekStreamChunkSchema.parse(contentChunk)

    expect(parsed.id).toBe('chatcmpl-7f3c1a2b-stream')
    expect(parsed.object).toBe('chat.completion.chunk')
    expect(parsed.model).toBe('deepseek-flash')
    expect(parsed.choices).toHaveLength(1)
    expect(parsed.choices[0].index).toBe(0)
    expect(parsed.choices[0].delta.role).toBe('assistant')
    expect(parsed.choices[0].delta.content).toBe('DEEPSEEK_')
    expect(parsed.choices[0].delta.reasoning_content).toBeUndefined()
    expect(parsed.choices[0].finish_reason).toBeNull()
    expect(parsed.usage).toBeNull()
  })

  it('parses a chunk that carries reasoning_content', () => {
    const parsed = DeepSeekStreamChunkSchema.parse(reasoningChunk)

    expect(parsed.model).toBe('deepseek-v4-pro')
    expect(parsed.choices[0].delta.reasoning_content).toBe('The user wants one literal token. ')
    expect(parsed.choices[0].delta.content).toBeUndefined()
  })

  it('parses a reasoning delta that also carries content', () => {
    const parsed = DeepSeekStreamChunkSchema.parse({
      ...reasoningChunk,
      choices: [
        {
          index: 0,
          delta: { reasoning_content: 'Answer now. ', content: 'DEEPSEEK_CONNECTED' },
          finish_reason: 'stop',
        },
      ],
    })

    expect(parsed.choices[0].delta.reasoning_content).toBe('Answer now. ')
    expect(parsed.choices[0].delta.content).toBe('DEEPSEEK_CONNECTED')
    expect(parsed.choices[0].finish_reason).toBe('stop')
  })

  it('parses the final usage-only chunk (empty choices)', () => {
    const parsed = DeepSeekStreamChunkSchema.parse({
      id: 'chatcmpl-7f3c1a2b-stream',
      object: 'chat.completion.chunk',
      created: 1_767_211_201,
      model: 'deepseek-v4-pro',
      choices: [],
      usage: {
        prompt_tokens: 24,
        completion_tokens: 8,
        total_tokens: 32,
        prompt_cache_hit_tokens: 0,
        prompt_cache_miss_tokens: 24,
        completion_tokens_details: { reasoning_tokens: 5 },
      },
    })

    expect(parsed.choices).toEqual([])
    expect(parsed.usage?.total_tokens).toBe(32)
    expect(parsed.usage?.completion_tokens_details?.reasoning_tokens).toBe(5)
  })
})

describe('DeepSeekStreamChunkSchema — rejections', () => {
  it('rejects a chunk whose model is a retired alias', () => {
    const result = DeepSeekStreamChunkSchema.safeParse({ ...contentChunk, model: 'deepseek-chat' })

    expect(result.success).toBe(false)
  })

  it('rejects a chunk whose model is not a DeepSeek model', () => {
    expect(DeepSeekStreamChunkSchema.safeParse({ ...contentChunk, model: 'gpt-4o' }).success).toBe(
      false,
    )
  })

  it('rejects a non-streaming object type', () => {
    const result = DeepSeekStreamChunkSchema.safeParse({
      ...contentChunk,
      object: 'chat.completion',
    })

    expect(result.success).toBe(false)
  })

  it('rejects an unknown finish_reason', () => {
    const result = DeepSeekStreamChunkSchema.safeParse({
      ...contentChunk,
      choices: [{ index: 0, delta: { content: 'x' }, finish_reason: 'exploded' }],
    })

    expect(result.success).toBe(false)
  })

  it('rejects a chunk with no id', () => {
    const { id: _dropped, ...withoutId } = contentChunk

    expect(DeepSeekStreamChunkSchema.safeParse(withoutId).success).toBe(false)
  })
})

describe('DeepSeekMessageSchema — reasoning_content passback', () => {
  it('keeps reasoning_content on an assistant message for the next request', () => {
    const assistantTurn: DeepSeekMessage = {
      role: 'assistant',
      content: 'DEEPSEEK_CONNECTED',
      reasoning_content: 'Step 1: emit only the token the user asked for. ',
    }

    const parsed = DeepSeekMessageSchema.parse(assistantTurn)

    expect(parsed.content).toBe('DEEPSEEK_CONNECTED')
    expect(parsed.reasoning_content).toBe('Step 1: emit only the token the user asked for. ')
  })

  it('treats reasoning_content as optional', () => {
    const userTurn: DeepSeekMessage = {
      role: 'user',
      content: 'Respond with exactly: DEEPSEEK_CONNECTED',
    }

    expect(DeepSeekMessageSchema.parse(userTurn).reasoning_content).toBeUndefined()
    expectTypeOf<DeepSeekMessage['reasoning_content']>().toEqualTypeOf<string | undefined>()
  })

  it('rejects an unknown role', () => {
    expect(DeepSeekMessageSchema.safeParse({ role: 'tool', content: 'x' }).success).toBe(false)
  })
})

describe('ThinkingConfig', () => {
  it('accepts only enabled/disabled', () => {
    expect(ThinkingConfigSchema.parse({ type: 'enabled' })).toEqual({ type: 'enabled' })
    expect(ThinkingConfigSchema.parse({ type: 'disabled' })).toEqual({ type: 'disabled' })
    expect(ThinkingConfigSchema.safeParse({ type: 'auto' }).success).toBe(false)
    expect(ThinkingConfigSchema.safeParse({}).success).toBe(false)
  })

  it('is exactly { type: enabled | disabled }', () => {
    expectTypeOf<ThinkingConfig>().toEqualTypeOf<{ type: 'enabled' | 'disabled' }>()
  })
})

describe('StreamOptions → stream_options mapping', () => {
  it('maps includeUsage to include_usage', () => {
    const payload = toStreamOptionsPayload({ includeUsage: true })

    expect(payload).toEqual({ include_usage: true })
    expect(payload).not.toHaveProperty('includeUsage')
    expect(toStreamOptionsPayload({ includeUsage: false })).toEqual({ include_usage: false })
  })

  it('validates the app-facing option bag', () => {
    expect(StreamOptionsSchema.parse({ includeUsage: true })).toEqual({ includeUsage: true })
    expect(StreamOptionsSchema.safeParse({ include_usage: true }).success).toBe(false)
    expectTypeOf<StreamOptions>().toEqualTypeOf<{ includeUsage: boolean }>()
  })

  it('survives a full request-body round trip with thinking enabled', () => {
    const body = DeepSeekChatRequestSchema.parse({
      model: 'deepseek-v4-pro',
      messages: [{ role: 'user', content: 'Respond with exactly: DEEPSEEK_CONNECTED' }],
      stream: true,
      thinking: { type: 'enabled' },
      stream_options: toStreamOptionsPayload({ includeUsage: true }),
      response_format: { type: 'json_object' },
      temperature: 0,
      max_tokens: 32,
    })

    expect(body.model).toBe('deepseek-v4-pro')
    expect(body.thinking).toEqual({ type: 'enabled' })
    expect(body.stream_options).toEqual({ include_usage: true })
    expect(body.response_format).toEqual({ type: 'json_object' })
    expect(body.max_tokens).toBe(32)
  })
})

describe('sampling-parameter support', () => {
  it('records that the reasoning tier does not listen to temperature or top_p', () => {
    expect(supportsSamplingParams('deepseek-flash')).toBe(true)
    expect(supportsSamplingParams('deepseek-v4-pro')).toBe(false)
  })

  it('answers the negated question the AI bar asks before showing its badge', () => {
    expect(ignoresSamplingParams('deepseek-v4-pro')).toBe(true)
    expect(ignoresSamplingParams('deepseek-flash')).toBe(false)
  })

  it('has an entry for every canonical model, so a new tier cannot silently inherit one', () => {
    for (const model of CANONICAL_MODEL_IDS) {
      expect(typeof supportsSamplingParams(model)).toBe('boolean')
      expect(ignoresSamplingParams(model)).toBe(!supportsSamplingParams(model))
    }
  })
})


