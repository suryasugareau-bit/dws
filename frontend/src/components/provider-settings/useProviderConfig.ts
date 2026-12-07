/**
 * Draft/persisted state for the provider settings screen (Phase 1).
 *
 * The hook keeps three things apart, because conflating them is how settings
 * screens lose data:
 *  - **`config`** — the draft being edited;
 *  - **`savedConfig`** — what is actually in storage, so `isDirty` can be exact;
 *  - **`errors`** — feedback from the last `save()` attempt only. Typing in a field
 *    clears that field's error; nothing else resets the draft.
 *
 * Persistence is explicit: `update()` never writes, only `save()` and
 * `clearApiKey()` do. Saves always go through `saveProviderConfig()`, so the value
 * that reaches storage is the validated, trimmed, clamped one — and it is written
 * back into the draft so the form shows what was really stored.
 */
import { useCallback, useMemo, useState } from 'react'

import {
  loadProviderConfig,
  saveProviderConfig,
  type StorageLike,
} from './provider-config.storage'
import {
  providerConfigsEqual,
  validateProviderConfig,
  type ProviderConfig,
  type ProviderConfigErrors,
  type ProviderConfigStatus,
} from './provider-config.types'

export interface UseProviderConfigResult {
  /** The draft the form edits. */
  config: ProviderConfig
  /** Field errors from the last failed `save()`. */
  errors: ProviderConfigErrors
  /** Non-blocking notes about the current draft (e.g. no key yet). */
  warnings: string[]
  status: ProviderConfigStatus
  /** `true` when the draft differs from what is persisted. */
  isDirty: boolean
  /** Merges a patch into the draft. Never persists. */
  update: (patch: Partial<ProviderConfig>) => void
  /** Validates and persists; `false` (with `errors` filled) when invalid. */
  save: () => boolean
  /** Clears the key in the draft *and* in storage, then reports `saved`. */
  clearApiKey: () => boolean
  /** Discards the draft and re-reads storage (e.g. after another tab wrote it). */
  reload: () => void
}

/**
 * @param storage DI seam. `undefined` (the default) uses `window.localStorage`
 *   when it is usable; `null` keeps the config in memory only.
 */
export function useProviderConfig(storage?: StorageLike | null): UseProviderConfigResult {
  const [config, setConfig] = useState<ProviderConfig>(() => loadProviderConfig(storage))
  const [savedConfig, setSavedConfig] = useState<ProviderConfig>(config)
  const [errors, setErrors] = useState<ProviderConfigErrors>({})
  const [status, setStatus] = useState<ProviderConfigStatus>('idle')

  const update = useCallback((patch: Partial<ProviderConfig>) => {
    setConfig((previous) => ({ ...previous, ...patch }))
    setStatus('idle')

    // Clear the errors of the fields the user just touched; leave the rest.
    setErrors((previous) => {
      const next = { ...previous }
      for (const field of Object.keys(patch) as Array<keyof ProviderConfigErrors>) {
        delete next[field]
      }
      return next
    })
  }, [])

  const save = useCallback((): boolean => {
    const validation = validateProviderConfig(config)
    setErrors(validation.errors)

    if (!validation.valid) {
      setStatus('idle')
      return false
    }

    const stored = saveProviderConfig(config, storage)
    setConfig(stored)
    setSavedConfig(stored)
    setStatus('saved')

    return true
  }, [config, storage])

  const clearApiKey = useCallback((): boolean => {
    // Clearing is itself a save: "no key" is a legal state, not an invalid one.
    const stored = saveProviderConfig({ ...config, apiKey: '' }, storage)
    setConfig(stored)
    setSavedConfig(stored)
    setErrors({})
    setStatus('saved')

    return true
  }, [config, storage])

  const reload = useCallback(() => {
    const persisted = loadProviderConfig(storage)
    setConfig(persisted)
    setSavedConfig(persisted)
    setErrors({})
    setStatus('idle')
  }, [storage])

  const validation = useMemo(() => validateProviderConfig(config), [config])
  const isDirty = !providerConfigsEqual(config, savedConfig)

  return {
    config,
    errors,
    warnings: validation.warnings,
    status,
    isDirty,
    update,
    save,
    clearApiKey,
    reload,
  }
}
