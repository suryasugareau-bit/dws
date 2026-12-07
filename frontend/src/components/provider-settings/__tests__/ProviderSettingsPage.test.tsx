import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import {
  PROVIDER_CONFIG_STORAGE_KEY,
  createMemoryStorage,
  loadProviderConfig,
  type StorageLike,
} from '../provider-config.storage'
import { type ProviderConfig } from '../provider-config.types'
import { ProviderSettingsPage } from '../ProviderSettingsPage'

const LONG_KEY = 'sk-live-1234567890abcd'

const storedConfig: ProviderConfig = {
  apiKey: LONG_KEY,
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-v4-pro',
  temperature: 0.4,
  maxTokens: 2048,
}

/** Renders the page against an injected store and hands back the controls by label. */
function renderPage(storage: StorageLike = createMemoryStorage()) {
  render(
    <MemoryRouter>
      <ProviderSettingsPage storage={storage} />
    </MemoryRouter>,
  )

  return {
    storage,
    keyInput: screen.getByLabelText('DeepSeek API key') as HTMLInputElement,
    baseUrlInput: screen.getByLabelText('Base URL') as HTMLInputElement,
    modelSelect: screen.getByLabelText('Model') as HTMLSelectElement,
    temperatureInput: screen.getByLabelText('Temperature (0–2)') as HTMLInputElement,
    maxTokensInput: screen.getByLabelText('Max output tokens') as HTMLInputElement,
    saveButton: screen.getByRole('button', { name: 'Save settings' }),
  }
}

describe('ProviderSettingsPage — fields', () => {
  it('masks the key until the user asks to see it', () => {
    const { keyInput } = renderPage()

    expect(keyInput).toHaveAttribute('type', 'password')

    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(screen.getByLabelText('DeepSeek API key')).toHaveAttribute('type', 'text')

    fireEvent.click(screen.getByRole('button', { name: 'Hide' }))
    expect(screen.getByLabelText('DeepSeek API key')).toHaveAttribute('type', 'password')
  })

  it('keeps the browser from remembering the key', () => {
    const { keyInput } = renderPage()

    expect(keyInput).toHaveAttribute('autocomplete', 'off')
    expect(keyInput).toHaveAttribute('spellcheck', 'false')
  })

  it('offers exactly the two canonical models and no legacy alias', () => {
    const { modelSelect } = renderPage()

    const values = within(modelSelect)
      .getAllByRole('option')
      .map((option) => (option as HTMLOptionElement).value)

    expect(values).toEqual(['deepseek-flash', 'deepseek-v4-pro'])
    expect(modelSelect.textContent).not.toMatch(/deepseek-chat|deepseek-reasoner/)
  })

  it('starts from the defaults on a fresh profile', () => {
    const { keyInput, baseUrlInput, modelSelect, temperatureInput, maxTokensInput } = renderPage()

    expect(keyInput.value).toBe('')
    expect(baseUrlInput.value).toBe('https://api.deepseek.com/v1')
    expect(modelSelect.value).toBe('deepseek-flash')
    expect(temperatureInput.value).toBe('1')
    expect(maxTokensInput.value).toBe('4096')
  })

  it('warns about the missing key without blocking the save', () => {
    const { saveButton, storage } = renderPage()

    expect(screen.getByText(/No API key saved yet/)).toBeInTheDocument()

    fireEvent.click(saveButton)

    expect(loadProviderConfig(storage).model).toBe('deepseek-flash')
    expect(screen.getByRole('status')).toHaveTextContent('Saved.')
  })
})

