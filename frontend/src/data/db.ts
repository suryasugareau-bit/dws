/**
 * The DWS IndexedDB database (Phase 1).
 *
 * One database — `dws` — opened lazily by Dexie on first access, so importing this
 * module from a store or a component costs nothing until a query actually runs.
 *
 * A `Dexie & { … }` type alias plus a factory, rather than the usual
 * `class DwsDatabase extends Dexie`, because every data test needs its own isolated
 * database: `createDwsDatabase('dws-test-1')` gives a fresh, independent instance
 * against `fake-indexeddb`, while `db` is the single app-wide instance. A class
 * would have made the name a constructor detail instead of a test seam.
 *
 * **Versioning policy.** `DATABASE_VERSION` is the schema generation and the
 * `.stores({ … })` string below is the schema itself: the key path of every table.
 * Never reinterpret an existing store in place — bump the version and add an
 * `.upgrade()` block. `DATA_MODEL.md` (repository root) is the human-readable mirror
 * of this file; the two must be edited together.
 *
 * The record contract lives with its accessors (`./project-ai-settings.ts`); this
 * module only wires it into a table. That import is **type-only**, and
 * `project-ai-settings.ts` imports the `db` value back, so
 * `verbatimModuleSyntax` erases one of the two directions and there is no runtime
 * cycle.
 */
import Dexie, { type EntityTable } from 'dexie'

import type { ProjectAiSettings } from './project-ai-settings'

/** Database name in IndexedDB (visible in DevTools → Application → IndexedDB). */
export const DATABASE_NAME = 'dws'

/** Schema generation — bump together with an `.upgrade()` and with `DATA_MODEL.md`. */
export const DATABASE_VERSION = 1

/** Object store holding one row of per-project AI overrides, keyed by `projectId`. */
export const PROJECT_AI_SETTINGS_STORE = 'projectAiSettings'

/** The `dws` database: one typed table per store in the version below. */
export type DwsDatabase = Dexie & {
  projectAiSettings: EntityTable<ProjectAiSettings, 'projectId'>
}

/**
 * Builds a `dws` database instance without opening it.
 *
 * @param name Override for tests only — production always uses `DATABASE_NAME`.
 */
export function createDwsDatabase(name: string = DATABASE_NAME): DwsDatabase {
  const database = new Dexie(name) as DwsDatabase

  database.version(DATABASE_VERSION).stores({
    // Primary key `projectId` (string, supplied by the caller — never auto-increment),
    // so a second save for the same project overwrites the row instead of adding one.
    [PROJECT_AI_SETTINGS_STORE]: 'projectId',
  })

  return database
}

/** The app-wide instance. Import this; never construct your own outside tests. */
export const db: DwsDatabase = createDwsDatabase()
