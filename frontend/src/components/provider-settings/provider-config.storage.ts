/**
 * Persistence for the provider configuration (Phase 1).
 *
 * A single versioned `localStorage` record — `dws.provider-config.v1` — because the
 * config is one small object read synchronously at startup, before any Dexie
 * database would be open. The `v1` suffix is part of the contract: change the
 * shape and you bump the key instead of migrating in place.
 *
 * Three rules make this module safe to call from anywhere:
 *  - **never throws.** Private-mode Safari throws on `localStorage` access, a quota
 *    error throws on write, and a hand-edited record can hold anything. All three
 *    degrade to defaults instead of taking the app down;
 *  - **always validates.** A record is only trusted after `ProviderConfigSchema`
 *    accepts it, so no consumer ever sees an out-of-range temperature or a legacy
 *    model alias;
 *  - **never logs.** The record contains the API key, so nothing here writes it
 *    anywhere except back into storage.
 *
 * `StorageLike` exists so tests (and any future non-browser host) can inject an
 * in-memory store instead of touching the global `localStorage`.
 */
import { clampMaxTokens } from '@/ai/prompt/model-limits'

import {
  DEFAULT_PROVIDER_CONFIG,
  ProviderConfigSchema,
  type ProviderConfig,
} from './provider-config.types'

/** Versioned storage key — bump the suffix when `ProviderConfig` changes shape. */
export const PROVIDER_CONFIG_STORAGE_KEY = 'dws.provider-config.v1'

/** The slice of the Web Storage API this module needs. */
export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/**
 * `localStorage` when it is usable, otherwise `null`.
 *
 * Both the *access* and the *use* of `localStorage` can throw (blocked cookies,
 * private mode), so the probe happens inside a `try`.
 */
export function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window === 'undefined') return null

    const storage = window.localStorage
    if (!storage) return null

    // Touch the API: some browsers expose the object but throw on first use.
    const probeKey = `${PROVIDER_CONFIG_STORAGE_KEY}.probe`
    storage.setItem(probeKey, '1')
    storage.removeItem(probeKey)

    return storage
  } catch {
    return null
  }
}

/** In-memory `StorageLike` for tests and for hosts without Web Storage. */
export function createMemoryStorage(seed: Record<string, string> = {}): StorageLike {
  const entries = new Map<string, string>(Object.entries(seed))

  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      entries.set(key, value)
    },
    removeItem: (key) => {
      entries.delete(key)
    },
  }
}

/**
 * Normalises a config before it is stored or handed back to the UI: strings are
 * trimmed and `maxTokens` is clamped to what the selected model can emit.
 */
export function sanitizeProviderConfig(config: ProviderConfig): ProviderConfig {
  return {
    apiKey: config.apiKey.trim(),
    baseUrl: config.baseUrl.trim(),
    model: config.model,
    temperature: config.temperature,
    maxTokens: clampMaxTokens(config.model, config.maxTokens),
  }
}

/**
 * Reads the stored config, falling back to `DEFAULT_PROVIDER_CONFIG` whenever the
 * record is missing, unreadable, not JSON or not valid. All-or-nothing on purpose:
 * a partially corrupt record is a bug, and defaults are always usable.
 */
export function loadProviderConfig(
  storage: StorageLike | null = getDefaultStorage(),
): ProviderConfig {
  const fallback = { ...DEFAULT_PROVIDER_CONFIG }
  if (!storage) return fallback

  let raw: string | null
  try {
    raw = storage.getItem(PROVIDER_CONFIG_STORAGE_KEY)
  } catch {
    return fallback
  }

  if (raw === null) return fallback

  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    return fallback
  }

  const result = ProviderConfigSchema.safeParse(parsed)
  if (!result.success) return fallback

  return sanitizeProviderConfig(result.data)
}

/**
 * Persists `config` and returns exactly what was stored (trimmed/clamped), so the
 * caller can sync its draft with the value on disk.
 *
 * A failed write (quota, private mode) is swallowed: the returned config still
 * reflects what the user asked for, and the next `load` simply reports defaults.
 */
export function saveProviderConfig(
  config: ProviderConfig,
  storage: StorageLike | null = getDefaultStorage(),
): ProviderConfig {
  const stored = sanitizeProviderConfig(config)
  if (!storage) return stored

  try {
    storage.setItem(PROVIDER_CONFIG_STORAGE_KEY, JSON.stringify(stored))
  } catch {
    // Quota exceeded / storage disabled — keep going with the in-memory value.
  }

  return stored
}

/** Removes the record entirely, returning the next launch to defaults. */
export function clearProviderConfig(
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return

  try {
    storage.removeItem(PROVIDER_CONFIG_STORAGE_KEY)
  } catch {
    // Nothing to do: the record stays, and `load` still validates it.
  }
}
