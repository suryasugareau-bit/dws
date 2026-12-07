import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { DeepSeekAuthError, type DeepSeekClient } from '@/ai/deepseek-client'

import { DEFAULT_PROVIDER_CONFIG, type ProviderConfig } from '../provider-config.types'
import { TestConnectionButton } from '../TestConnectionButton'

const LONG_KEY = 'sk-live-1234567890abcd'

const config: ProviderConfig = { ...DEFAULT_PROVIDER_CONFIG, apiKey: LONG_KEY }

/** Minimal stand-in for the client — only `complete()` is ever called here. */
function stubClient(complete: unknown): DeepSeekClient {
  return { complete } as unknown as DeepSeekClient
}

describe('TestConnectionButton — success', () => {
  it('probes with a 4-token "OK" request and reports latency, model and cost', async () => {
    const complete = vi.fn().mockResolvedValue({
      model: 'deepseek-flash',
      content: 'OK',
      cost: { totalUsd: 0.00112 },
    })
    const createClient = vi.fn(() => stubClient(complete))
    let clock = 0
    const now = () => (clock += 412)

    render(<TestConnectionButton config={config} createClient={createClient} now={now} />)
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }))

    const result = await screen.findByText(/Connected in 412 ms/)

    expect(result).toHaveTextContent('deepseek-flash')
    expect(result).toHaveTextContent('$0.00112')
    expect(result).toHaveTextContent('reply: OK')

    // The probe is built from the draft config and is deliberately single-shot:
    // retries would hide a dead endpoint behind seven seconds of backoff.
    expect(createClient).toHaveBeenCalledWith(config)
    expect(complete).toHaveBeenCalledTimes(1)
    expect(complete.mock.calls[0][0]).toEqual({
      messages: [{ role: 'user', content: 'Respond with exactly: OK' }],
      model: 'deepseek-flash',
      maxTokens: 4,
      temperature: 0,
      retry: false,
    })
  })

  it('renders a zero cost without pretending it is free', async () => {
    const complete = vi.fn().mockResolvedValue({
      model: 'deepseek-v4-pro',
      content: 'OK',
      cost: { totalUsd: 0 },
    })

    render(
      <TestConnectionButton
        config={{ ...config, model: 'deepseek-v4-pro' }}
        createClient={() => stubClient(complete)}
        now={() => 10}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }))

    expect(await screen.findByText(/Connected in 0 ms/)).toHaveTextContent('$0')
  })
})

describe('TestConnectionButton — failure', () => {
  it('surfaces the typed error name and message, and never the key', async () => {
    const complete = vi
      .fn()
      .mockRejectedValue(new DeepSeekAuthError('DeepSeek API error (HTTP 401): Authentication Fails'))

    render(
      <TestConnectionButton
        config={config}
        createClient={() => stubClient(complete)}
        now={() => 0}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }))

    const alert = await screen.findByRole('alert')

    expect(alert).toHaveTextContent('DeepSeekAuthError')
    expect(alert).toHaveTextContent('HTTP 401')
    expect(document.body.textContent).not.toContain(LONG_KEY)
  })

  it('recovers after a failure so the user can retry', async () => {
    const complete = vi.fn().mockRejectedValueOnce(new Error('socket hang up')).mockResolvedValueOnce({
      model: 'deepseek-flash',
      content: 'OK',
      cost: { totalUsd: 0.0000004 },
    })

    render(
      <TestConnectionButton config={config} createClient={() => stubClient(complete)} now={() => 0} />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }))
    expect(await screen.findByText(/Connected in/)).toHaveTextContent('$0.0000004')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('TestConnectionButton — guards', () => {
  it('stays disabled, and inert, without a key', () => {
    const createClient = vi.fn()

    render(
      <TestConnectionButton
        config={{ ...config, apiKey: '   ' }}
        createClient={createClient}
        now={() => 0}
      />,
    )

    const button = screen.getByRole('button', { name: 'Test connection' })

    expect(button).toBeDisabled()
    expect(screen.getByText('Add an API key to run the connection test.')).toBeInTheDocument()

    fireEvent.click(button)
    expect(createClient).not.toHaveBeenCalled()
  })

  it('cannot be fired twice while a probe is in flight', async () => {
    let settle: (value: unknown) => void = () => undefined
    const complete = vi.fn(
      () =>
        new Promise((resolve) => {
          settle = resolve
        }),
    )

    render(
      <TestConnectionButton config={config} createClient={() => stubClient(complete)} now={() => 5} />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }))

    const busy = screen.getByRole('button', { name: 'Testing…' })
    expect(busy).toBeDisabled()

    fireEvent.click(busy)
    expect(complete).toHaveBeenCalledTimes(1)

    settle({ model: 'deepseek-flash', content: 'OK', cost: { totalUsd: 0 } })
    expect(await screen.findByText(/Connected in 0 ms/)).toBeInTheDocument()
  })
})
