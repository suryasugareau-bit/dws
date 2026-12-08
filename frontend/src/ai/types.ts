/**
 * DeepSeek wire types + runtime validation for the DWS AI layer.
 *
 * Everything here describes one API: DeepSeek Chat Completions
 * (`POST https://api.deepseek.com/v1/chat/completions`, `Authorization: Bearer …`),
 * which is the only backend DWS talks to (see `AI_CONTEXT.md`, `.clinerules`).
 *
 * Conventions:
 *  - Wire shapes stay snake_case (`max_tokens`, `stream_options`, `reasoning_content`)
 *    so a request body is serializable without a translation step.
 *  - App-facing bags stay camelCase (`StreamOptions.includeUsage`).
 *  - Canonical model IDs only — see `CANONICAL_MODEL_IDS`.
 */
import { z } from 'zod'

// Type-only: `cost.ts` imports this module's types back, but `verbatimModuleSyntax`
// erases both directions, so there is no runtime cycle.
import type { CostBreakdown } from './cost'

/* -------------------------------------------------------------------------- *
 * 1. Model identifiers
 * -------------------------------------------------------------------------- */

/**
 * The only two model IDs DWS may ever send.
 *
 * `deepseek-chat` and `deepseek-reasoner` were retired on 2026-07-24 and are
 * **FORBIDDEN** (`.clinerules`, `AI_CONTEXT.md`). Because `CanonicalModelId` is
 * derived from this tuple, a legacy alias is not even representable in
 * TypeScript, and `CanonicalModelIdSchema` rejects it at runtime.
 *
 * `deepseek-flash` is the default tier; `deepseek-v4-pro` is the reasoning tier.
 */
export const CANONICAL_MODEL_IDS = ['deepseek-flash', 'deepseek-v4-pro'] as const

export const CanonicalModelIdSchema = z.enum(CANONICAL_MODEL_IDS)

/** `'deepseek-flash'` (default) | `'deepseek-v4-pro'` (reasoning tier). */
export type CanonicalModelId = z.infer<typeof CanonicalModelIdSchema>

/** Narrows values arriving from IndexedDB, localStorage, a URL or a saved settings file. */
export function isCanonicalModelId(value: unknown): value is CanonicalModelId {
  return CanonicalModelIdSchema.safeParse(value).success
}

/**
 * Whether a model spends a thinking budget and therefore ignores the sampling knobs.
 *
 * `deepseek-v4-pro` thinks before it answers, and the API **ignores `temperature` and
 * `top_p`** for the reasoning tier: both are accepted on the wire and neither changes a
 * token. The UI has to say so, because a settings screen that silently accepts "make it
 * more creative" for a model that cannot hear it is a lie about what the money bought.
 *
 * Derived from one table so a future tier is one edit, not a hunt for `=== 'deepseek-v4-pro'`.
 */
const SAMPLING_SUPPORT: Record<CanonicalModelId, boolean> = {
  'deepseek-flash': true,
  'deepseek-v4-pro': false,
}

/** `true` when `temperature` / `top_p` actually reach the model. */
export function supportsSamplingParams(model: CanonicalModelId): boolean {
  return SAMPLING_SUPPORT[model]
}

/** The negated question the AI bar asks, named once so the badge cannot drift from the rule. */
export function ignoresSamplingParams(model: CanonicalModelId): boolean {
  return !supportsSamplingParams(model)
}

/* -------------------------------------------------------------------------- *
 * 2. Messages
 * -------------------------------------------------------------------------- */

export const DeepSeekRoleSchema = z.enum(['system', 'user', 'assistant'])

export type DeepSeekRole = z.infer<typeof DeepSeekRoleSchema>

/**
 * One entry of the `messages` array.
 *
 * `reasoning_content` is the reasoning trace DeepSeek returns alongside the
 * answer. It must be **echoed back verbatim** on the assistant message of the
 * next request: Phase 11 (multi-turn / continuous reasoning) depends on that
 * passback, and dropping it silently degrades follow-up quality because the
 * model loses its own chain of thought. It stays optional because user and
 * system turns never carry it, and non-reasoning tiers may omit it entirely.
 */
export interface DeepSeekMessage {
  role: DeepSeekRole
  content: string
  /** Phase 11 passback field: echo the assistant's reasoning trace verbatim. */
  reasoning_content?: string
}

export const DeepSeekMessageSchema = z.object({
  role: DeepSeekRoleSchema,
  content: z.string(),
  reasoning_content: z.string().optional(),
})

/* -------------------------------------------------------------------------- *
 * 3. Thinking + stream options
 * -------------------------------------------------------------------------- */

export const ThinkingTypeSchema = z.enum(['enabled', 'disabled'])

export type ThinkingType = z.infer<typeof ThinkingTypeSchema>

/** Wire shape of the `thinking` request parameter. */
export interface ThinkingConfig {
  type: ThinkingType
}

export const ThinkingConfigSchema = z.object({ type: ThinkingTypeSchema })

/** App-facing option bag (camelCase). */
export interface StreamOptions {
  includeUsage: boolean
}

export const StreamOptionsSchema = z.object({ includeUsage: z.boolean() })

/** Wire shape: `stream_options: { include_usage: … }`. */
export interface StreamOptionsPayload {
  include_usage: boolean
}

/** `StreamOptions` (camelCase) → `stream_options` (snake_case) request payload. */
export function toStreamOptionsPayload(options: StreamOptions): StreamOptionsPayload {
  return { include_usage: options.includeUsage }
}

/* -------------------------------------------------------------------------- *
 * 4. Request body
 * -------------------------------------------------------------------------- */

/** Wire shape of the `response_format` request parameter. */
export interface ResponseFormat {
  type: 'text' | 'json_object'
}

