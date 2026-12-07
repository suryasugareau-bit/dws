import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { DEFAULT_PROVIDER_CONFIG } from '../provider-config.types'
import {
  PROVIDER_CONFIG_STORAGE_KEY,
  createMemoryStorage,
} from '../provider-config.storage'
import { useProviderConfig } from '../useProviderConfig'

const LONG_KEY = 'sk-live-1234567890abcd'

describe('useProviderConfig', () => {
  it('starts from storage and reports a clean draft', () => {
    const storage = createMemoryStorage()
    const { result } = renderHook(() => useProviderConfig(storage))

    expect(result.current.config).toEqual(DEFAULT_PROVIDER_CONFIG)
    expect(result.current.isDirty).toBe(false)
    expect(result.current.status).toBe('idle')
  })

  it('warns about a missing key without blocking a save', () => {
    const storage = createMemoryStorage()
    const { result } = renderHook(() => useProviderConfig(storage))

    expect(result.current.warnings).toHaveLength(1)

    act(() => {
      expect(result.current.save()).toBe(true)
    })

    expect(result.current.status).toBe('saved')
    expect(storage.getItem(PROVIDER_CONFIG_STORAGE_KEY)).not.toBeNull()
  })

  it('tracks edits as dirty without writing anything', () => {
    const storage = createMemoryStorage()
    const { result } = renderHook(() => useProviderConfig(storage))

    act(() => {
      result.current.update({ temperature: 0.5 })
    })

    expect(result.current.config.temperature).toBe(0.5)
    expect(result.current.isDirty).toBe(true)
    expect(storage.getItem(PROVIDER_CONFIG_STORAGE_KEY)).toBeNull()
  })

  it('persists on save and goes clean again', () => {
    const storage = createMemoryStorage()
    const { result } = renderHook(() => useProviderConfig(storage))

    act(() => {
      result.current.update({ apiKey: LONG_KEY, maxTokens: 2048 })
    })
    act(() => {
      expect(result.current.save()).toBe(true)
    })

    expect(result.current.isDirty).toBe(false)
    expect(result.current.status).toBe('saved')
    expect(JSON.parse(storage.getItem(PROVIDER_CONFIG_STORAGE_KEY) as string)).toMatchObject({
      apiKey: LONG_KEY,
      maxTokens: 2048,
    })
  })

  it('keeps the draft and reports per-field errors when validation fails', () => {
    const storage = createMemoryStorage()
    const { result } = renderHook(() => useProviderConfig(storage))

    act(() => {
      result.current.update({ baseUrl: 'not-a-url', temperature: 3 })
    })
    act(() => {
      expect(result.current.save()).toBe(false)
    })

    expect(result.current.errors.baseUrl).toContain('must be absolute')
    expect(result.current.errors.temperature).toBe('Temperature must be between 0 and 2.')
    expect(result.current.status).toBe('idle')
    expect(result.current.isDirty).toBe(true)
    expect(storage.getItem(PROVIDER_CONFIG_STORAGE_KEY)).toBeNull()
  })

  it('clears only the errors of the field being edited', () => {
    const storage = createMemoryStorage()
    const { result } = renderHook(() => useProviderConfig(storage))

    act(() => {
      result.current.update({ baseUrl: 'not-a-url', temperature: 3 })
    })
    act(() => {
      result.current.save()
    })
    act(() => {
      result.current.update({ temperature: 1.2 })
    })

    expect(result.current.errors.temperature).toBeUndefined()
    expect(result.current.errors.baseUrl).toContain('must be absolute')
  })

  it('clears the key in the draft and in storage as a save', () => {
    const storage = createMemoryStorage({
      [PROVIDER_CONFIG_STORAGE_KEY]: JSON.stringify({
        ...DEFAULT_PROVIDER_CONFIG,
        apiKey: LONG_KEY,
      }),
    })
    const { result } = renderHook(() => useProviderConfig(storage))

    expect(result.current.config.apiKey).toBe(LONG_KEY)

    act(() => {
      expect(result.current.clearApiKey()).toBe(true)
    })

    expect(result.current.config.apiKey).toBe('')
    expect(result.current.isDirty).toBe(false)
    expect(result.current.status).toBe('saved')
    expect(JSON.parse(storage.getItem(PROVIDER_CONFIG_STORAGE_KEY) as string).apiKey).toBe('')
  })

  it('reload discards unsaved edits', () => {
    const storage = createMemoryStorage()
    const { result } = renderHook(() => useProviderConfig(storage))

    act(() => {
      result.current.update({ model: 'deepseek-v4-pro' })
    })
    expect(result.current.isDirty).toBe(true)

    act(() => {
      result.current.reload()
    })

    expect(result.current.config.model).toBe('deepseek-flash')
    expect(result.current.isDirty).toBe(false)
  })
})
