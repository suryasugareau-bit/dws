/**
 * Projects repository (Phase 2) — the top of the manuscript tree.
 *
 * One function per operation, each taking the database as an optional last argument: the
 * same test seam `project-ai-settings.ts` uses (`createDwsDatabase('dws-projects-1')`),
 * never a production knob. App code imports `db` and passes nothing.
 *
 * The contract all three manuscript repositories share:
 *
 *  - **create** stamps `id` (`crypto.randomUUID()`) and the timestamps; a caller never
 *    supplies them. Creation uses `add()`, not `put()`: an id collision is impossible
 *    with a v4 UUID, but if it ever happened, failing is better than silently
 *    overwriting somebody's book.
 *  - **get** resolves to `null` for an unknown id. Unlike the settings reader it does
 *    *not* swallow storage failures: a writer shown an empty project list must not be
 *    told "you have no books" when the truth is "IndexedDB is blocked". `null` means
 *    absent; a rejection means broken, and the two must stay distinguishable.
 *  - **update** merges a patch, refuses to move `id`/`createdAt`, re-stamps
 *    `updatedAt`, and resolves to `null` for an unknown id.
 *  - **delete** is idempotent and cascades, so a deleted book leaves no chapters, scenes,
 *    compendium entries or AI overrides behind — all inside one transaction.
 */
import { db as defaultDb, type DwsDatabase } from '../db'
import type { Project } from '../types'

import { newId, normalizeText, pruneUndefined } from './support'

/** Shown instead of an empty heading, so a project is never invisible in a list. */
export const UNTITLED_PROJECT_TITLE = 'Untitled project'

/** What a caller supplies on creation; everything else is stamped by {@link createProject}. */
export interface NewProjectInput {
  title?: string
  description?: string
}

/**
 * Fields a caller may change later.
 *
 * `id` and `createdAt` are deliberately absent: an id is what scenes point at, and a
 * creation date that can be edited is not a creation date.
 */
export type ProjectPatch = Partial<Pick<Project, 'title' | 'description'>>

/**
 * Creates a book and returns the stored record.
 *
 * A blank or missing `title` becomes {@link UNTITLED_PROJECT_TITLE} rather than an
 * invisible row — "create, then name it" is the flow every new-document screen uses.
 */
export async function createProject(
  input: NewProjectInput = {},
  database: DwsDatabase = defaultDb,
): Promise<Project> {
  const now = Date.now()

  const project: Project = {
    id: newId(),
    title: normalizeText(input.title, UNTITLED_PROJECT_TITLE),
    description: normalizeText(input.description, ''),
    createdAt: now,
    updatedAt: now,
  }

  await database.projects.add(project)

  return project
}

/** One book, or `null` when the id is unknown or blank. */
export async function getProject(
  id: string,
  database: DwsDatabase = defaultDb,
): Promise<Project | null> {
  const key = id.trim()
  if (key === '') return null

  return (await database.projects.get(key)) ?? null
}

/**
 * Applies a patch and re-stamps `updatedAt`.
 *
 * Read-modify-write inside one transaction, so two tabs renaming the same project cannot
 * interleave into a half-merged row. The record is rebuilt field by field rather than
 * spread — a patch is `Partial<…>` at compile time, but an object literal forged past the
 * type must still not be able to move `id` or `createdAt`.
 *
 * A blank title keeps the existing one (a rename to nothing is almost always an empty form
 * field, not an intent), while a blank description clears it — an empty blurb is a legal,
 * visible choice.
 */
export async function updateProject(
  id: string,
  patch: ProjectPatch,
  database: DwsDatabase = defaultDb,
): Promise<Project | null> {
  const key = id.trim()
  if (key === '') return null

  return database.transaction('rw', database.projects, async () => {
    const existing = await database.projects.get(key)
    if (existing === undefined) return null

    const changes = pruneUndefined(patch)

    const next: Project = {
      id: existing.id,
      title: normalizeText(changes.title, existing.title),
      description:
        changes.description === undefined ? existing.description : changes.description.trim(),
      createdAt: existing.createdAt,
      updatedAt: Date.now(),
    }

    await database.projects.put(next)

    return next
  })
}

/**
 * Deletes a book **and everything that belongs to it**.
 *
 * Chapters, scenes, compendium entries and the project's AI overrides all go in the same
 * transaction as the project row itself: IndexedDB has no foreign keys, so a cascade left
 * to the caller is a cascade that will eventually be forgotten, and orphans would then
 * resurface attached to a project id that no longer exists. Idempotent — deleting an
 * unknown or blank id is a no-op.
 *
 * Scenes are removed *before* chapters purely so a failure mid-way through a partially
 * ordered store cannot leave a scene whose chapter is already gone.
 */
export async function deleteProject(
  id: string,
  database: DwsDatabase = defaultDb,
): Promise<void> {
  const key = id.trim()
  if (key === '') return

  await database.transaction(
    'rw',
    [
      database.projects,
      database.chapters,
      database.scenes,
      database.compendium,
      database.projectAiSettings,
    ],
    async () => {
      await database.scenes.where('projectId').equals(key).delete()
      await database.chapters.where('projectId').equals(key).delete()
      await database.compendium.where('projectId').equals(key).delete()
      await database.projectAiSettings.delete(key)
      await database.projects.delete(key)
    },
  )
}

/**
 * Every book, most recently updated first — the order a project switcher wants.
 *
 * Ties break on `createdAt` and then `title` so the list cannot reshuffle between two
 * reads that happen in the same millisecond.
 */
export async function listAllProjects(
  database: DwsDatabase = defaultDb,
): Promise<Project[]> {
  const projects = await database.projects.toArray()

  return projects.sort(
    (a, b) =>
      b.updatedAt - a.updatedAt ||
      b.createdAt - a.createdAt ||
      a.title.localeCompare(b.title),
  )
}
