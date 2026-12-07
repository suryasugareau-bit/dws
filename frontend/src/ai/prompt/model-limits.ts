/**
 * Token limits for the two canonical DeepSeek models (Phase 1).
 *
 * Both tiers currently publish the same window, but the app must never hard-code
 * that assumption at the call site: prompt assembly asks this table how much room
 * it has, so a future tier with a smaller window cannot silently overflow. Limits
 * are in **tokens** — never derive them from a character or word count.
 */
import type { CanonicalModelId } from '../types'

export interface ModelLimits {
  /** Prompt tokens + completion tokens one request may reference. */
  contextWindow: number
  /** Ceiling for `max_tokens` on a single completion. */
  maxOutputTokens: number
}

/** Published limits per canonical model — 1 048 576 context / 393 216 output for both. */
export const MODEL_LIMITS: Record<CanonicalModelId, ModelLimits> = {
  'deepseek-flash': { contextWindow: 1_048_576, maxOutputTokens: 393_216 },
  'deepseek-v4-pro': { contextWindow: 1_048_576, maxOutputTokens: 393_216 },
}

/** Limits for one canonical model. */
export function getModelLimits(model: CanonicalModelId): ModelLimits {
  return MODEL_LIMITS[model]
}

/**
 * Safest legal `max_tokens` for a request.
 *
 * Absent a request the ceiling is used (let the model decide how much to write);
 * a request above the ceiling is clamped, and a fractional or non-positive one is
 * normalised to at least 1 so the API never sees `0` or `393216.5`.
 */
export function clampMaxTokens(model: CanonicalModelId, requested?: number): number {
  const { maxOutputTokens } = MODEL_LIMITS[model]

  if (requested === undefined) return maxOutputTokens
  if (!Number.isFinite(requested)) return maxOutputTokens

  return Math.min(Math.max(Math.floor(requested), 1), maxOutputTokens)
}

/** Whether a prompt of `promptTokens` still fits the model's window. */
export function fitsInContext(model: CanonicalModelId, promptTokens: number): boolean {
  return promptTokens >= 0 && promptTokens <= MODEL_LIMITS[model].contextWindow
}
