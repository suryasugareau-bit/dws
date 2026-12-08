// IndexedDB is installed by `src/test/setup.ts` (`fake-indexeddb/auto`); the explicit
// import here keeps this suite runnable on its own and makes the dependency obvious.
import 'fake-indexeddb/auto'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createDwsDatabase, type DwsDatabase } from '../db'
import { saveProjectAiSettings } from '../project-ai-settings'
import { createChapter } from '../repositories/chapters.repo'
import {
  UNTITLED_PROJECT_TITLE,
  createProject,
  deleteProject,
  getProject,
  listAllProjects,
  updateProject,
} from '../repositories/projects.repo'
import { createScene } from '../repositories/scenes.repo'

/** One fresh, empty database per test — `fake-indexeddb` keeps them per worker. */
let database: DwsDatabase
let databaseCount = 0

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

beforeEach(() => {
  databaseCount += 1
  database = createDwsDatabase(`dws-projects-test-${databaseCount}`)
})

afterEach(async () => {
  database.close()
  await database.delete()
})

describe('createProject', () => {
  it('stamps a UUID, both timestamps and a placeholder title', async () => {
    const before = Date.now()

    const project = await createProject({}, database)

    expect(project.id).toMatch(UUID_V4)
    expect(project.title).toBe(UNTITLED_PROJECT_TITLE)
    expect(project.description).toBe('')
    expect(project.createdAt).toBeGreaterThanOrEqual(before)
    // Creation is not an update: the two stamps are written once, from one clock read.
    expect(project.updatedAt).toBe(project.createdAt)
    expect(await database.projects.count()).toBe(1)
  })

  it('trims the title and description the writer did supply', async () => {
    const project = await createProject(
      { title: '  Tidewater  ', description: '  a coastal saga  ' },
      database,
    )

    expect(project.title).toBe('Tidewater')
    expect(project.description).toBe('a coastal saga')
  })

  it('never reuses an id', async () => {
    const ids = new Set<string>()
    for (let index = 0; index < 5; index += 1) {
      ids.add((await createProject({ title: `Book ${index}` }, database)).id)
    }

    expect(ids.size).toBe(5)
    expect(await database.projects.count()).toBe(5)
  })
})

describe('getProject', () => {
  it('round-trips the stored record', async () => {
    const project = await createProject({ title: 'Tidewater' }, database)

    await expect(getProject(project.id, database)).resolves.toEqual(project)
  })

  it('returns null for an unknown or blank id, and trims a padded one', async () => {
    expect(await getProject('nobody', database)).toBeNull()
    expect(await getProject('   ', database)).toBeNull()

    const project = await createProject({ title: 'Tidewater' }, database)
    expect(await getProject(`  ${project.id}  `, database)).toEqual(project)
  })
})

describe('updateProject', () => {
  it('merges the patch, keeps id and createdAt, and re-stamps updatedAt', async () => {
    const project = await createProject(
      { title: 'Draft', description: 'first pass' },
      database,
    )

    const updated = await updateProject(project.id, { title: 'Final' }, database)

    expect(updated).toMatchObject({
      id: project.id,
      title: 'Final',
      description: 'first pass',
      createdAt: project.createdAt,
    })
    expect(updated?.updatedAt).toBeGreaterThanOrEqual(project.updatedAt)
    expect(await getProject(project.id, database)).toEqual(updated)
    expect(await database.projects.count()).toBe(1)
  })

  it('keeps the old title when the patch is blank, but lets a description be cleared', async () => {
    const project = await createProject(
      { title: 'Draft', description: 'first pass' },
      database,
    )

    const updated = await updateProject(
      project.id,
      { title: '   ', description: '' },
      database,
    )

    expect(updated?.title).toBe('Draft')
    expect(updated?.description).toBe('')
  })

  it('treats an undefined field as "leave it alone"', async () => {
    const project = await createProject(
      { title: 'Draft', description: 'first pass' },
      database,
    )

    const updated = await updateProject(
      project.id,
      { title: undefined, description: undefined },
      database,
    )

    expect(updated).toMatchObject({ title: 'Draft', description: 'first pass' })
  })

  it('cannot be talked into moving id or createdAt', async () => {
    const project = await createProject({ title: 'Draft' }, database)

    // Forged past the type on purpose: `ProjectPatch` excludes both, and the repository
    // rebuilds the record field by field so a runtime caller gets the same guarantee.
    const updated = await updateProject(
      project.id,
      { id: 'forged', createdAt: 1, title: 'Final' } as never,
      database,
    )

    expect(updated).toMatchObject({
      id: project.id,
      title: 'Final',
      createdAt: project.createdAt,
    })
    expect(await getProject('forged', database)).toBeNull()
  })

  it('returns null for an unknown or blank id', async () => {
    expect(await updateProject('nobody', { title: 'Final' }, database)).toBeNull()
    expect(await updateProject('   ', { title: 'Final' }, database)).toBeNull()
  })
})


