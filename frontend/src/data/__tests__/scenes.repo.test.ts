// IndexedDB is installed by `src/test/setup.ts` (`fake-indexeddb/auto`); the explicit
// import here keeps this suite runnable on its own and makes the dependency obvious.
import 'fake-indexeddb/auto'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createDwsDatabase, type DwsDatabase } from '../db'
import { createChapter } from '../repositories/chapters.repo'
import { createProject } from '../repositories/projects.repo'
import {
  UNTITLED_SCENE_TITLE,
  countWords,
  createScene,
  deleteScene,
  getScene,
  listScenesByChapter,
  listScenesByProject,
  updateScene,
} from '../repositories/scenes.repo'

/** One fresh, empty database per test — `fake-indexeddb` keeps them per worker. */
let database: DwsDatabase
let databaseCount = 0

/** A project with one chapter — the smallest shape a scene can hang from. */
async function seedChapter(): Promise<{ projectId: string; chapterId: string }> {
  const project = await createProject({ title: 'Tidewater' }, database)
  const chapter = await createChapter({ projectId: project.id, title: 'One' }, database)
  return { projectId: project.id, chapterId: chapter.id }
}

beforeEach(() => {
  databaseCount += 1
  database = createDwsDatabase(`dws-scenes-test-${databaseCount}`)
})

afterEach(async () => {
  database.close()
  await database.delete()
})

describe('countWords', () => {
  it('counts whitespace-delimited runs and treats blank prose as zero', () => {
    expect(countWords('')).toBe(0)
    expect(countWords('   \n\t ')).toBe(0)
    expect(countWords('One')).toBe(1)
    expect(countWords('one two three')).toBe(3)
    expect(countWords('  one   two\n\nthree  ')).toBe(3)
  })

  it('counts Markdown syntax as words, because the writer can see it in the editor', () => {
    expect(countWords('## One\n\n**two** three')).toBe(4)
  })
})

describe('createScene', () => {
  it('stamps a UUID and updatedAt, and derives the word count from the body', async () => {
    const { projectId, chapterId } = await seedChapter()
    const before = Date.now()

    const scene = await createScene(
      { projectId, chapterId, title: '  The crossing  ', content: 'one two three' },
      database,
    )

    expect(scene).toMatchObject({
      projectId,
      chapterId,
      title: 'The crossing',
      content: 'one two three',
      wordCount: 3,
    })
    expect(scene.id).toMatch(/^[0-9a-f-]{36}$/i)
    expect(scene.updatedAt).toBeGreaterThanOrEqual(before)
    expect(await database.scenes.count()).toBe(1)
  })

  it('stores the body verbatim — indentation and trailing newlines are the writer\'s', async () => {
    const { projectId, chapterId } = await seedChapter()
    const content = '    indented first line\n\nlast line\n\n'

    const scene = await createScene({ projectId, chapterId, content }, database)

    expect(scene.content).toBe(content)
    expect((await getScene(scene.id, database))?.content).toBe(content)
  })

  it('defaults a placeholder title and an empty body', async () => {
    const { projectId, chapterId } = await seedChapter()

    const scene = await createScene({ projectId, chapterId }, database)

    expect(scene.title).toBe(UNTITLED_SCENE_TITLE)
    expect(scene.content).toBe('')
    expect(scene.wordCount).toBe(0)
  })

  it('appends inside its own chapter and starts at 0', async () => {
    const { projectId, chapterId } = await seedChapter()
    const otherChapter = await createChapter({ projectId, title: 'Two' }, database)

    const first = await createScene({ projectId, chapterId }, database)
    const second = await createScene({ projectId, chapterId }, database)
    const elsewhere = await createScene({ projectId, chapterId: otherChapter.id }, database)

    expect([first.order, second.order, elsewhere.order]).toEqual([0, 1, 0])
  })

  it('starts with an empty reasoning log, and keeps the one an importer supplies', async () => {
    const { projectId, chapterId } = await seedChapter()

    expect((await createScene({ projectId, chapterId }, database)).reasoningLog).toEqual([])

    const imported = await createScene(
      { projectId, chapterId, reasoningLog: ['  weighed the light\n', '   '] },
      database,
    )
    // A whitespace-only trace is worth nothing and is dropped; the ones kept are stored
    // untrimmed, because their own line breaks are what makes them readable.
    expect(imported.reasoningLog).toEqual(['  weighed the light\n'])
  })

  it('honours an explicit order for an importer', async () => {
    const { projectId, chapterId } = await seedChapter()

    const scene = await createScene({ projectId, chapterId, order: 4.5 }, database)

    expect(scene.order).toBe(4.5)
  })

  it('rejects a blank parent id instead of writing an orphan', async () => {
    const { projectId, chapterId } = await seedChapter()

    await expect(createScene({ projectId: '   ', chapterId }, database)).rejects.toThrow(TypeError)
    await expect(createScene({ projectId, chapterId: '  ' }, database)).rejects.toThrow(TypeError)
    expect(await database.scenes.count()).toBe(0)
  })
})