describe('ProviderSettingsPage — validation', () => {
  it('refuses to persist a base URL that is not absolute', () => {
    const { baseUrlInput, saveButton, storage } = renderPage()

    fireEvent.change(baseUrlInput, { target: { value: 'not-a-url' } })
    fireEvent.click(saveButton)

    expect(screen.getByRole('alert')).toHaveTextContent('Base URL must be absolute')
    expect(baseUrlInput).toHaveAttribute('aria-invalid', 'true')
    expect(storage.getItem(PROVIDER_CONFIG_STORAGE_KEY)).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('Unsaved changes.')
  })

  it('refuses a temperature above 2 and a maxTokens below 1', () => {
    const { temperatureInput, maxTokensInput, saveButton, storage } = renderPage()

    fireEvent.change(temperatureInput, { target: { value: '3' } })
    fireEvent.change(maxTokensInput, { target: { value: '0' } })
    fireEvent.click(saveButton)

    const alerts = screen.getAllByRole('alert').map((alert) => alert.textContent)

    expect(alerts).toContain('Temperature must be between 0 and 2.')
    expect(alerts.join(' ')).toContain('Max tokens must be a whole number')
    expect(storage.getItem(PROVIDER_CONFIG_STORAGE_KEY)).toBeNull()
  })

  it('clears a field error as soon as that field is edited again', () => {
    const { baseUrlInput, saveButton } = renderPage()

    fireEvent.change(baseUrlInput, { target: { value: 'not-a-url' } })
    fireEvent.click(saveButton)
    expect(screen.getByRole('alert')).toBeInTheDocument()

    fireEvent.change(baseUrlInput, { target: { value: 'https://proxy.test/v1' } })

    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('ProviderSettingsPage — persistence', () => {
  it('saves the edited config to storage', () => {
    const {
      keyInput,
      baseUrlInput,
      modelSelect,
      temperatureInput,
      maxTokensInput,
      saveButton,
      storage,
    } = renderPage()

    fireEvent.change(keyInput, { target: { value: LONG_KEY } })
    fireEvent.change(baseUrlInput, { target: { value: 'https://api.deepseek.com/v1/' } })
    fireEvent.change(modelSelect, { target: { value: 'deepseek-v4-pro' } })
    fireEvent.change(temperatureInput, { target: { value: '0.2' } })
    fireEvent.change(maxTokensInput, { target: { value: '2048' } })
    fireEvent.click(saveButton)

    expect(loadProviderConfig(storage)).toEqual({
      apiKey: LONG_KEY,
      baseUrl: 'https://api.deepseek.com/v1/',
      model: 'deepseek-v4-pro',
      temperature: 0.2,
      maxTokens: 2048,
    })
    expect(screen.getByRole('status')).toHaveTextContent('Saved.')
  })

  it('reloads what was stored earlier', () => {
    const { keyInput, modelSelect, temperatureInput, maxTokensInput } = renderPage(
      createMemoryStorage({ [PROVIDER_CONFIG_STORAGE_KEY]: JSON.stringify(storedConfig) }),
    )

    expect(keyInput.value).toBe(LONG_KEY)
    expect(modelSelect.value).toBe('deepseek-v4-pro')
    expect(temperatureInput.value).toBe('0.4')
    expect(maxTokensInput.value).toBe('2048')
  })

  it('clears the key from the draft and from storage', () => {
    const { storage } = renderPage(
      createMemoryStorage({ [PROVIDER_CONFIG_STORAGE_KEY]: JSON.stringify(storedConfig) }),
    )

    const clearButton = screen.getByRole('button', { name: 'Clear key' })
    expect(clearButton).toBeEnabled()

    fireEvent.click(clearButton)

    expect((screen.getByLabelText('DeepSeek API key') as HTMLInputElement).value).toBe('')
    expect(loadProviderConfig(storage).apiKey).toBe('')
    // The rest of the config survives a key clear.
    expect(loadProviderConfig(storage).model).toBe('deepseek-v4-pro')
    expect(screen.getByRole('status')).toHaveTextContent('Saved.')
    expect(screen.getByRole('button', { name: 'Clear key' })).toBeDisabled()
  })

  it('never writes the API key to the console', () => {
    const spies = [
      vi.spyOn(console, 'log'),
      vi.spyOn(console, 'info'),
      vi.spyOn(console, 'debug'),
      vi.spyOn(console, 'warn'),
      vi.spyOn(console, 'error'),
    ]

    const { keyInput, saveButton } = renderPage()

    fireEvent.change(keyInput, { target: { value: LONG_KEY } })
    fireEvent.click(saveButton)

    for (const spy of spies) {
      for (const call of spy.mock.calls) {
        expect(JSON.stringify(call)).not.toContain(LONG_KEY)
      }
    }
  })

  it('links to the developer probe route', () => {
    renderPage()

    expect(screen.getByRole('link', { name: '/dev/provider-test' })).toHaveAttribute(
      'href',
      '/dev/provider-test',
    )
  })
})

describe('ProviderSettingsPage — connection probe', () => {
  it('disables the probe until a key exists', () => {
    const { keyInput } = renderPage()

    expect(screen.getByRole('button', { name: 'Test connection' })).toBeDisabled()
    expect(screen.getByText('Add an API key to run the connection test.')).toBeInTheDocument()

    fireEvent.change(keyInput, { target: { value: LONG_KEY } })

    expect(screen.getByRole('button', { name: 'Test connection' })).toBeEnabled()
  })
})
