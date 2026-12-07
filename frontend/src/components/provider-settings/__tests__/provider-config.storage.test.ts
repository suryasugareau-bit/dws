import { describe, expect, it } from 'vitest'

import { DEFAULT_PROVIDER_CONFIG, type ProviderConfig } from '../provider-config.types'
import {
  PROVIDER_CONFIG_STORAGE_KEY,
  clearProviderConfig,
  createMemoryStorage,
  loadProviderConfig,
  sanitizeProviderConfig,
  saveProviderConfig,
  type StorageLike,
} from '../provider-config.storage'

const LONG_KEY = 'sk-live-1234567890abcd'

const savedConfig: ProviderConfig = {
  apiKey: LONG_KEY,
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-v4-pro',
  temperature: 0.4,
  maxTokens: 2048,
}

describe('loadProviderConfig', () => {
  it('returns defaults when nothing is stored', () => {
    expect(loadProviderConfig(createMemoryStorage())).toEqual(DEFAULT_PROVIDER_CONFIG)
  })

  it('returns defaults, without throwing, when storage is unavailable', () => {
    expect(loadProviderConfig(null)).toEqual(DEFAULT_PROVIDER_CONFIG)
  })

  it('returns defaults for a record that is not JSON', () => {
    const storage = createMemoryStorage({ [PROVIDER_CONFIG_STORAGE_KEY]: '{not json' })

    expect(loadProviderConfig(storage)).toEqual(DEFAULT_PROVIDER_CONFIG)
  })

  it('returns defaults for JSON that does not match the schema', () => {
    const storage = createMemoryStorage({
      // A legacy alias smuggled into storage must never reach the client.
      [PROVIDER_CONFIG_STORAGE_KEY]: JSON.stringify({ ...savedConfig, model: 'deepseek-chat' }),
    })

    expect(loadProviderConfig(storage)).toEqual(DEFAULT_PROVIDER_CONFIG)
  })

  it('returns defaults for an out-of-range temperature', () => {
    const storage = createMemoryStorage({
      [PROVIDER_CONFIG_STORAGE_KEY]: JSON.stringify({ ...savedConfig, temperature: 7 }),
    })

    expect(loadProviderConfig(storage)).toEqual(DEFAULT_PROVIDER_CONFIG)
  })

  it('survives a storage that throws on read', () => {
    const hostile: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError')
      },
      setItem: () => undefined,
      removeItem: () => undefined,
    }

    expect(loadProviderConfig(hostile)).toEqual(DEFAULT_PROVIDER_CONFIG)
  })
})

describe('saveProviderConfig', () => {
  it('round-trips through storage', () => {
    const storage = createMemoryStorage()

    const stored = saveProviderConfig(savedConfig, storage)

    expect(stored).toEqual(savedConfig)
    expect(loadProviderConfig(storage)).toEqual(savedConfig)
  })

  it('writes under the versioned key', () => {
    const storage = createMemoryStorage()
    saveProviderConfig(savedConfig, storage)

    const raw = storage.getItem(PROVIDER_CONFIG_STORAGE_KEY)

    expect(raw).not.toBeNull()
    expect(JSON.parse(raw as string)).toEqual(savedConfig)
  })

  it('trims the key and the base URL before persisting', () => {
    const storage = createMemoryStorage({
      [PROVIDER_CONFIG_STORAGE_KEY]: JSON.stringify(savedConfig),
    })

    const stored = saveProviderConfig(
      { ...savedConfig, apiKey: `  ${LONG_KEY}  `, baseUrl: ' https://api.deepseek.com/v1 ' },
      storage,
    )

    expect(stored.apiKey).toBe(LONG_KEY)
    expect(stored.baseUrl).toBe('https://api.deepseek.com/v1')
    expect(loadProviderConfig(storage).apiKey).toBe(LONG_KEY)
  })

  it('clamps maxTokens to what the model can actually emit', () => {
    const stored = saveProviderConfig({ ...savedConfig, maxTokens: 999_999 }, createMemoryStorage())

    expect(stored.maxTokens).toBe(393_216)
  })

  it('keeps an empty key when the user cleared it', () => {
    const storage = createMemoryStorage({
      [PROVIDER_CONFIG_STORAGE_KEY]: JSON.stringify(savedConfig),
    })

    saveProviderConfig({ ...savedConfig, apiKey: '' }, storage)

    expect(loadProviderConfig(storage).apiKey).toBe('')
  })

  it('returns the sanitized config when there is nowhere to write', () => {
    expect(saveProviderConfig({ ...savedConfig, apiKey: ` ${LONG_KEY} ` }, null).apiKey).toBe(
      LONG_KEY,
    )
  })

  it('swallows a write failure (quota, private mode) instead of throwing', () => {
    const hostile: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
      removeItem: () => undefined,
    }

    expect(() => saveProviderConfig(savedConfig, hostile)).not.toThrow()
    expect(saveProviderConfig(savedConfig, hostile)).toEqual(savedConfig)
  })
})

describe('clearProviderConfig', () => {
  it('removes the record so the next load is back to defaults', () => {
    const storage = createMemoryStorage()
    saveProviderConfig(savedConfig, storage)
    expect(storage.getItem(PROVIDER_CONFIG_STORAGE_KEY)).not.toBeNull()

    clearProviderConfig(storage)

    expect(storage.getItem(PROVIDER_CONFIG_STORAGE_KEY)).toBeNull()
    expect(loadProviderConfig(storage)).toEqual(DEFAULT_PROVIDER_CONFIG)
  })

  it('is a no-op without storage', () => {
    expect(() => clearProviderConfig(null)).not.toThrow()
  })
})

describe('sanitizeProviderConfig', () => {
  it('trims strings and leaves the model alone', () => {
    expect(
      sanitizeProviderConfig({ ...savedConfig, apiKey: '  k  ', baseUrl: '  https://x.test  ' }),
    ).toEqual({ ...savedConfig, apiKey: 'k', baseUrl: 'https://x.test' })
  })
})

describe('createMemoryStorage', () => {
  it('seeds entries and behaves like Web Storage', () => {
    const storage = createMemoryStorage({ a: '1' })

    expect(storage.getItem('a')).toBe('1')
    expect(storage.getItem('missing')).toBeNull()

    storage.setItem('b', '2')
    expect(storage.getItem('b')).toBe('2')

    storage.removeItem('a')
    expect(storage.getItem('a')).toBeNull()
  })
})