describe('getScene', () => {
  it('round-trips the stored record and trims a padded id', async () => {
    const { projectId, chapterId } = await seedChapter()
    const scene = await createScene({ projectId, chapterId, content: 'one' }, database)

    await expect(getScene(scene.id, database)).resolves.toEqual(scene)
    await expect(getScene(` ${scene.id} `, database)).resolves.toEqual(scene)
  })

  it('returns null for an unknown or blank id', async () => {
    expect(await getScene('nobody', database)).toBeNull()
    expect(await getScene('   ', database)).toBeNull()
  })
})


describe('updateScene', () => {
  it('recomputes the word count when the body changes, and re-stamps updatedAt', async () => {
    const { projectId, chapterId } = await seedChapter()
    const scene = await createScene({ projectId, chapterId, content: 'one' }, database)

    const updated = await updateScene(scene.id, { content: 'one two three four' }, database)

    expect(updated).toMatchObject({ id: scene.id, wordCount: 4 })
    expect(updated?.updatedAt).toBeGreaterThanOrEqual(scene.updatedAt)
    expect((await getScene(scene.id, database))?.wordCount).toBe(4)
  })

  it('leaves the word count alone when only the title changes', async () => {
    const { projectId, chapterId } = await seedChapter()
    const scene = await createScene({ projectId, chapterId, content: 'one two' }, database)

    const updated = await updateScene(scene.id, { title: 'The crossing' }, database)

    expect(updated).toMatchObject({ title: 'The crossing', content: 'one two', wordCount: 2 })
  })

  it('accepts an explicit word count, and lets it win over the whitespace counter', async () => {
    const { projectId, chapterId } = await seedChapter()
    const scene = await createScene({ projectId, chapterId, content: 'one two' }, database)

    // A CJK-aware counter would disagree with `countWords` — its number is the truth.
    const counted = await updateScene(scene.id, { wordCount: 999 }, database)
    const both = await updateScene(
      scene.id,
      { content: 'one two three', wordCount: 7 },
      database,
    )

    expect(counted?.wordCount).toBe(999)
    expect(both).toMatchObject({ wordCount: 7, content: 'one two three' })
  })

  it('keeps the old title when the patch is blank, but stores an emptied body', async () => {
    const { projectId, chapterId } = await seedChapter()
    const scene = await createScene(
      { projectId, chapterId, title: 'Draft', content: 'one two' },
      database,
    )

    const updated = await updateScene(scene.id, { title: '   ', content: '' }, database)

    expect(updated).toMatchObject({ title: 'Draft', content: '', wordCount: 0 })
  })

  it('treats an undefined field as "leave it alone"', async () => {
    const { projectId, chapterId } = await seedChapter()
    const scene = await createScene(
      { projectId, chapterId, title: 'Draft', content: 'one two', order: 3 },
      database,
    )

    const updated = await updateScene(
      scene.id,
      { title: undefined, content: undefined, order: undefined },
      database,
    )

    expect(updated).toMatchObject({ title: 'Draft', content: 'one two', order: 3, wordCount: 2 })
  })

  it('saves reasoning traces, and survives the autosave that follows', async () => {
    const { projectId, chapterId } = await seedChapter()
    const scene = await createScene({ projectId, chapterId, content: 'one' }, database)

    const saved = await updateScene(
      scene.id,
      { reasoningLog: ['Weigh the light first.'] },
      database,
    )
    expect(saved?.reasoningLog).toEqual(['Weigh the light first.'])

    // The editor autosaves `content` only — a typed sentence must not wipe the kept trace.
    const typed = await updateScene(scene.id, { content: 'one two' }, database)
    expect(typed).toMatchObject({ content: 'one two', reasoningLog: ['Weigh the light first.'] })
    expect((await getScene(scene.id, database))?.reasoningLog).toEqual(['Weigh the light first.'])
  })

  it('replaces the log a patch names, and drops anything that is not a trace', async () => {
    const { projectId, chapterId } = await seedChapter()
    const scene = await createScene(
      { projectId, chapterId, reasoningLog: ['First.'] },
      database,
    )

    // A forged patch past the type: numbers and blanks never reach the stored row.
    const updated = await updateScene(
      scene.id,
      { reasoningLog: ['Second.', 7 as never, '  '] },
      database,
    )

    expect(updated?.reasoningLog).toEqual(['Second.'])
  })

  it('reads a row written before the log existed as an empty log', async () => {
    const { projectId, chapterId } = await seedChapter()
    const scene = await createScene({ projectId, chapterId }, database)
    // What an install from before Phase 3 holds: the field is simply absent.
    const { reasoningLog: _absent, ...legacy } = scene
    await database.scenes.put(legacy as typeof scene)

    const updated = await updateScene(scene.id, { title: 'The crossing' }, database)

    expect(updated).toMatchObject({ title: 'The crossing', reasoningLog: [] })
  })

  it('rejects a fractional word count and leaves the row untouched', async () => {
    const { projectId, chapterId } = await seedChapter()
    const scene = await createScene({ projectId, chapterId, content: 'one two' }, database)

    await expect(updateScene(scene.id, { wordCount: 1.5 }, database)).rejects.toThrow(RangeError)
    await expect(updateScene(scene.id, { order: -1 }, database)).rejects.toThrow(RangeError)

    expect(await getScene(scene.id, database)).toEqual(scene)
  })

  it('cannot be talked into re-homing the scene', async () => {
    const { projectId, chapterId } = await seedChapter()
    const otherProject = await createProject({ title: 'Undertow' }, database)
    const otherChapter = await createChapter(
      { projectId: otherProject.id, title: 'Elsewhere' },
      database,
    )
    const scene = await createScene({ projectId, chapterId }, database)

    const updated = await updateScene(
      scene.id,
      { id: 'forged', projectId: otherProject.id, chapterId: otherChapter.id } as never,
      database,
    )

    expect(updated).toMatchObject({ id: scene.id, projectId, chapterId })
    expect(await database.scenes.where('chapterId').equals(otherChapter.id).count()).toBe(0)
  })

  it('returns null for an unknown or blank id', async () => {
    expect(await updateScene('nobody', { title: 'Final' }, database)).toBeNull()
    expect(await updateScene('   ', { title: 'Final' }, database)).toBeNull()
  })
})

