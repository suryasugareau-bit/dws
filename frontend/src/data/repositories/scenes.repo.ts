/**
 * Scenes repository (Phase 2) — the unit the editor opens, autosaves and the AI rewrites.
 *
 * Same contract as `./projects.repo.ts` and `./chapters.repo.ts` (stamped ids and
 * timestamps, `null` for an unknown id, idempotent delete), plus the two things only a
 * scene has: **a body** and the **cached word count derived from it**.
 *
 * The word-count rule is the one piece of real logic here:
 *
 *  - `createScene()` computes `wordCount` from `content` via {@link countWords}.
 *  - `updateScene()` recomputes it when the patch carries `content`, keeps the stored
 *    value when it does not (renaming a scene must not touch its length), and accepts an
 *    explicit `wordCount` from a caller that counts better than we do — a CJK-aware
 *    counter, an editor that knows a "word" is not a whitespace run.
 *  - The count is never required from a caller and never parsed out of the DOM: the
 *    outline and the session statistics read it for a whole book without loading bodies.
 *
 * A scene also carries `reasoningLog` — the traces the writer chose to keep from
 * `deepseek-v4-pro` runs. It is plain, unindexed data: {@link normalizeReasoningLog} is the
 * only rule it has, and it exists so that a row written before the field existed reads as
 * `[]` instead of `undefined` (see {@link updateScene}).
 */
import Dexie from 'dexie'

import { db as defaultDb, type DwsDatabase } from '../db'
import type { Scene } from '../types'

import {
  newId,
  normalizeOrder,
  normalizeText,
  normalizeWordCount,
  pruneUndefined,
} from './support'

/** Shown instead of an empty heading, so a scene is never an unclickable blank row. */
export const UNTITLED_SCENE_TITLE = 'Untitled scene'

/** What a caller supplies on creation; `order` defaults to "append to the end". */
export interface NewSceneInput {
  projectId: string
  chapterId: string
  title?: string
  content?: string
  /** Tracing carried over by an importer. Omitted means "this scene has no kept traces". */
  reasoningLog?: string[]
  /** Omit to append. Supplied when an importer must reproduce an existing order. */
  order?: number
}

/**
 * Fields a caller may change later.
 *
 * `projectId` and `chapterId` are absent on purpose: moving a scene between books or
 * chapters changes what the prompt assembler sends, so it is an explicit move operation,
 * not a side effect of a text patch.
 */
export type ScenePatch = Partial<
  Pick<Scene, 'title' | 'content' | 'order' | 'wordCount' | 'reasoningLog'>
>

/**
 * Whitespace-delimited word count.
 *
 * Deliberately dumb and predictable — one "word" is one run of non-whitespace — because
 * a cleverer rule (hyphens, Markdown syntax, CJK segmentation) would have to be explained
 * to the writer when the number in the outline failed to match their editor. A caller
 * with a better counter passes `wordCount` explicitly to `updateScene()`.
 */
export function countWords(content: string): number {
  const trimmed = content.trim()
  return trimmed === '' ? 0 : trimmed.split(/\s+/).length
}

/**
 * Coerces a stored or incoming reasoning log into `string[]`.
 *
 * Three jobs, all of them about never trusting the value:
 *
 *  - **Rows written before the field existed** read as `[]`. The field is unindexed, so Dexie
 *    never had to know about it and no schema version bump was needed — but every `Scene` put
 *    back on disk by {@link updateScene} must carry an array, or the next reader has to defend
 *    against `undefined` instead.
 *  - **A patch forged past the type** cannot put a non-string into the log, and an entry that
 *    is only whitespace is dropped: a stream that emitted nothing has nothing worth keeping.
 *  - **Order is preserved** and entries are stored untrimmed, because a trace's leading
 *    indentation and blank lines are part of how it reads.
 */
export function normalizeReasoningLog(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '')
}

/** The next free position inside a chapter — `max(order) + 1`, or `0` for the first scene. */
async function nextSceneOrder(database: DwsDatabase, chapterId: string): Promise<number> {
  const last = await database.scenes
    .where('[chapterId+order]')
    .between([chapterId, Dexie.minKey], [chapterId, Dexie.maxKey])
    .last()

  return last === undefined ? 0 : last.order + 1
}

/**
 * Creates a scene and returns the stored record.
 *
 * `content` is stored verbatim — no trimming, no newline normalization: leading
 * indentation and trailing blank lines are the writer's formatting. The order lookup and
 * the insert share a transaction, so concurrent appends cannot land on the same position.
 */
