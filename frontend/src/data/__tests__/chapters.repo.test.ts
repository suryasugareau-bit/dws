// IndexedDB is installed by `src/test/setup.ts` (`fake-indexeddb/auto`); the explicit
// import here keeps this suite runnable on its own and makes the dependency obvious.
import 'fake-indexeddb/auto'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createDwsDatabase, type DwsDatabase } from '../db'
import {
  UNTITLED_CHAPTER_TITLE,
  createChapter,
  deleteChapter,
  getChapter,
  listChaptersByProject,
  updateChapter,
} from '../repositories/chapters.repo'
import { createProject } from '../repositories/projects.repo'
import { createScene } from '../repositories/scenes.repo'

/** One fresh, empty database per test — `fake-indexeddb` keeps them per worker. */
let database: DwsDatabase
let databaseCount = 0

beforeEach(() => {
  databaseCount += 1
  database = createDwsDatabase(`dws-chapters-test-${databaseCount}`)
})

afterEach(async () => {
  database.close()
  await database.delete()
})

describe('createChapter', () => {
  it('appends to the end of its own project and starts at 0', async () => {
    const project = await createProject({ title: 'Tidewater' }, database)
    const other = await createProject({ title: 'Undertow' }, database)

    const first = await createChapter({ projectId: project.id }, database)
    const second = await createChapter({ projectId: project.id }, database)
    const third = await createChapter({ projectId: project.id }, database)
    const elsewhere = await createChapter({ projectId: other.id }, database)

    expect([first.order, second.order, third.order]).toEqual([0, 1, 2])
    expect(elsewhere.order).toBe(0)
    expect(new Set([first.id, second.id, third.id]).size).toBe(3)
  })

  it('honours an explicit order so an importer can reproduce the tree', async () => {
    const project = await createProject({ title: 'Tidewater' }, database)

    const chapter = await createChapter({ projectId: project.id, order: 7 }, database)

    expect(chapter.order).toBe(7)
  })

  it('stamps a UUID, trims the title and defaults a placeholder', async () => {
    const project = await createProject({ title: 'Tidewater' }, database)

    const titled = await createChapter(
      { projectId: project.id, title: '  The Salt Flats  ', summary: '  a crossing  ' },
      database,
    )
    const blank = await createChapter({ projectId: project.id }, database)

    expect(titled.title).toBe('The Salt Flats')
    expect(titled.summary).toBe('a crossing')
    expect(blank.title).toBe(UNTITLED_CHAPTER_TITLE)
    expect(blank.summary).toBe('')
    expect(await database.chapters.count()).toBe(2)
  })

  it('rejects a blank projectId instead of writing an orphan', async () => {
    await expect(createChapter({ projectId: '   ' }, database)).rejects.toThrow(TypeError)
    expect(await database.chapters.count()).toBe(0)
  })

  it('rejects an order that cannot hold a position in the range index', async () => {
    const project = await createProject({ title: 'Tidewater' }, database)

    await expect(createChapter({ projectId: project.id, order: -1 }, database)).rejects.toThrow(
      RangeError,
    )
    expect(await database.chapters.count()).toBe(0)
  })
})

describe('getChapter', () => {
  it('round-trips the stored record and trims a padded id', async () => {
    const project = await createProject({ title: 'Tidewater' }, database)
    const chapter = await createChapter({ projectId: project.id }, database)

    await expect(getChapter(chapter.id, database)).resolves.toEqual(chapter)
    await expect(getChapter(` ${chapter.id} `, database)).resolves.toEqual(chapter)
  })

  it('returns null for an unknown or blank id', async () => {
    expect(await getChapter('nobody', database)).toBeNull()
    expect(await getChapter('   ', database)).toBeNull()
  })
})

