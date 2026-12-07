/**
 * Shape of the provider configuration the settings screen edits and persists
 * (Phase 1).
 *
 * DeepSeek is the only backend, so the model field is locked to
 * `CanonicalModelId` — the two canonical IDs `deepseek-flash` and
 * `deepseek-v4-pro`. The legacy aliases (`deepseek-chat`, `deepseek-reasoner`)
 * are forbidden by `.clinerules` and are rejected by `ProviderConfigSchema`, so a
 * stale or hand-edited record can never smuggle one back in.
 *
 * Two deliberate choices:
 *  - **A blank `apiKey` is legal.** "Not configured yet" is a real state: the user
 *    can set a base URL and a model first and paste the key later. A blank key is
 *    surfaced as a *warning* (see `validateProviderConfig`), not a save-blocking
 *    error; the DeepSeek client is what refuses to send a request without one.
 *  - **The key never leaves this object unredacted.** Nothing in DWS may log a
 *    `ProviderConfig` directly — `describeProviderConfig()` returns a
 *    log-safe copy with the key masked down to its last four characters.
 */
import { z } from 'zod'

import { DEFAULT_BASE_URL, DEFAULT_MODEL } from '@/ai/deepseek-client'
import { getModelLimits } from '@/ai/prompt/model-limits'
import { CANONICAL_MODEL_IDS, CanonicalModelIdSchema, type CanonicalModelId } from '@/ai/types'

/** DeepSeek accepts `temperature` in `[0, 2]`; 2 is deliberately creative. */
export const MIN_TEMPERATURE = 0
export const MAX_TEMPERATURE = 2
export const DEFAULT_TEMPERATURE = 1

/** Sensible ceiling for interactive writing; the model allows far more. */
export const DEFAULT_MAX_TOKENS = 4096

/** Upper bounds for pasted values, purely to keep the record tidy. */
const MAX_API_KEY_LENGTH = 512
const MAX_BASE_URL_LENGTH = 2048

/** Zod contract for one persisted provider configuration. */
export const ProviderConfigSchema = z.object({
  apiKey: z.string().max(MAX_API_KEY_LENGTH),
  baseUrl: z.string().url().max(MAX_BASE_URL_LENGTH),
  model: CanonicalModelIdSchema,
  temperature: z.number().min(MIN_TEMPERATURE).max(MAX_TEMPERATURE),
  maxTokens: z.number().int().min(1),
})

export type ProviderConfig = z.infer<typeof ProviderConfigSchema>

/** What the settings screen starts from on a fresh browser profile. */
export const DEFAULT_PROVIDER_CONFIG: ProviderConfig = {
  apiKey: '',
  baseUrl: DEFAULT_BASE_URL,
  model: DEFAULT_MODEL,
  temperature: DEFAULT_TEMPERATURE,
  maxTokens: DEFAULT_MAX_TOKENS,
}

/** Dropdown entry — `value` is always a canonical ID. */
export interface ProviderModelOption {
  value: CanonicalModelId
  label: string
  hint: string
}

const MODEL_HINTS: Record<CanonicalModelId, string> = {
  'deepseek-flash': 'Fast, cheap default tier',
  'deepseek-v4-pro': 'Slower, stronger reasoning tier',
}

/** The only models the UI may offer, derived from `CANONICAL_MODEL_IDS`. */
export const PROVIDER_MODEL_OPTIONS: ReadonlyArray<ProviderModelOption> = CANONICAL_MODEL_IDS.map(
  (value) => ({ value, label: value, hint: MODEL_HINTS[value] }),
)

/* -------------------------------------------------------------------------- *
 * Validation
 * -------------------------------------------------------------------------- */

/** Field-keyed, user-facing validation messages (`undefined` = field is fine). */
export interface ProviderConfigErrors {
  apiKey?: string
  baseUrl?: string
  model?: string
  temperature?: string
  maxTokens?: string
}

export interface ProviderConfigValidation {
  /** `false` when any field error is present — the save button must not persist. */
  valid: boolean
  errors: ProviderConfigErrors
  /** Non-blocking notes (currently: "no API key yet"). */
  warnings: string[]
}

/** Outcome of the last save attempt; `saved` drives the "Saved." confirmation. */
export type ProviderConfigStatus = 'idle' | 'saved'

/** Field-by-field comparison, used to decide whether the draft is dirty. */
export function providerConfigsEqual(a: ProviderConfig, b: ProviderConfig): boolean {
  return (
    a.apiKey === b.apiKey &&
    a.baseUrl === b.baseUrl &&
    a.model === b.model &&
    a.temperature === b.temperature &&
    a.maxTokens === b.maxTokens
  )
}