export async function createScene(
  input: NewSceneInput,
  database: DwsDatabase = defaultDb,
): Promise<Scene> {
  const projectId = input.projectId.trim()
  const chapterId = input.chapterId.trim()

  if (projectId === '') {
    throw new TypeError('createScene requires a non-empty projectId')
  }
  if (chapterId === '') {
    throw new TypeError('createScene requires a non-empty chapterId')
  }

  const content = input.content ?? ''

  return database.transaction('rw', database.scenes, async () => {
    const order =
      input.order === undefined
        ? await nextSceneOrder(database, chapterId)
        : normalizeOrder(input.order)

    const scene: Scene = {
      id: newId(),
      projectId,
      chapterId,
      title: normalizeText(input.title, UNTITLED_SCENE_TITLE),
      content,
      order,
      wordCount: countWords(content),
      reasoningLog: normalizeReasoningLog(input.reasoningLog),
      updatedAt: Date.now(),
    }

    await database.scenes.add(scene)

    return scene
  })
}

/** One scene, or `null` when the id is unknown or blank. */
export async function getScene(
  id: string,
  database: DwsDatabase = defaultDb,
): Promise<Scene | null> {
  const key = id.trim()
  if (key === '') return null

  return (await database.scenes.get(key)) ?? null
}

/**
 * Applies a patch and returns the stored record, or `null` for an unknown id.
 *
 * `updatedAt` is re-stamped on every successful patch, including a title-only one, so
 * "recently edited" honestly means "touched". A blank title keeps the existing one.
 * `wordCount` is recalculated only when `content` changed; an explicit `wordCount` in the
 * patch always wins (see the module comment). `reasoningLog` is carried over unchanged when
 * the patch does not mention it — that is what keeps an autosaved sentence from wiping the
 * traces the writer chose to keep.
 *
 * The record is rebuilt field by field so a patch forged past the type cannot re-home the
 * scene by rewriting `projectId` or `chapterId` — see `updateProject()`.
 */
export async function updateScene(
  id: string,
  patch: ScenePatch,
  database: DwsDatabase = defaultDb,
): Promise<Scene | null> {
  const key = id.trim()
  if (key === '') return null

  return database.transaction('rw', database.scenes, async () => {
    const existing = await database.scenes.get(key)
    if (existing === undefined) return null

    const changes = pruneUndefined(patch)
    const content = changes.content === undefined ? existing.content : changes.content

    let wordCount: number
    if (changes.wordCount !== undefined) {
      wordCount = normalizeWordCount(changes.wordCount)
    } else if (changes.content !== undefined) {
      wordCount = countWords(content)
    } else {
      wordCount = existing.wordCount
    }

    const next: Scene = {
      id: existing.id,
      projectId: existing.projectId,
      chapterId: existing.chapterId,
      title: normalizeText(changes.title, existing.title),
      content,
      order: changes.order === undefined ? existing.order : normalizeOrder(changes.order),
      wordCount,
      reasoningLog:
        changes.reasoningLog === undefined
          ? normalizeReasoningLog(existing.reasoningLog)
          : normalizeReasoningLog(changes.reasoningLog),
      updatedAt: Date.now(),
    }

    await database.scenes.put(next)

    return next
  })
}

/**
 * Deletes one scene. Idempotent; siblings keep their `order` values, so no renumbering.
 */
export async function deleteScene(
  id: string,
  database: DwsDatabase = defaultDb,
): Promise<void> {
  const key = id.trim()
  if (key === '') return

  await database.scenes.delete(key)
}

/**
 * One chapter's scenes, in reading order.
 *
 * Straight off the `[chapterId+order]` index — already sorted, no JavaScript sort. Blank
 * id: `[]`, without touching the store.
 */
export async function listScenesByChapter(
  chapterId: string,
  database: DwsDatabase = defaultDb,
): Promise<Scene[]> {
  const key = chapterId.trim()
  if (key === '') return []

  return database.scenes
    .where('[chapterId+order]')
    .between([key, Dexie.minKey], [key, Dexie.maxKey])
    .toArray()
}

/**
 * Every scene of a project, grouped by chapter.
 *
 * Grouped by `chapterId` rather than flattened into reading order, because a scene does
 * not know its chapter's position: reading order needs `chapters.repo.listChaptersByProject()`
 * and then `listScenesByChapter()` per chapter, or the chapter list is joined here. What
 * this gives is the whole book in one round trip for totals, search and export, in a
 * **deterministic** order (chapter id, then scene order, then id) so repeated calls and
 * tests never disagree.
 *
 * Uses the plain `projectId` index: the compound index is per chapter, and a project-wide
 * ordered read would have to sort across chapters anyway.
 */
export async function listScenesByProject(
  projectId: string,
  database: DwsDatabase = defaultDb,
): Promise<Scene[]> {
  const key = projectId.trim()
  if (key === '') return []

  const scenes = await database.scenes.where('projectId').equals(key).toArray()

  return scenes.sort(
    (a, b) =>
      a.chapterId.localeCompare(b.chapterId) || a.order - b.order || a.id.localeCompare(b.id),
  )
}
