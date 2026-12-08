/**
 * Internal helpers shared by the manuscript repositories (Phase 2).
 *
 * Not a public surface — `./projects.repo.ts`, `./chapters.repo.ts` and
 * `./scenes.repo.ts` are the API. They live in one module so that "what does a blank
 * title become?" and "what is a legal `order`?" have exactly one answer in the codebase
 * instead of three copies that can drift apart.
 */

/**
 * A fresh entity id.
 *
 * `crypto.randomUUID()` and nothing else: it is the platform RNG (no `Math.random()`
 * fallback, which would weaken ids exactly when a browser is odd), it needs no server
 * round trip, and a v4 UUID cannot collide with an id an importer carries over from the
 * legacy `Projects/*.json` files. Available in every secure context — https, and
 * `http://localhost`, which is how this app is served in development.
 */
export function newId(): string {
  return crypto.randomUUID()
}

/**
 * Trims a short text field and substitutes `fallback` when nothing is left.
 *
 * Used for titles (`fallback` is the "Untitled …" placeholder) and for summaries and
 * descriptions (`fallback` is `''`). Never used for `Scene.content`: prose keeps its
 * indentation and trailing newlines, because those are the writer's formatting, not
 * noise. Applying this to a *patch* means "a blank title is not a rename" — the caller
 * keeps the old one.
 */
export function normalizeText(value: string | undefined, fallback: string): string {
  if (value === undefined) return fallback
  const trimmed = value.trim()
  return trimmed === '' ? fallback : trimmed
}

/**
 * Drops keys whose value is `undefined` from a patch.
 *
 * An explicit `undefined` has to mean "leave this field alone", not "delete it": a form
 * that spreads every field into its patch would otherwise wipe `order`, which removes
 * the row from the compound index and therefore from every ordered read.
 */
export function pruneUndefined<T extends object>(patch: T): T {
  const defined = Object.entries(patch).filter(([, value]) => value !== undefined)
  return Object.fromEntries(defined) as T
}

/**
 * Validates the position of a chapter inside its project, or of a scene inside its
 * chapter.
 *
 * Finite and non-negative — fractions are accepted on purpose, so a future drag-and-drop
 * "insert between these two" can write a midpoint instead of renumbering the chapter.
 * Gaps are legal; nothing renumbers behind the writer's back.
 */
export function normalizeOrder(order: number): number {
  if (!Number.isFinite(order) || order < 0) {
    throw new RangeError(`order must be a finite, non-negative number (received ${String(order)})`)
  }
  return order
}

/** Validates a cached word count: a whole number, never negative. */
export function normalizeWordCount(count: number): number {
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new RangeError(`wordCount must be a non-negative integer (received ${String(count)})`)
  }
  return count
}
