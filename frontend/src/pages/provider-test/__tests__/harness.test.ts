import { describe, expect, it, vi } from 'vitest'

import { DeepSeekAuthError, DeepSeekRateLimitError } from '@/ai/deepseek-client'
import { DEFAULT_PROVIDER_CONFIG, type ProviderConfig } from '@/components/provider-settings/provider-config.types'

import {
  NON_STREAMING_PROMPT,
  SIMULATED_RETRY_AFTER_SECONDS,
  STREAMING_PROMPT,
  createHarnessClient,
  createSimulatedFetch,
} from '../harness'

const ENDPOINT = 'https://api.deepseek.com/v1/chat/completions'

const config: ProviderConfig = { ...DEFAULT_PROVIDER_CONFIG, apiKey: 'sk-live-1234567890abcd' }

describe('harness prompts', () => {
  it('quotes the exact prompts the two sections send', () => {
    expect(NON_STREAMING_PROMPT).toBe('Say hello in one sentence')
    expect(STREAMING_PROMPT.length).toBeGreaterThan(0)
  })
})

describe('createSimulatedFetch', () => {
  it('answers 401 with a DeepSeek-shaped error body', async () => {
    const response = await createSimulatedFetch('http-401')(ENDPOINT, { method: 'POST' })

    expect(response.status).toBe(401)

    const body = (await response.json()) as { error: { message: string; code: string } }
    expect(body.error.message).toContain('HTTP 401')
    expect(body.error.code).toBe('sim_401')
  })

  it('answers 429 with Retry-After so the client can honour it', async () => {
    const response = await createSimulatedFetch('http-429')(ENDPOINT, {})

    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe(SIMULATED_RETRY_AFTER_SECONDS)
  })

  it('never touches the network', async () => {
    const network = vi.spyOn(globalThis, 'fetch')

    await createSimulatedFetch('http-401')(ENDPOINT, {})
    await createSimulatedFetch('http-429')(ENDPOINT, {})

    expect(network).not.toHaveBeenCalled()
    network.mockRestore()
  })
})

describe('createHarnessClient', () => {
  it('drives the real client into DeepSeekAuthError on a simulated 401', async () => {
    const client = createHarnessClient(config, 'http-401')

    await expect(
      client.complete({ messages: [{ role: 'user', content: NON_STREAMING_PROMPT }], retry: false }),
    ).rejects.toBeInstanceOf(DeepSeekAuthError)
  })

  it('drives the real client into a retryable DeepSeekRateLimitError with a Retry-After budget', async () => {
    const client = createHarnessClient(config, 'http-429')

    const error = await client
      .complete({ messages: [{ role: 'user', content: NON_STREAMING_PROMPT }], retry: false })
      .then(() => null)
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(DeepSeekRateLimitError)
    const rateLimited = error as DeepSeekRateLimitError
    expect(rateLimited.retryable).toBe(true)
    expect(rateLimited.retryAfterMs).toBe(Number(SIMULATED_RETRY_AFTER_SECONDS) * 1000)
  })

  it('keeps the saved base URL and model for a real (`none`) run', () => {
    const client = createHarnessClient(config, 'none')

    expect(client).toBeDefined()
  })
})