export const ResponseFormatSchema = z.object({ type: z.enum(['text', 'json_object']) })

/** Exact JSON body sent to `/chat/completions`. */
export interface DeepSeekChatRequest {
  model: CanonicalModelId
  messages: DeepSeekMessage[]
  stream: boolean
  thinking?: ThinkingConfig
  stream_options?: StreamOptionsPayload
  response_format?: ResponseFormat
  temperature?: number
  max_tokens?: number
  top_p?: number
  stop?: string[]
}

export const DeepSeekChatRequestSchema = z.object({
  model: CanonicalModelIdSchema,
  messages: z.array(DeepSeekMessageSchema),
  stream: z.boolean(),
  thinking: ThinkingConfigSchema.optional(),
  stream_options: z.object({ include_usage: z.boolean() }).optional(),
  response_format: ResponseFormatSchema.optional(),
  temperature: z.number().optional(),
  max_tokens: z.number().int().positive().optional(),
  top_p: z.number().min(0).max(1).optional(),
  stop: z.array(z.string()).optional(),
})

/* -------------------------------------------------------------------------- *
 * 5. Usage + streaming chunks (SSE `data:` payloads)
 * -------------------------------------------------------------------------- */

export const DeepSeekUsageSchema = z.object({
  prompt_tokens: z.number().int().nonnegative(),
  completion_tokens: z.number().int().nonnegative(),
  total_tokens: z.number().int().nonnegative(),
  prompt_cache_hit_tokens: z.number().int().nonnegative().optional(),
  prompt_cache_miss_tokens: z.number().int().nonnegative().optional(),
  completion_tokens_details: z
    .object({ reasoning_tokens: z.number().int().nonnegative().optional() })
    .optional(),
})

export type DeepSeekUsage = z.infer<typeof DeepSeekUsageSchema>

export const FinishReasonSchema = z.enum([
  'stop',
  'length',
  'content_filter',
  'tool_calls',
  'insufficient_system_resource',
])

export type FinishReason = z.infer<typeof FinishReasonSchema>

/**
 * One incremental delta. `reasoning_content` and `content` travel on separate
 * deltas, which is why `StreamCallbacks` exposes a handler per channel.
 */
export const DeepSeekStreamDeltaSchema = z.object({
  role: DeepSeekRoleSchema.optional(),
  /** Answer fragment; absent/null on reasoning-only and terminator chunks. */
  content: z.string().nullish(),
  /** Reasoning fragment; only reasoning-tier models emit it. */
  reasoning_content: z.string().nullish(),
})

export type DeepSeekStreamDelta = z.infer<typeof DeepSeekStreamDeltaSchema>

export const DeepSeekStreamChoiceSchema = z.object({
  index: z.number().int().nonnegative(),
  delta: DeepSeekStreamDeltaSchema,
  finish_reason: FinishReasonSchema.nullish(),
  logprobs: z.unknown().nullish(),
})

export type DeepSeekStreamChoice = z.infer<typeof DeepSeekStreamChoiceSchema>

/**
 * A single parsed `data:` line. The final chunk (only present when
 * `stream_options.include_usage` is true) has `choices: []` and a populated
 * `usage`; every other chunk carries `usage: null`.
 */
export const DeepSeekStreamChunkSchema = z.object({
  id: z.string(),
  object: z.literal('chat.completion.chunk'),
  created: z.number().int(),
  model: CanonicalModelIdSchema,
  system_fingerprint: z.string().nullish(),
  choices: z.array(DeepSeekStreamChoiceSchema),
  usage: DeepSeekUsageSchema.nullish(),
})

export type DeepSeekStreamChunk = z.infer<typeof DeepSeekStreamChunkSchema>

/* -------------------------------------------------------------------------- *
 * 6. Callbacks + aggregated result
 * -------------------------------------------------------------------------- */

/**
 * Per-channel streaming handlers. Reasoning and answer text are never
 * interleaved into one stream, so a UI can render the thinking trace in its own
 * pane while the answer streams into the editor.
 */
export interface StreamCallbacks {
  onReasoningDelta?: (delta: string) => void
  onContentDelta?: (delta: string) => void
  onUsage?: (usage: DeepSeekUsage) => void
  /** Terminal success/abort callback — fires exactly once, never after `onError`. */
  onFinish?: (result: StreamResult) => void
  /**
   * Alias of `onFinish` (same dispatch point, same single call). Both are fired
   * from one place inside `DeepSeekClient.stream()` so a consumer can use either
   * name without risking a double invocation.
   */
  onDone?: (result: StreamResult) => void
  onError?: (error: unknown) => void
}

/** What a completed stream yields: two separate strings, never one merged blob. */
export interface StreamResult {
  id: string
  model: CanonicalModelId
  /** Concatenation of every `reasoning_content` delta. */
  reasoning: string
  /** Concatenation of every `content` delta. */
  content: string
  finishReason: FinishReason | null
  usage?: DeepSeekUsage
  /**
   * Priced `usage`, attached as soon as the terminal usage chunk arrives.
   *
   * Absent when the stream stopped before that chunk (abort, dropped connection,
   * malformed chunk): there is no usage to price, and a zero-cost record would
   * claim the call was free. `DeepSeekCompletion` narrows this to required.
   */
  cost?: CostBreakdown
}


/* -------------------------------------------------------------------------- *
 * 7. Errors
 * -------------------------------------------------------------------------- */

export const DeepSeekErrorPayloadSchema = z.object({
  error: z.object({
    message: z.string(),
    type: z.string().nullish(),
    param: z.string().nullish(),
    code: z.string().nullish(),
  }),
})

export type DeepSeekErrorPayload = z.infer<typeof DeepSeekErrorPayloadSchema>