describe('deleteScene', () => {
  it('removes the scene and leaves its siblings in place, untouched and unrenumbered', async () => {
    const { projectId, chapterId } = await seedChapter()
    const doomed = await createScene({ projectId, chapterId, content: 'gone' }, database)
    const kept = await createScene({ projectId, chapterId, content: 'kept' }, database)

    await deleteScene(doomed.id, database)

    expect(await getScene(doomed.id, database)).toBeNull()
    await expect(listScenesByChapter(chapterId, database)).resolves.toEqual([kept])
    // Gaps in `order` are legal, so deleting never rewrites the survivors.
    expect((await getScene(kept.id, database))?.order).toBe(1)
  })

  it('is a no-op for an unknown or blank id', async () => {
    await expect(deleteScene('nobody', database)).resolves.toBeUndefined()
    await expect(deleteScene('   ', database)).resolves.toBeUndefined()
  })
})

describe('listScenesByChapter', () => {
  it('returns that chapter in reading order, not insertion order', async () => {
    const { projectId, chapterId } = await seedChapter()
    const otherChapter = await createChapter({ projectId, title: 'Two' }, database)

    const second = await createScene({ projectId, chapterId, title: 'Two' }, database)
    const first = await createScene({ projectId, chapterId, title: 'One' }, database)
    await createScene({ projectId, chapterId: otherChapter.id, title: 'Elsewhere' }, database)

    await updateScene(second.id, { order: 5 }, database)
    await updateScene(first.id, { order: 1 }, database)

    const scenes = await listScenesByChapter(chapterId, database)

    expect(scenes.map((scene) => scene.title)).toEqual(['One', 'Two'])
  })

  it('is empty for a blank id or an unknown chapter', async () => {
    expect(await listScenesByChapter('   ', database)).toEqual([])
    expect(await listScenesByChapter('nobody', database)).toEqual([])
  })
})

describe('listScenesByProject', () => {
  it('returns the whole book grouped by chapter, in the same order every time', async () => {
    const { projectId, chapterId } = await seedChapter()
    const otherChapter = await createChapter({ projectId, title: 'Two' }, database)
    const foreign = await createProject({ title: 'Undertow' }, database)

    await createScene({ projectId, chapterId, content: 'a' }, database)
    await createScene({ projectId, chapterId, content: 'b' }, database)
    await createScene({ projectId, chapterId: otherChapter.id, content: 'c' }, database)
    await createScene({ projectId: foreign.id, chapterId: 'elsewhere', content: 'no' }, database)

    const scenes = await listScenesByProject(projectId, database)

    expect(scenes).toHaveLength(3)
    // Grouped, never interleaved: each chapter's scenes are contiguous in the result.
    const chapterIds = scenes.map((scene) => scene.chapterId)
    const groups = chapterIds.filter((id, index) => index === 0 || chapterIds[index - 1] !== id)
    expect(groups).toHaveLength(2)
    // Chapters themselves are ordered by id — the documented, deterministic tie-break.
    expect(groups).toEqual([chapterId, otherChapter.id].sort((a, b) => a.localeCompare(b)))
    // Within a chapter, reading order holds.
    expect(
      scenes.filter((scene) => scene.chapterId === chapterId).map((scene) => scene.order),
    ).toEqual([0, 1])
    // Repeated calls agree — totals and exports may be compared across time.
    await expect(listScenesByProject(projectId, database)).resolves.toEqual(scenes)
  })

  it('is empty for a blank id or an unknown project', async () => {
    expect(await listScenesByProject('   ', database)).toEqual([])
    expect(await listScenesByProject('nobody', database)).toEqual([])
  })
})
