/**
 * The provider settings form (Phase 1).
 *
 * Deliberately dumb: it renders `config`, reports edits as patches and never
 * touches storage — `useProviderConfig` owns validation and persistence, so this
 * file has no way to leak or mis-store a key.
 *
 * The model dropdown is built from `PROVIDER_MODEL_OPTIONS`, which is derived from
 * `CANONICAL_MODEL_IDS`. That is the whole guard against legacy aliases: there is
 * no literal `deepseek-chat` string in the UI to regress to.
 *
 * `noValidate` on the form is load-bearing. With native constraint validation on,
 * browsers refuse to fire `submit` for a malformed URL or an out-of-range number and
 * show their own tooltip instead — so our `aria-invalid` + `role="alert"` messages
 * would never appear and the user would get no accessible explanation. `type="url"`,
 * `min`, `max` and `step` stay on the inputs as hints and for mobile keyboards;
 * `validateProviderConfig()` alone decides what may be saved.
 *
 * **Per-project overrides.** When `projectId` is supplied the form writes a second
 * record on the same save: the project-scoped knobs (`model`, `temperature`,
 * `maxTokens`) go to IndexedDB via `saveProjectAiSettings`, while the key and the
 * base URL stay global (that split is documented in `DATA_MODEL.md`). The project
 * write is gated on the global save succeeding, so a project can never reference
 * settings that were rejected, and its outcome is reported separately — a failed
 * project write must not look like a failed config save.
 */
import { useState, type FormEvent, type ReactNode } from 'react'
import { ZodError } from 'zod'

import { getModelLimits } from '@/ai/prompt/model-limits'
import type { CanonicalModelId } from '@/ai/types'
import { pickProjectAiOverrides, saveProjectAiSettings } from '@/data/project-ai-settings'

import { ApiKeyField } from './ApiKeyField'
import {
  MAX_TEMPERATURE,
  MIN_TEMPERATURE,
  PROVIDER_MODEL_OPTIONS,
  type ProviderConfig,
  type ProviderConfigErrors,
  type ProviderConfigStatus,
} from './provider-config.types'

export interface ProviderSettingsFormProps {
  config: ProviderConfig
  /** Field errors from the last failed save. */
  errors: ProviderConfigErrors
  /** Non-blocking notes (e.g. "no API key yet"). */
  warnings: string[]
  status: ProviderConfigStatus
  isDirty: boolean
  onChange: (patch: Partial<ProviderConfig>) => void
  /** Returns `true` when the config was persisted — the project write is gated on it. */
  onSave: () => boolean
  onClearApiKey: () => void
  /**
   * When set, saving also upserts this project's AI overrides in IndexedDB.
   * `undefined` (the default) writes the global config only.
   */
  projectId?: string
  /** Slot for the connection probe, rendered next to the actions. */
  children?: ReactNode
}

/** Outcome of the last per-project write; only rendered once an attempt was made. */
type ProjectSaveState = 'idle' | 'saving' | 'saved' | 'error'

/** Turns a thrown value into one readable line — no secrets are ever included. */
function describeProjectSaveError(error: unknown): string {
  if (error instanceof ZodError) {
    return error.issues
      .map((issue) => `${issue.path.join('.') === '' ? 'value' : issue.path.join('.')}: ${issue.message}`)
      .join('; ')
  }

  if (error instanceof Error) return error.message

  return String(error)
}