describe('updateChapter', () => {
  it('merges title, summary and order, keeping id and projectId', async () => {
    const project = await createProject({ title: 'Tidewater' }, database)
    const chapter = await createChapter({ projectId: project.id, title: 'Draft' }, database)

    const updated = await updateChapter(
      chapter.id,
      { title: 'Final', summary: 'what happens', order: 9 },
      database,
    )

    expect(updated).toEqual({
      id: chapter.id,
      projectId: project.id,
      title: 'Final',
      summary: 'what happens',
      order: 9,
    })
    expect(await getChapter(chapter.id, database)).toEqual(updated)
  })

  it('keeps the old title when the patch is blank, but lets a summary be cleared', async () => {
    const project = await createProject({ title: 'Tidewater' }, database)
    const chapter = await createChapter(
      { projectId: project.id, title: 'Draft', summary: 'what happens' },
      database,
    )

    const updated = await updateChapter(chapter.id, { title: '   ', summary: '  ' }, database)

    expect(updated?.title).toBe('Draft')
    expect(updated?.summary).toBe('')
  })

  it('rejects a bad order and leaves the stored row untouched', async () => {
    const project = await createProject({ title: 'Tidewater' }, database)
    const chapter = await createChapter({ projectId: project.id, order: 3 }, database)

    await expect(updateChapter(chapter.id, { order: -1 }, database)).rejects.toThrow(RangeError)
    await expect(updateChapter(chapter.id, { order: Number.NaN }, database)).rejects.toThrow(
      RangeError,
    )

    expect((await getChapter(chapter.id, database))?.order).toBe(3)
  })

  it('cannot be talked into re-homing the chapter', async () => {
    const project = await createProject({ title: 'Tidewater' }, database)
    const other = await createProject({ title: 'Undertow' }, database)
    const chapter = await createChapter({ projectId: project.id }, database)

    const updated = await updateChapter(
      chapter.id,
      { id: 'forged', projectId: other.id } as never,
      database,
    )

    expect(updated).toMatchObject({ id: chapter.id, projectId: project.id })
    expect(await database.chapters.where('projectId').equals(other.id).count()).toBe(0)
  })

  it('returns null for an unknown or blank id', async () => {
    expect(await updateChapter('nobody', { title: 'Final' }, database)).toBeNull()
    expect(await updateChapter('   ', { title: 'Final' }, database)).toBeNull()
  })
})

describe('listChaptersByProject', () => {
  it('returns only that project, in reading order', async () => {
    const project = await createProject({ title: 'Tidewater' }, database)
    const other = await createProject({ title: 'Undertow' }, database)

    const second = await createChapter({ projectId: project.id, title: 'Two' }, database)
    const first = await createChapter({ projectId: project.id, title: 'One' }, database)
    await createChapter({ projectId: other.id, title: 'Elsewhere' }, database)

    // Written out of order on purpose: the list must come back sorted by `order`, not by
    // insertion, which is what the compound index guarantees.
    await updateChapter(second.id, { order: 5 }, database)
    await updateChapter(first.id, { order: 1 }, database)

    const chapters = await listChaptersByProject(project.id, database)

    expect(chapters.map((chapter) => chapter.title)).toEqual(['One', 'Two'])
  })

  it('reflects a reorder as exactly one moved row', async () => {
    const project = await createProject({ title: 'Tidewater' }, database)
    const a = await createChapter({ projectId: project.id, title: 'A' }, database)
    await createChapter({ projectId: project.id, title: 'B' }, database)
    await createChapter({ projectId: project.id, title: 'C' }, database)

    await updateChapter(a.id, { order: 5 }, database)

    const chapters = await listChaptersByProject(project.id, database)
    expect(chapters.map((chapter) => chapter.title)).toEqual(['B', 'C', 'A'])
    // Siblings keep their values; nothing renumbers to 0,1,2.
    expect(chapters.map((chapter) => chapter.order)).toEqual([1, 2, 5])
  })

  it('is empty for a blank id or an unknown project', async () => {
    expect(await listChaptersByProject('   ', database)).toEqual([])
    expect(await listChaptersByProject('nobody', database)).toEqual([])
  })
})

describe('deleteChapter', () => {
  it('removes the chapter and its scenes, and nothing else', async () => {
    const project = await createProject({ title: 'Tidewater' }, database)
    const doomed = await createChapter({ projectId: project.id, title: 'Doomed' }, database)
    const kept = await createChapter({ projectId: project.id, title: 'Kept' }, database)

    await createScene({ projectId: project.id, chapterId: doomed.id, content: 'gone' }, database)
    await createScene({ projectId: project.id, chapterId: kept.id, content: 'kept' }, database)

    await deleteChapter(doomed.id, database)

    expect(await getChapter(doomed.id, database)).toBeNull()
    expect(await database.scenes.where('chapterId').equals(doomed.id).count()).toBe(0)
    expect(await database.scenes.where('chapterId').equals(kept.id).count()).toBe(1)
    expect(await database.chapters.count()).toBe(1)
  })

  it('is a no-op for an unknown or blank id', async () => {
    await expect(deleteChapter('nobody', database)).resolves.toBeUndefined()
    await expect(deleteChapter('   ', database)).resolves.toBeUndefined()
  })
})