describe('deleteProject', () => {
  it('takes its chapters, scenes, compendium entries and AI overrides with it', async () => {
    const doomed = await createProject({ title: 'Doomed' }, database)
    const survivor = await createProject({ title: 'Survivor' }, database)

    const chapter = await createChapter({ projectId: doomed.id, title: 'One' }, database)
    await createChapter({ projectId: survivor.id, title: 'Keep me' }, database)
    await createScene(
      { projectId: doomed.id, chapterId: chapter.id, content: 'gone with the book' },
      database,
    )
    await database.compendium.put({
      id: 'entry-1',
      projectId: doomed.id,
      type: 'character',
      name: 'Mira Vale',
      description: '',
      injectionPolicy: 'always',
    })
    await saveProjectAiSettings(
      { projectId: doomed.id, model: 'deepseek-flash', temperature: 0.5, maxTokens: 512 },
      database,
    )

    await deleteProject(doomed.id, database)

    expect(await getProject(doomed.id, database)).toBeNull()
    expect(await database.chapters.where('projectId').equals(doomed.id).count()).toBe(0)
    expect(await database.scenes.where('projectId').equals(doomed.id).count()).toBe(0)
    expect(await database.compendium.where('projectId').equals(doomed.id).count()).toBe(0)
    expect(await database.projectAiSettings.get(doomed.id)).toBeUndefined()

    // Nothing belonging to the other book was taken with it.
    expect(await database.projects.count()).toBe(1)
    expect(await database.chapters.count()).toBe(1)
    expect((await getProject(survivor.id, database))?.title).toBe('Survivor')
  })

  it('is a no-op for an unknown or blank id', async () => {
    await expect(deleteProject('nobody', database)).resolves.toBeUndefined()
    await expect(deleteProject('   ', database)).resolves.toBeUndefined()
  })
})

describe('listAllProjects', () => {
  it('is empty before anything is created', async () => {
    await expect(listAllProjects(database)).resolves.toEqual([])
  })

  it('returns every book, most recently updated first', async () => {
    await database.projects.bulkPut([
      { id: 'a', title: 'A', description: '', createdAt: 1, updatedAt: 30 },
      { id: 'b', title: 'B', description: '', createdAt: 2, updatedAt: 50 },
      { id: 'c', title: 'C', description: '', createdAt: 3, updatedAt: 10 },
    ])

    const projects = await listAllProjects(database)

    expect(projects.map((project) => project.id)).toEqual(['b', 'a', 'c'])
  })

  it('breaks ties deterministically so the list cannot reshuffle between reads', async () => {
    await database.projects.bulkPut([
      { id: 'a', title: 'Zebra', description: '', createdAt: 2, updatedAt: 99 },
      { id: 'b', title: 'Apple', description: '', createdAt: 1, updatedAt: 99 },
      { id: 'c', title: 'Mango', description: '', createdAt: 1, updatedAt: 99 },
    ])

    const projects = await listAllProjects(database)

    expect(projects.map((project) => project.title)).toEqual(['Zebra', 'Apple', 'Mango'])
  })

  it('reflects a rename as the most recent change', async () => {
    await database.projects.bulkPut([
      { id: 'a', title: 'A', description: '', createdAt: 1, updatedAt: 10 },
      { id: 'b', title: 'B', description: '', createdAt: 2, updatedAt: 20 },
    ])

    await updateProject('a', { title: 'A renamed' }, database)

    expect((await listAllProjects(database)).map((project) => project.id)).toEqual(['a', 'b'])
  })
})
