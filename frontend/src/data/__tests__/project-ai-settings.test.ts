// IndexedDB is installed by `src/test/setup.ts` (`fake-indexeddb/auto`); the
// explicit import here keeps this suite runnable on its own and makes the
// dependency obvious to a reader.
import 'fake-indexeddb/auto'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { PROJECT_AI_SETTINGS_STORE, createDwsDatabase, type DwsDatabase } from '../db'
import {
  ProjectAiSettingsSchema,
  clearProjectAiSettings,
  getProjectAiSettings,
  isProjectAiSettings,
  listProjectAiSettings,
  pickProjectAiOverrides,
  saveProjectAiSettings,
  type ProjectAiSettingsInput,
} from '../project-ai-settings'

/** One fresh, empty database per test — `fake-indexeddb` keeps them per worker. */
let database: DwsDatabase
let databaseCount = 0

const input: ProjectAiSettingsInput = {
  projectId: 'proj-42',
  model: 'deepseek-v4-pro',
  temperature: 0.6,
  maxTokens: 2048,
}

beforeEach(() => {
  databaseCount += 1
  database = createDwsDatabase(`dws-data-test-${databaseCount}`)
})

afterEach(async () => {
  database.close()
  await database.delete()
})

describe('dws schema', () => {
  it('creates the projectAiSettings store keyed by projectId', async () => {
    await database.open()

    expect(database.tables.map((table) => table.name)).toContain(PROJECT_AI_SETTINGS_STORE)

    const store = database.table(PROJECT_AI_SETTINGS_STORE)
    expect(store.schema.primKey.keyPath).toBe('projectId')
    expect(store.schema.primKey.auto).toBe(false)
  })
})

describe('saveProjectAiSettings / getProjectAiSettings', () => {
  it('round-trips one project', async () => {
    const before = Date.now()

    const saved = await saveProjectAiSettings(input, database)
    const loaded = await getProjectAiSettings(input.projectId, database)

    expect(loaded).toEqual(saved)
    expect(loaded).toMatchObject({
      projectId: 'proj-42',
      model: 'deepseek-v4-pro',
      temperature: 0.6,
      maxTokens: 2048,
    })
    expect(typeof loaded?.updatedAt).toBe('number')
    expect(loaded?.updatedAt).toBeGreaterThanOrEqual(before)
  })

  it('stores no API key and no base URL', async () => {
    await saveProjectAiSettings(input, database)

    const [row] = await database.projectAiSettings.toArray()

    expect(Object.keys(row ?? {}).sort()).toEqual([
      'maxTokens',
      'model',
      'projectId',
      'temperature',
      'updatedAt',
    ])
  })

  it('updates — rather than duplicates — on the same projectId', async () => {
    const first = await saveProjectAiSettings(input, database)
    const second = await saveProjectAiSettings(
      { ...input, model: 'deepseek-flash', temperature: 1.3, maxTokens: 512 },
      database,
    )

    expect(await database.projectAiSettings.count()).toBe(1)
    expect(second.updatedAt).toBeGreaterThanOrEqual(first.updatedAt)

    const loaded = await getProjectAiSettings(input.projectId, database)
    expect(loaded).toMatchObject({ model: 'deepseek-flash', temperature: 1.3, maxTokens: 512 })
  })

  it('treats a padded projectId as the same project', async () => {
    await saveProjectAiSettings(input, database)
    await saveProjectAiSettings({ ...input, maxTokens: 300, projectId: '  proj-42  ' }, database)

    expect(await database.projectAiSettings.count()).toBe(1)
    expect((await getProjectAiSettings('proj-42', database))?.maxTokens).toBe(300)
    expect((await getProjectAiSettings('  proj-42  ', database))?.projectId).toBe('proj-42')
  })

  it('keeps different projects separate', async () => {
    await saveProjectAiSettings(input, database)
    await saveProjectAiSettings({ ...input, projectId: 'proj-7', maxTokens: 64 }, database)

    expect(await database.projectAiSettings.count()).toBe(2)
    expect((await getProjectAiSettings('proj-7', database))?.maxTokens).toBe(64)
    expect((await getProjectAiSettings('proj-42', database))?.maxTokens).toBe(2048)
  })

  it('clamps maxTokens to the model ceiling', async () => {
    const saved = await saveProjectAiSettings({ ...input, maxTokens: 999_999 }, database)

    expect(saved.maxTokens).toBe(393_216)
    expect((await getProjectAiSettings(input.projectId, database))?.maxTokens).toBe(393_216)
  })

  it('rejects invalid input instead of writing it', async () => {
    await expect(saveProjectAiSettings({ ...input, projectId: '   ' }, database)).rejects.toThrow()
    await expect(
      // A legacy alias must not be storable, even if a caller smuggles one in.
      saveProjectAiSettings({ ...input, model: 'deepseek-chat' as never }, database),
    ).rejects.toThrow()
    await expect(
      saveProjectAiSettings({ ...input, temperature: 2.5 }, database),
    ).rejects.toThrow()

    expect(await database.projectAiSettings.count()).toBe(0)
  })
})
describe('getProjectAiSettings — defensive reads', () => {
  it('returns null for an unknown project', async () => {
    expect(await getProjectAiSettings('nobody', database)).toBeNull()
  })

  it('returns null for an empty projectId without touching the store', async () => {
    expect(await getProjectAiSettings('   ', database)).toBeNull()
  })

  it('treats a corrupt row as absent', async () => {
    // Hand-edited in DevTools, or written by an older schema: unrepresentable in
    // TypeScript, so it is forced in with `never` to exercise the runtime guard.
    await database.projectAiSettings.put({
      projectId: 'proj-bad',
      model: 'deepseek-chat',
      temperature: 9,
      maxTokens: -1,
      updatedAt: 1,
    } as never)

    expect(await getProjectAiSettings('proj-bad', database)).toBeNull()
  })

  it('clamps an over-limit ceiling on read', async () => {
    await database.projectAiSettings.put({
      projectId: 'proj-big',
      model: 'deepseek-flash',
      temperature: 1,
      maxTokens: 900_000,
      updatedAt: Date.now(),
    })

    expect((await getProjectAiSettings('proj-big', database))?.maxTokens).toBe(393_216)
  })

  it('resolves to null when the store itself fails', async () => {
    // Blocked/evicted IndexedDB rejects the request; the caller must fall back to the
    // global config instead of throwing on mount.
    const broken = {
      projectAiSettings: { get: () => Promise.reject(new Error('IndexedDB blocked')) },
    } as unknown as DwsDatabase

    await expect(getProjectAiSettings('proj-42', broken)).resolves.toBeNull()
  })
})

