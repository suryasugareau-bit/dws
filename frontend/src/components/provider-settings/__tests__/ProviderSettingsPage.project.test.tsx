import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { db } from '@/data/db'
import { getProjectAiSettings } from '@/data/project-ai-settings'

import { createMemoryStorage } from '../provider-config.storage'
import { ProviderSettingsPage } from '../ProviderSettingsPage'

/**
 * The form writes per-project rows through the app-wide `db` (the real IndexedDB
 * wiring — no DI seam here on purpose, so this test proves the production path).
 * `fake-indexeddb` is in-memory per worker, so the table is cleared between tests.
 */
beforeEach(async () => {
  await db.projectAiSettings.clear()
})

afterEach(async () => {
  await db.projectAiSettings.clear()
})

function renderPage(projectId?: string) {
  render(
    <MemoryRouter>
      <ProviderSettingsPage storage={createMemoryStorage()} projectId={projectId} />
    </MemoryRouter>,
  )

  return {
    modelSelect: screen.getByLabelText('Model') as HTMLSelectElement,
    temperatureInput: screen.getByLabelText('Temperature (0–2)') as HTMLInputElement,
    maxTokensInput: screen.getByLabelText('Max output tokens') as HTMLInputElement,
    saveButton: screen.getByRole('button', { name: 'Save settings' }),
  }
}

describe('ProviderSettingsPage — per-project overrides', () => {
  it('does not touch IndexedDB when no project is open', async () => {
    const { saveButton } = renderPage()

    expect(screen.queryByText(/per-project/i)).toBeNull()

    fireEvent.click(saveButton)

    // Give any (wrongly) scheduled write a chance to land before asserting.
    await Promise.resolve()
    expect(await db.projectAiSettings.count()).toBe(0)
  })

  it('writes the draft knobs for the open project on save', async () => {
    const { modelSelect, temperatureInput, maxTokensInput, saveButton } = renderPage('proj-42')

    expect(screen.getByText(/Saving also stores this project/i)).toBeInTheDocument()

    fireEvent.change(modelSelect, { target: { value: 'deepseek-v4-pro' } })
    fireEvent.change(temperatureInput, { target: { value: '0.3' } })
    fireEvent.change(maxTokensInput, { target: { value: '1024' } })
    fireEvent.click(saveButton)

    expect(await screen.findByText('Saved per-project overrides for proj-42.')).toBeInTheDocument()

    const record = await getProjectAiSettings('proj-42')
    expect(record).toMatchObject({
      projectId: 'proj-42',
      model: 'deepseek-v4-pro',
      temperature: 0.3,
      maxTokens: 1024,
    })
    // The key and the base URL are global; they must not be copied into the row.
    expect(record).not.toHaveProperty('apiKey')
    expect(record).not.toHaveProperty('baseUrl')
  })

  it('updates the same row when the same project is saved twice', async () => {
    const { maxTokensInput, saveButton } = renderPage('proj-42')

    fireEvent.click(saveButton)
    expect(await screen.findByText('Saved per-project overrides for proj-42.')).toBeInTheDocument()

    fireEvent.change(maxTokensInput, { target: { value: '512' } })
    fireEvent.click(saveButton)

    await waitFor(async () => {
      expect((await getProjectAiSettings('proj-42'))?.maxTokens).toBe(512)
    })
    expect(await db.projectAiSettings.count()).toBe(1)
  })

  it('writes nothing when the global config is rejected', async () => {
    const { saveButton } = renderPage('proj-42')

    fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: 'not-a-url' } })
    fireEvent.click(saveButton)

    expect(screen.getByRole('alert')).toHaveTextContent('Base URL must be absolute')
    expect(await db.projectAiSettings.count()).toBe(0)
    expect(screen.queryByText(/Saved per-project overrides/)).toBeNull()
  })
})
