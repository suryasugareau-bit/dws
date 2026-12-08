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
 * **Versioning policy.** `DATABASE_VERSION` is the schema generation and each
 * `.stores({ … })` string below is the schema itself: the key path of every table at that
 * generation. Never reinterpret an existing store in place — bump the version and add an
 * `.upgrade()` block. `DATA_MODEL.md` (repository root) is the human-readable mirror
 * of this file; the two must be edited together.
 *
 * **What v2 adds.** The Phase 2 manuscript stores — `projects`, `chapters`, `scenes`,
 * `compendium` — plus the compound indexes that make ordered reads a range scan instead
 * of a full sort (`[projectId+order]`, `[chapterId+order]`, `[projectId+name]`).
 * `projectAiSettings` is untouched: same key path, same records, and the `.upgrade()`
 * block below re-writes every row so that "carried over" is something the upgrade proves
 * rather than something we assume (see the comment there).
 *
 * The record contracts live beside their accessors (`./project-ai-settings.ts` for the
 * settings row, `./types.ts` for the manuscript) ; this module only wires them into
 * tables. Both imports are **type-only**, so `verbatimModuleSyntax` erases them and no
 * runtime cycle can form.
 */
import Dexie, { type EntityTable } from 'dexie'

import type { ProjectAiSettings } from './project-ai-settings'
import type { Chapter, CompendiumEntry, Project, Scene } from './types'

/** Database name in IndexedDB (visible in DevTools → Application → IndexedDB). */
export const DATABASE_NAME = 'dws'

/** Schema generation — bump together with an `.upgrade()` and with `DATA_MODEL.md`. */
export const DATABASE_VERSION = 2

/** Object store holding one row of per-project AI overrides, keyed by `projectId`. */
export const PROJECT_AI_SETTINGS_STORE = 'projectAiSettings'

/** Object store holding one row per book, keyed by `id`. */
export const PROJECTS_STORE = 'projects'

/** Object store holding one row per chapter, keyed by `id`. */
export const CHAPTERS_STORE = 'chapters'

/** Object store holding one row per scene, keyed by `id`. */
export const SCENES_STORE = 'scenes'

/** Object store holding one row per compendium record, keyed by `id`. */
export const COMPENDIUM_STORE = 'compendium'

/** The `dws` database: one typed table per store in the version below. */
export type DwsDatabase = Dexie & {
  projectAiSettings: EntityTable<ProjectAiSettings, 'projectId'>
  projects: EntityTable<Project, 'id'>
  chapters: EntityTable<Chapter, 'id'>
  scenes: EntityTable<Scene, 'id'>
  compendium: EntityTable<CompendiumEntry, 'id'>
}

/**
 * Builds a `dws` database instance without opening it.
 *
 * @param name Override for tests only — production always uses `DATABASE_NAME`.
 */
export function createDwsDatabase(name: string = DATABASE_NAME): DwsDatabase {
  const database = new Dexie(name) as DwsDatabase

  // v1 — Phase 1, still declared verbatim. Dexie replays the chain from 1 upwards, so an
  // existing install upgrades from here and a fresh install simply creates v2's stores.
  database.version(1).stores({
    // Primary key `projectId` (string, supplied by the caller — never auto-increment),
    // so a second save for the same project overwrites the row instead of adding one.
    [PROJECT_AI_SETTINGS_STORE]: 'projectId',
  })

  database
    .version(DATABASE_VERSION)
    .stores({
      // One row per book. `updatedAt` is indexed so a switcher can open on the most
      // recently edited project without reading every row; `title` is indexed for the
      // sort the list uses and for a future prefix search.
      [PROJECTS_STORE]: 'id, title, updatedAt',

      // `projectId` answers "the chapters of this book"; the compound index makes the
      // same query come back already ordered by `order`, so no caller sorts by hand.
      [CHAPTERS_STORE]: 'id, projectId, [projectId+order]',

      // `projectId` answers "every scene of this book" (word counts, exports);
      // `chapterId` narrows to one chapter; the compound index is the reading order.
      [SCENES_STORE]: 'id, projectId, chapterId, [chapterId+order]',

      // `type` splits the compendium into its tabs, `[projectId+name]` is the
      // "which character is called Mira?" lookup. Both are prefix scans, not filters.
      [COMPENDIUM_STORE]: 'id, projectId, type, [projectId+name]',

      // Unchanged since v1 — same key path, no reindexing.
      [PROJECT_AI_SETTINGS_STORE]: 'projectId',
    })
    .upgrade(async (transaction) => {
      // `projectAiSettings` is the one store that already holds a writer's data, and its
      // schema string did not change, so Dexie would carry the rows over by itself. The
      // re-write below is deliberate belt-and-braces: it is idempotent (same key, same
      // values), it turns "we assume inheritance" into "the upgrade read every row back
      // and wrote it again", and it is the place a future v3 would transform the record
      // instead of merely touching it.
      const settings = transaction.table<ProjectAiSettings>(PROJECT_AI_SETTINGS_STORE)
      const rows = await settings.toArray()
      if (rows.length > 0) await settings.bulkPut(rows)
    })

  return database
}

/** The app-wide instance. Import this; never construct your own outside tests. */
export const db: DwsDatabase = createDwsDatabase()