describe('clearProjectAiSettings', () => {
  it('removes the row so the project inherits the global config again', async () => {
    await saveProjectAiSettings(input, database)

    await clearProjectAiSettings('proj-42', database)

    expect(await database.projectAiSettings.count()).toBe(0)
    expect(await getProjectAiSettings('proj-42', database)).toBeNull()
  })

  it('is a no-op for an unknown or empty project', async () => {
    await expect(clearProjectAiSettings('nobody', database)).resolves.toBeUndefined()
    await expect(clearProjectAiSettings('   ', database)).resolves.toBeUndefined()
  })
})

describe('listProjectAiSettings', () => {
  it('returns every valid row, oldest change first, skipping corrupt rows', async () => {
    await saveProjectAiSettings(input, database)
    await saveProjectAiSettings({ ...input, projectId: 'proj-7' }, database)
    await database.projectAiSettings.put({ projectId: 'proj-bad', model: 'nope' } as never)

    const rows = await listProjectAiSettings(database)

    expect(rows.map((row) => row.projectId)).toEqual(['proj-42', 'proj-7'])
    expect(rows.every((row) => ProjectAiSettingsSchema.safeParse(row).success)).toBe(true)
  })
})

describe('ProjectAiSettingsSchema', () => {
  it('rejects a temperature outside 0–2, a fractional maxTokens and a negative timestamp', () => {
    const base = { ...input, updatedAt: 1 }

    expect(ProjectAiSettingsSchema.safeParse(base).success).toBe(true)
    expect(ProjectAiSettingsSchema.safeParse({ ...base, temperature: -0.5 }).success).toBe(false)
    expect(ProjectAiSettingsSchema.safeParse({ ...base, temperature: 2.01 }).success).toBe(false)
    expect(ProjectAiSettingsSchema.safeParse({ ...base, maxTokens: 1.5 }).success).toBe(false)
    expect(ProjectAiSettingsSchema.safeParse({ ...base, maxTokens: 0 }).success).toBe(false)
    expect(ProjectAiSettingsSchema.safeParse({ ...base, updatedAt: -1 }).success).toBe(false)
  })

  it('exposes a type guard that agrees with the schema', () => {
    expect(isProjectAiSettings({ ...input, updatedAt: 1 })).toBe(true)
    expect(isProjectAiSettings({ ...input, model: 'deepseek-chat', updatedAt: 1 })).toBe(false)
    expect(isProjectAiSettings(null)).toBe(false)
  })
})

describe('pickProjectAiOverrides', () => {
  it('copies exactly the project-scoped knobs and never the key', () => {
    // Passed as a variable (not a literal) so this also proves the *runtime* copy is
    // selective — a leaked key would show up in the `toEqual` below.
    const globalConfig = {
      apiKey: 'sk-should-not-be-copied',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-flash' as const,
      temperature: 0.2,
      maxTokens: 1024,
    }

    expect(pickProjectAiOverrides(globalConfig)).toEqual({
      model: 'deepseek-flash',
      temperature: 0.2,
      maxTokens: 1024,
    })
  })
})
