/**
 * Per-project AI overrides (Phase 1).
 *
 * The provider settings screen edits one *global* configuration (API key, base URL,
 * model, temperature, max tokens) and persists it to `localStorage`. A project may
 * want a different model or a tighter token ceiling without forking the whole
 * config — those three knobs are what this store holds, one row per project,
 * keyed by `projectId`.
 *
 * Precedence, highest first: **project row → global config → app defaults.** A
 * missing row means "inherit the global config", which is why `getProjectAiSettings`
 * resolves to `null` rather than a default-filled object: the caller decides what
 * inheriting means.
 *
 * Two things are deliberately **not** per project:
 *  - `apiKey` — a credential is a property of the browser, not of a story; copying
 *    it into every project row would multiply the places a secret can leak from;
 *  - `baseUrl` — one endpoint per install, so a proxy cannot be silently switched
 *    per project.
 *
 * Same safety rules as the config layer: **Zod on the way in and on the way out**, a
 * corrupt or hand-edited row is treated as *absent* instead of crashing the editor,
 * and nothing here logs. (The record holds no secret, but silence is the habit.)
 */
import { z } from 'zod'

import { clampMaxTokens } from '@/ai/prompt/model-limits'
import { CanonicalModelIdSchema, type CanonicalModelId } from '@/ai/types'

import { db as defaultDb, type DwsDatabase } from './db'

/** Longest project id we accept; real ids are UUIDs or slug-like keys. */
const MAX_PROJECT_ID_LENGTH = 128

/**
 * Zod contract for one persisted row.
 *
 * `projectId` is trimmed by the schema, so `' proj-1 '` and `'proj-1'` cannot become
 * two rows for the same project. `updatedAt` is epoch milliseconds — an integer, so
 * it sorts correctly as a number and survives JSON/IndexedDB unchanged.
 */
export const ProjectAiSettingsSchema = z.object({
  projectId: z.string().trim().min(1).max(MAX_PROJECT_ID_LENGTH),
  model: CanonicalModelIdSchema,
  temperature: z.number().min(0).max(2),
  maxTokens: z.number().int().min(1),
  updatedAt: z.number().int().nonnegative(),
})

/** One row as stored. */
export type ProjectAiSettings = z.infer<typeof ProjectAiSettingsSchema>

/** What a caller supplies — `updatedAt` is stamped by `saveProjectAiSettings`. */
export type ProjectAiSettingsInput = Omit<ProjectAiSettings, 'updatedAt'>

/** The project-scoped knobs, which is exactly what a project row overrides. */
export type ProjectAiOverrides = Pick<ProjectAiSettings, 'model' | 'temperature' | 'maxTokens'>

/** Narrows anything read back from IndexedDB to the stored shape. */
export function isProjectAiSettings(value: unknown): value is ProjectAiSettings {
  return ProjectAiSettingsSchema.safeParse(value).success
}

/**
 * Reads one project's overrides.
 *
 * Returns `null` for an unknown project **and** for a row that fails validation — the
 * two are indistinguishable to a caller by design, because both mean "fall back
 * to the global config". A storage-level failure (blocked or evicted IndexedDB)
 * resolves to `null` as well: a read must never be able to take a screen down.
 * Defaults are never written back here; a read must not create data.
 */
export async function getProjectAiSettings(
  projectId: string,
  database: DwsDatabase = defaultDb,
): Promise<ProjectAiSettings | null> {
  const key = projectId.trim()
  if (key === '') return null

  let row: unknown
  try {
    row = await database.projectAiSettings.get(key)
  } catch {
    // A blocked or broken IndexedDB (private mode, evicted origin, a closed handle)
    // must read as "no override" rather than crash the screen that asked: inheriting
    // the global config is always a legal state. Deliberately silent — there is
    // nothing actionable for the user here, and nothing sensitive to log.
    return null
  }

  const result = ProjectAiSettingsSchema.safeParse(row)
  if (!result.success) return null

  // Clamp on read as well as on write: a row written under a different model tier,
  // or hand-edited in DevTools, must never hand an over-limit ceiling to the client.
  return { ...result.data, maxTokens: clampMaxTokens(result.data.model, result.data.maxTokens) }
}

/**
 * Writes one project's overrides, replacing any existing row for that project.
 *
 * `put()` on the `projectId` primary key is what makes this an upsert: saving the
 * same project twice updates one row rather than appending a second. Invalid input
 * rejects with the `ZodError` from the schema instead of silently writing garbage —
 * callers pass either user-edited values or values already validated elsewhere, so a
 * failure here is a bug worth surfacing.
 */
export async function saveProjectAiSettings(
  input: ProjectAiSettingsInput,
  database: DwsDatabase = defaultDb,
): Promise<ProjectAiSettings> {
  const parsed = ProjectAiSettingsSchema.omit({ updatedAt: true }).parse(input)

  const record: ProjectAiSettings = {
    ...parsed,
    maxTokens: clampMaxTokens(parsed.model, parsed.maxTokens),
    updatedAt: Date.now(),
  }

  await database.projectAiSettings.put(record)

  return record
}

/**
 * Drops a project's row so the project inherits the global config again.
 *
 * Idempotent: clearing a project that has no row is a no-op, not an error.
 */
export async function clearProjectAiSettings(
  projectId: string,
  database: DwsDatabase = defaultDb,
): Promise<void> {
  const key = projectId.trim()
  if (key === '') return

  await database.projectAiSettings.delete(key)
}

/**
 * Every stored row, oldest change first — the read side a project switcher or an
 * export/import needs.
 */
export async function listProjectAiSettings(
  database: DwsDatabase = defaultDb,
): Promise<ProjectAiSettings[]> {
  const rows: unknown[] = await database.projectAiSettings.toArray()

  return rows
    .map((row) => ProjectAiSettingsSchema.safeParse(row))
    .filter((result) => result.success)
    .map((result) => result.data)
    .sort((a, b) => a.updatedAt - b.updatedAt)
}

/** Convenience for callers holding a full config: the knobs a project overrides. */
export function pickProjectAiOverrides(source: {
  model: CanonicalModelId
  temperature: number
  maxTokens: number
}): ProjectAiOverrides {
  return {
    model: source.model,
    temperature: source.temperature,
    maxTokens: source.maxTokens,
  }
}