/** Explains why `raw` is not a usable base URL, or `undefined` when it is. */
function describeBaseUrlProblem(raw: string): string | undefined {
  const trimmed = raw.trim()

  if (trimmed === '') return 'Base URL is required.'
  if (trimmed.length > MAX_BASE_URL_LENGTH) return 'Base URL is unreasonably long.'

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return 'Base URL must be absolute, e.g. https://api.deepseek.com/v1'
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return 'Base URL must start with http:// or https://'
  }

  return undefined
}

/**
 * Validates a draft config field by field.
 *
 * Unlike `ProviderConfigSchema` (which rejects a whole record when one field is
 * off) this reports every problem at once, because the form annotates each
 * input. The two agree on what is legal.
 */
export function validateProviderConfig(config: ProviderConfig): ProviderConfigValidation {
  const errors: ProviderConfigErrors = {}
  const warnings: string[] = []

  if (config.apiKey.trim() === '') {
    warnings.push('No API key saved yet — requests will fail until you add one.')
  } else if (config.apiKey.length > MAX_API_KEY_LENGTH) {
    errors.apiKey = 'That API key is longer than any real key — check what you pasted.'
  }

  const baseUrlProblem = describeBaseUrlProblem(config.baseUrl)
  if (baseUrlProblem !== undefined) errors.baseUrl = baseUrlProblem

  if (!(CANONICAL_MODEL_IDS as ReadonlyArray<string>).includes(config.model)) {
    errors.model = `Model must be one of: ${CANONICAL_MODEL_IDS.join(', ')}`
  }

  if (
    !Number.isFinite(config.temperature) ||
    config.temperature < MIN_TEMPERATURE ||
    config.temperature > MAX_TEMPERATURE
  ) {
    errors.temperature = `Temperature must be between ${MIN_TEMPERATURE} and ${MAX_TEMPERATURE}.`
  }

  const { maxOutputTokens } = getModelLimits(config.model)
  if (
    !Number.isInteger(config.maxTokens) ||
    config.maxTokens < 1 ||
    config.maxTokens > maxOutputTokens
  ) {
    errors.maxTokens = `Max tokens must be a whole number between 1 and ${maxOutputTokens}.`
  }

  return { valid: Object.keys(errors).length === 0, errors, warnings }
}

/* -------------------------------------------------------------------------- *
 * Redaction — the only sanctioned way to put a key in debug output
 * -------------------------------------------------------------------------- */

/** Mask shown in place of a secret; only the last four characters may follow. */
export const REDACTED_KEY_PLACEHOLDER = '••••'

/**
 * Masks an API key for display or logging.
 *
 * Only the last four characters survive, and short values keep nothing: a
 * 4-character tail of an 8-character string is half the secret.
 */
export function redactApiKey(apiKey: string): string {
  const trimmed = apiKey.trim()

  if (trimmed === '') return '(no key)'
  if (trimmed.length < 12) return REDACTED_KEY_PLACEHOLDER

  return `${REDACTED_KEY_PLACEHOLDER}${trimmed.slice(-4)}`
}

/** Prefix a masked key keeps, so it is still recognisable as a DeepSeek key. */
export const MASKED_KEY_PREFIX = 'sk-…'

/**
 * Display mask for a key: `sk-…last4`.
 *
 * The dev harness shows *which* key is in play without printing it. The rule is
 * deliberately the same as `redactApiKey()`'s — only the last four characters
 * survive, and anything too short to be a real key keeps none of them — and the
 * two differ only in the shape of the mask (`••••abcd` vs `sk-…abcd`).
 */
export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim()

  if (trimmed === '') return '(no key)'
  if (trimmed.length < 12) return MASKED_KEY_PREFIX

  return `${MASKED_KEY_PREFIX}${trimmed.slice(-4)}`
}

/**
 * A log-safe view of the config: every field as-is except `apiKey`, which is
 * redacted. Use this — never the raw object — in `console.*`, error reporters or
 * bug-report dumps.
 */
export function describeProviderConfig(
  config: ProviderConfig,
): Record<keyof ProviderConfig, string | number> {
  return {
    apiKey: redactApiKey(config.apiKey),
    baseUrl: config.baseUrl,
    model: config.model,
    temperature: config.temperature,
    maxTokens: config.maxTokens,
  }
}
