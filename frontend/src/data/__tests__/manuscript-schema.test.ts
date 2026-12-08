// IndexedDB is installed by `src/test/setup.ts` (`fake-indexeddb/auto`); the explicit
// import here keeps this suite runnable on its own and makes the dependency obvious.
import 'fake-indexeddb/auto'

import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  CHAPTERS_STORE,
  COMPENDIUM_STORE,
  DATABASE_VERSION,
  PROJECTS_STORE,
  PROJECT_AI_SETTINGS_STORE,
  SCENES_STORE,
  createDwsDatabase,
  type DwsDatabase,
} from '../db'

let database: DwsDatabase
let databaseCount = 0

beforeEach(() => {
  databaseCount += 1
  database = createDwsDatabase(`dws-schema-test-${databaseCount}`)
})

afterEach(async () => {
  database.close()
  await database.delete()
})

describe('dws schema v2', () => {
  it('opens generation 2 with the four manuscript stores plus projectAiSettings', async () => {
    await database.open()

    expect(DATABASE_VERSION).toBe(2)
    expect(database.verno).toBe(2)
    expect(database.tables.map((table) => table.name).sort()).toEqual(
      [CHAPTERS_STORE, COMPENDIUM_STORE, PROJECT_AI_SETTINGS_STORE, PROJECTS_STORE, SCENES_STORE].sort(),
    )
  })

  it('keys every store by its own id and adds the indexes the queries rely on', async () => {
    await database.open()

    const indexNames = (store: string) =>
      database
        .table(store)
        .schema.indexes.map((index) => index.name)
        .sort()

    for (const store of [PROJECTS_STORE, CHAPTERS_STORE, SCENES_STORE, COMPENDIUM_STORE]) {
      expect(database.table(store).schema.primKey.keyPath).toBe('id')
      expect(database.table(store).schema.primKey.auto).toBe(false)
    }
    // Unchanged from v1: the project id *is* the key, so a second save updates one row.
    expect(database.table(PROJECT_AI_SETTINGS_STORE).schema.primKey.keyPath).toBe('projectId')

    expect(indexNames(PROJECTS_STORE)).toEqual(['title', 'updatedAt'])
    expect(indexNames(CHAPTERS_STORE)).toEqual(['[projectId+order]', 'projectId'])
    expect(indexNames(SCENES_STORE)).toEqual(['[chapterId+order]', 'chapterId', 'projectId'])
    expect(indexNames(COMPENDIUM_STORE)).toEqual(['[projectId+name]', 'projectId', 'type'])
  })

  it('starts the manuscript stores empty — v2 does not seed data', async () => {
    await database.open()

    expect(await database.projects.count()).toBe(0)
    expect(await database.chapters.count()).toBe(0)
    expect(await database.scenes.count()).toBe(0)
    expect(await database.compendium.count()).toBe(0)
  })
})

describe('v1 → v2 upgrade', () => {
  const name = 'dws-schema-upgrade-test'
  let upgraded: DwsDatabase | undefined

  beforeEach(async () => {
    // A Phase 1 install: one store, real rows, written by a database that never heard of
    // chapters or scenes.
    const legacy = new Dexie(name)
    legacy.version(1).stores({ [PROJECT_AI_SETTINGS_STORE]: 'projectId' })
    await legacy.open()
    await legacy.table(PROJECT_AI_SETTINGS_STORE).bulkPut([
      {
        projectId: 'proj-1',
        model: 'deepseek-flash',
        temperature: 0.4,
        maxTokens: 1024,
        updatedAt: 111,
      },
      {
        projectId: 'proj-2',
        model: 'deepseek-v4-pro',
        temperature: 1.1,
        maxTokens: 4096,
        updatedAt: 222,
      },
    ])
    legacy.close()
  })

  afterEach(async () => {
    upgraded?.close()
    upgraded = undefined
    await Dexie.delete(name)
  })

  it('preserves every projectAiSettings row and adds the manuscript stores', async () => {
    upgraded = createDwsDatabase(name)
    await upgraded.open()

    expect(upgraded.verno).toBe(2)

    const rows = await upgraded.projectAiSettings.toArray()
    expect(rows).toEqual([
      {
        projectId: 'proj-1',
        model: 'deepseek-flash',
        temperature: 0.4,
        maxTokens: 1024,
        updatedAt: 111,
      },
      {
        projectId: 'proj-2',
        model: 'deepseek-v4-pro',
        temperature: 1.1,
        maxTokens: 4096,
        updatedAt: 222,
      },
    ])

    // The new stores are usable, and the upgrade did not invent rows for the existing
    // projects.
    expect(await upgraded.projects.count()).toBe(0)
    expect(await upgraded.chapters.count()).toBe(0)
    expect(await upgraded.scenes.count()).toBe(0)
  })
})
