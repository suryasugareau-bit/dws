/**
 * Chapters repository (Phase 2).
 *
 * Same contract as `./projects.repo.ts` — stamped ids and timestamps, `null` for an
 * unknown id, patches that cannot touch `id`/`projectId`, idempotent cascading delete —
 * plus the one thing chapters own: **ordering inside a project**.
 *
 * Ordering rules, and why they are cheap:
 *
 *  - A new chapter is appended at `max(order) + 1` for its project, read back through the
 *    `[projectId+order]` index rather than by loading the chapters.
 *  - `listChaptersByProject()` scans that same index, so the result arrives already sorted
 *    and nothing sorts in JavaScript.
 *  - Reordering writes exactly one row: the caller puts the moved chapter's new `order`.
 *    Nothing renumbers siblings, and a gap (0, 1, 5) is a legal state, not a bug. `order`
 *    is a number rather than an array index for precisely this reason.
 *
 * Referential integrity is not checked on create: a project tree may be written in any
 * order (an importer can stream scenes before the project row), and the store is a
 * document store, not a relational one. The one place the tree is enforced is
 * `deleteProject()` / `deleteChapter()`, the operations that would otherwise leave
 * orphans behind.
 */
import Dexie from 'dexie'

import { db as defaultDb, type DwsDatabase } from '../db'
import type { Chapter } from '../types'

import { newId, normalizeOrder, normalizeText, pruneUndefined } from './support'

/** Shown instead of an empty heading, so a chapter is never an unclickable blank row. */
export const UNTITLED_CHAPTER_TITLE = 'Untitled chapter'

/** What a caller supplies on creation; `order` defaults to "append to the end". */
export interface NewChapterInput {
  projectId: string
  title?: string
  summary?: string
  /** Omit to append. Supplied when an importer must reproduce an existing order. */
  order?: number
}

/**
 * Fields a caller may change later.
 *
 * `projectId` is absent on purpose: moving a chapter to another book would silently
 * re-home every scene beneath it, so that is a migration, not a patch.
 */
export type ChapterPatch = Partial<Pick<Chapter, 'title' | 'summary' | 'order'>>

/**
 * The next free position in a project — `max(order) + 1`, or `0` for the first chapter.
 *
 * `Dexie.minKey` / `Dexie.maxKey` bound the compound range at both ends: `-Infinity` and
 * max-string are the range ends Dexie uses internally, so every key is included without
 * guessing at a number that is larger than any real `order`.
 */
async function nextChapterOrder(database: DwsDatabase, projectId: string): Promise<number> {
  const last = await database.chapters
    .where('[projectId+order]')
    .between([projectId, Dexie.minKey], [projectId, Dexie.maxKey])
    .last()

  return last === undefined ? 0 : last.order + 1
}

/**
 * Creates a chapter and returns the stored record.
 *
 * The order lookup and the insert share a transaction, so two tabs adding a chapter at
 * the same time get 4 and 5 rather than two rows at 4.
 */
export async function createChapter(
  input: NewChapterInput,
  database: DwsDatabase = defaultDb,
): Promise<Chapter> {
  const projectId = input.projectId.trim()
  if (projectId === '') {
    throw new TypeError('createChapter requires a non-empty projectId')
  }

  return database.transaction('rw', database.chapters, async () => {
    const order =
      input.order === undefined
        ? await nextChapterOrder(database, projectId)
        : normalizeOrder(input.order)

    const chapter: Chapter = {
      id: newId(),
      projectId,
      title: normalizeText(input.title, UNTITLED_CHAPTER_TITLE),
      summary: normalizeText(input.summary, ''),
      order,
    }

    await database.chapters.add(chapter)

    return chapter
  })
}

/**
 * One chapter, or `null` when the id is unknown or blank.
 *
 * A blank id is checked before the store is touched, and unknown returns `null` rather than
 * throwing: "absent" and "broken" are different answers, and only the second should reach a
 * caller as an error.
 */
export async function getChapter(
  id: string,
  database: DwsDatabase = defaultDb,
): Promise<Chapter | null> {
  const key = id.trim()
  if (key === '') return null

  return (await database.chapters.get(key)) ?? null
}

/**
 * Applies a patch and returns the stored record, or `null` for an unknown id.
 *
 * Rebuilt field by field so a patch forged past the type cannot move `id` or `projectId`
 * (which would re-home the chapters) — see `updateProject()`. A blank title keeps the
 * existing one; a blank summary clears it. `order` goes through `normalizeOrder()`, so
 * `NaN`, `-1` or `Infinity` fails loudly here instead of quietly removing the row from the
 * ordered index.
 */
export async function updateChapter(
  id: string,
  patch: ChapterPatch,
  database: DwsDatabase = defaultDb,
): Promise<Chapter | null> {
  const key = id.trim()
  if (key === '') return null

  return database.transaction('rw', database.chapters, async () => {
    const existing = await database.chapters.get(key)
    if (existing === undefined) return null

    const changes = pruneUndefined(patch)

    const next: Chapter = {
      id: existing.id,
      projectId: existing.projectId,
      title: normalizeText(changes.title, existing.title),
      summary: changes.summary === undefined ? existing.summary : changes.summary.trim(),
      order: changes.order === undefined ? existing.order : normalizeOrder(changes.order),
    }

    await database.chapters.put(next)

    return next
  })
}

/**
 * Deletes a chapter **and its scenes**, in one transaction.
 *
 * Scenes are reachable only through `chapterId`; leaving them behind would make them
 * invisible (no chapter lists them) while still counting towards the project's word
 * total. Sibling `order` values are not compacted — that keeps this a
 * one-chapter-and-its-scenes operation instead of a project-wide rewrite.
 *
 * Idempotent: deleting an unknown or blank id is a no-op.
 */
export async function deleteChapter(
  id: string,
  database: DwsDatabase = defaultDb,
): Promise<void> {
  const key = id.trim()
  if (key === '') return

  await database.transaction('rw', [database.chapters, database.scenes], async () => {
    await database.scenes.where('chapterId').equals(key).delete()
    await database.chapters.delete(key)
  })
}

/**
 * A project's chapters, in reading order.
 *
 * Served straight off the `[projectId+order]` compound index — the range is
 * `[projectId, -∞] … [projectId, +∞]` — so the store hands the rows back sorted and this
 * function never sorts. Blank id: `[]`, without touching the store.
 */
export async function listChaptersByProject(
  projectId: string,
  database: DwsDatabase = defaultDb,
): Promise<Chapter[]> {
  const key = projectId.trim()
  if (key === '') return []

  return database.chapters
    .where('[projectId+order]')
    .between([key, Dexie.minKey], [key, Dexie.maxKey])
    .toArray()
}
