/**
 * `/settings/provider` — the provider settings screen (Phase 1).
 *
 * Composition only: the hook owns state and persistence, `ProviderSettingsForm`
 * owns the markup, `TestConnectionButton` owns the probe. The probe is wired to the
 * *draft* config on purpose — test before you save, so a typo in the base URL never
 * has to be committed first.
 *
 * `projectId` is threaded through to the form, which then also upserts that
 * project's AI overrides in IndexedDB (`src/data/project-ai-settings.ts`). It is
 * optional because `/settings/provider` reached from the nav edits the global
 * config; Phase 2 passes the open project's id when the editor deep-links here.
 */
import { Link } from 'react-router-dom'

import type { StorageLike } from './provider-config.storage'
import { ProviderSettingsForm } from './ProviderSettingsForm'
import { TestConnectionButton } from './TestConnectionButton'
import { useProviderConfig } from './useProviderConfig'

export interface ProviderSettingsPageProps {
  /** DI seam for tests; `undefined` uses `window.localStorage`, `null` stays in memory. */
  storage?: StorageLike | null
  /** When set, saving also writes this project's overrides to IndexedDB. */
  projectId?: string
}

export function ProviderSettingsPage({ storage, projectId }: ProviderSettingsPageProps = {}) {
  const { config, errors, warnings, status, isDirty, update, save, clearApiKey } =
    useProviderConfig(storage)

  return (
    <main className="provider-settings">
      <h1>Provider settings</h1>
      <p className="provider-settings__intro">
        DeepSeek is the only AI backend in DWS. Requests go to the base URL below with
        the key you paste here; the two canonical models are <code>deepseek-flash</code>{' '}
        (default) and <code>deepseek-v4-pro</code>.
      </p>

      <ProviderSettingsForm
        config={config}
        errors={errors}
        warnings={warnings}
        status={status}
        isDirty={isDirty}
        onChange={update}
        onSave={save}
        onClearApiKey={clearApiKey}
        projectId={projectId}
      >
        <TestConnectionButton config={config} />
      </ProviderSettingsForm>

      <p className="provider-settings__dev-note">
        The connection probe spends a fraction of a cent and reports the latency, the
        answering model and the estimated cost. A raw harness lives at{' '}
        <Link to="/dev/provider-test">/dev/provider-test</Link>.
      </p>
    </main>
  )
}