/** `Number('')` is `0`, but an unparsable entry must not silently become 0. */
function toNumber(raw: string, fallback: number): number {
  if (raw.trim() === '') return fallback

  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function ProviderSettingsForm({
  config,
  errors,
  warnings,
  status,
  isDirty,
  onChange,
  onSave,
  onClearApiKey,
  projectId,
  children,
}: ProviderSettingsFormProps) {
  const { maxOutputTokens } = getModelLimits(config.model)
  const [projectState, setProjectState] = useState<ProjectSaveState>('idle')
  const [projectMessage, setProjectMessage] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    // The global config always saves first: a project row must never point at
    // settings that were rejected.
    const saved = onSave()
    if (!saved || projectId === undefined) {
      setProjectState('idle')
      setProjectMessage(null)
      return
    }

    setProjectState('saving')
    setProjectMessage(null)

    try {
      const record = await saveProjectAiSettings({
        projectId,
        ...pickProjectAiOverrides(config),
      })
      setProjectState('saved')
      setProjectMessage(`Saved per-project overrides for ${record.projectId}.`)
    } catch (error) {
      setProjectState('error')
      setProjectMessage(`Could not save per-project overrides — ${describeProjectSaveError(error)}`)
    }
  }

  return (
    <form
      className="provider-settings__form"
      noValidate
      onSubmit={(event) => {
        void handleSubmit(event)
      }}
    >
      <ApiKeyField
        value={config.apiKey}
        onChange={(apiKey) => onChange({ apiKey })}
        onClear={onClearApiKey}
        error={errors.apiKey}
      />

      <div className="provider-settings__field">
        <label htmlFor="provider-base-url">Base URL</label>
        <input
          id="provider-base-url"
          type="url"
          value={config.baseUrl}
          onChange={(event) => onChange({ baseUrl: event.target.value })}
          placeholder="https://api.deepseek.com/v1"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={errors.baseUrl === undefined ? undefined : true}
          aria-describedby={
            errors.baseUrl === undefined ? 'provider-base-url-hint' : 'provider-base-url-error'
          }
        />
        {errors.baseUrl === undefined ? (
          <p id="provider-base-url-hint" className="provider-settings__hint">
            DeepSeek&rsquo;s own endpoint is <code>https://api.deepseek.com/v1</code>; point
            this at a proxy only if one you trust fronts the API.
          </p>
        ) : (
          <p id="provider-base-url-error" className="provider-settings__error" role="alert">
            {errors.baseUrl}
          </p>
        )}
      </div>

      <div className="provider-settings__field">
        <label htmlFor="provider-model">Model</label>
        <select
          id="provider-model"
          value={config.model}
          onChange={(event) => onChange({ model: event.target.value as CanonicalModelId })}
          aria-describedby="provider-model-hint"
        >
          {PROVIDER_MODEL_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label} — {option.hint}
            </option>
          ))}
        </select>
        <p id="provider-model-hint" className="provider-settings__hint">
          Only the two canonical DeepSeek IDs are offered; the retired aliases are not
          selectable.
        </p>
      </div>

      <div className="provider-settings__field">
        <label htmlFor="provider-temperature">Temperature (0–2)</label>
        <input
          id="provider-temperature"
          type="number"
          min={MIN_TEMPERATURE}
          max={MAX_TEMPERATURE}
          step={0.1}
          value={config.temperature}
          onChange={(event) =>
            onChange({ temperature: toNumber(event.target.value, config.temperature) })
          }
          aria-invalid={errors.temperature === undefined ? undefined : true}
          aria-describedby={
            errors.temperature === undefined
              ? 'provider-temperature-hint'
              : 'provider-temperature-error'
          }
        />
        {errors.temperature === undefined ? (
          <p id="provider-temperature-hint" className="provider-settings__hint">
            0 is near-deterministic, 1 is DeepSeek&rsquo;s default, 2 is loose and creative.
          </p>
        ) : (
          <p id="provider-temperature-error" className="provider-settings__error" role="alert">
            {errors.temperature}
          </p>
        )}
      </div>

      <div className="provider-settings__field">
        <label htmlFor="provider-max-tokens">Max output tokens</label>
        <input
          id="provider-max-tokens"
          type="number"
          min={1}
          max={maxOutputTokens}
          step={1}
          value={config.maxTokens}
          onChange={(event) =>
            onChange({ maxTokens: toNumber(event.target.value, config.maxTokens) })
          }
          aria-invalid={errors.maxTokens === undefined ? undefined : true}
          aria-describedby={
            errors.maxTokens === undefined
              ? 'provider-max-tokens-hint'
              : 'provider-max-tokens-error'
          }
        />
        {errors.maxTokens === undefined ? (
          <p id="provider-max-tokens-hint" className="provider-settings__hint">
            Ceiling per completion — up to {maxOutputTokens.toLocaleString('en-US')} for{' '}
            {config.model}. Saved values are clamped to the model limit.
          </p>
        ) : (
          <p id="provider-max-tokens-error" className="provider-settings__error" role="alert">
            {errors.maxTokens}
          </p>
        )}
      </div>

      {warnings.length === 0 ? null : (
        <ul className="provider-settings__warnings">
          {warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}

      {projectId === undefined ? null : (
        <div className="provider-settings__project">
          <p className="provider-settings__hint">
            Saving also stores this project&rsquo;s model, temperature and max output tokens
            for <code>{projectId}</code> in IndexedDB. The API key and base URL stay global.
          </p>
          {projectMessage === null ? null : (
            <p
              className={
                projectState === 'error'
                  ? 'provider-settings__error'
                  : 'provider-settings__project-status'
              }
              role={projectState === 'error' ? 'alert' : 'status'}
            >
              {projectMessage}
            </p>
          )}
        </div>
      )}

      <div className="provider-settings__actions">
        <button type="submit" disabled={projectState === 'saving'}>
          Save settings
        </button>
        <span className="provider-settings__status" role="status">
          {status === 'saved' && !isDirty ? 'Saved.' : isDirty ? 'Unsaved changes.' : ''}
        </span>
        {children}
      </div>
    </form>
  )
}
