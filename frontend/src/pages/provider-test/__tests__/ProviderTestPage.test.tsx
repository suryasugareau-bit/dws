import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { estimateCost } from '@/ai/cost'
import { DeepSeekAuthError, DeepSeekRateLimitError } from '@/ai/deepseek-client'
import {
  DEFAULT_PROVIDER_CONFIG,
  type ProviderConfig,
} from '@/components/provider-settings/provider-config.types'

import type { HarnessClient } from '../harness'
import { ProviderTestPage, type ProviderTestPageProps } from '../ProviderTestPage'

const KEY = 'sk-live-1234567890abcd'

const config: ProviderConfig = { ...DEFAULT_PROVIDER_CONFIG, apiKey: KEY }

/** 800 cache hits, 200 misses, 2000 out — 0.0009184 USD on flash. */
const USAGE = {
  prompt_tokens: 1000,
  completion_tokens: 2000,
  total_tokens: 3000,
  prompt_cache_hit_tokens: 800,
  prompt_cache_miss_tokens: 200,
}

/** A successful non-streaming completion, priced the way the client prices it. */
function completion(overrides: Record<string, unknown> = {}) {
  return {
    id: 'chatcmpl-harness-1',
    model: 'deepseek-flash',
    reasoning: 'Deciding on a greeting.',
    content: 'Hello there!',
    finishReason: 'stop',
    usage: USAGE,
    cost: estimateCost(USAGE, 'deepseek-flash'),
    ...overrides,
  }
}

/** Minimal stand-in for the client — only the method under test is ever called. */
function stubClient(overrides: Record<string, unknown> = {}): HarnessClient {
  return {
    complete: vi.fn(() => Promise.reject(new Error('complete() not stubbed'))),
    stream: vi.fn(() => Promise.reject(new Error('stream() not stubbed'))),
    ...overrides,
  } as unknown as HarnessClient
}

function renderHarness(props: Partial<ProviderTestPageProps> = {}) {
  return render(
    <MemoryRouter>
      <ProviderTestPage config={config} {...props} />
    </MemoryRouter>,
  )
}

afterEach(() => {
  // `vi.stubEnv` also rewrites `import.meta.env.DEV`; put the dev default back.
  vi.unstubAllEnvs()
})

describe('ProviderTestPage — sections', () => {
  it('renders all seven sections and a config check that never shows the key', () => {
    renderHarness()

    for (const name of [
      '1. Config check',
      '2. Non-streaming completion',
      '3. Streaming',
      '4. Abort',
      '5. Error simulation',
      '6. Session summary',
      '7. Model switch',
    ]) {
      expect(screen.getByRole('heading', { name })).toBeInTheDocument()
    }

    expect(screen.getByText('sk-…abcd')).toBeInTheDocument()
    expect(screen.getByText('https://api.deepseek.com/v1')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain(KEY)
    expect(screen.getByRole('radio', { name: 'deepseek-flash' })).toBeChecked()
  })

  it('redirects to the app home in a production build', () => {
    vi.stubEnv('DEV', false)

    render(
      <MemoryRouter initialEntries={['/dev/provider-test']}>
        <Routes>
          <Route path="/dev/provider-test" element={<ProviderTestPage config={config} />} />
          <Route path="/" element={<p>home page</p>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText('home page')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '1. Config check' })).toBeNull()
  })

  it('disables every run control without an API key', () => {
    renderHarness({ config: { ...config, apiKey: '' } })

    for (const name of [
      'Run non-streaming',
      'Run stream',
      'Abort',
      'Simulate 401',
      'Simulate 429',
      'Simulate abort',
    ]) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
    }

    expect(screen.getByText('(no key)')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'provider settings' })).toBeInTheDocument()
  })
})

describe('ProviderTestPage — non-streaming', () => {
  it('sends `Say hello in one sentence` and shows content, reasoning, usage and cost', async () => {
    const complete = vi.fn().mockResolvedValue(completion())

    renderHarness({ createClient: () => stubClient({ complete }) })
    fireEvent.click(screen.getByRole('button', { name: 'Run non-streaming' }))

    expect(await screen.findByText('Hello there!')).toBeInTheDocument()
    expect(screen.getByText('Deciding on a greeting.')).toBeInTheDocument()
    expect(screen.getByText('3000')).toBeInTheDocument()
    expect(screen.getByText('800 / 200')).toBeInTheDocument()
    expect(screen.getByText(/cost: \$0\.0009184 · finish_reason: stop/)).toBeInTheDocument()

    expect(complete.mock.calls[0][0]).toMatchObject({
      messages: [{ role: 'user', content: 'Say hello in one sentence' }],
      model: 'deepseek-flash',
      temperature: 0,
    })
  })

  it('renders a failure inline instead of taking the section down', async () => {
    const complete = vi
      .fn()
      .mockRejectedValue(new DeepSeekAuthError('DeepSeek API error (HTTP 401): Authentication Fails'))

    renderHarness({ createClient: () => stubClient({ complete }) })
    fireEvent.click(screen.getByRole('button', { name: 'Run non-streaming' }))

    const alert = await screen.findByRole('alert')

    expect(alert).toHaveTextContent('DeepSeekAuthError')
    expect(alert).toHaveTextContent('HTTP 401')
    // The controls stay usable: a harness is for retrying.
    expect(screen.getByRole('button', { name: 'Run non-streaming' })).toBeEnabled()
    expect(document.body.textContent).not.toContain(KEY)
  })
})

describe('ProviderTestPage — streaming', () => {
  it('fills the reasoning and content panes live, before the stream finishes', async () => {
    let release: () => void = () => undefined

    const stream = vi.fn(async (opts) => {
      opts.callbacks?.onReasoningDelta?.('Rayleigh ')
      opts.callbacks?.onContentDelta?.('The sky is ')
      await new Promise<void>((resolve) => {
        release = resolve
      })
      opts.callbacks?.onReasoningDelta?.('scattering.')
      opts.callbacks?.onContentDelta?.('blue.')

      return completion({
        id: 'chatcmpl-stream-1',
        reasoning: 'Rayleigh scattering.',
        content: 'The sky is blue.',
      })
    })

    renderHarness({ createClient: () => stubClient({ stream }) })
    fireEvent.click(screen.getByRole('button', { name: 'Run stream' }))

    const reasoningPane = screen.getByRole('region', { name: 'reasoning_content' })
    const contentPane = screen.getByRole('region', { name: 'content' })

    await waitFor(() => expect(reasoningPane).toHaveTextContent('Rayleigh'))
    // Two independent channels, two independent panes — mid-stream, not after.
    expect(contentPane).toHaveTextContent('The sky is')
    expect(reasoningPane).not.toHaveTextContent('scattering')
    expect(screen.getByRole('button', { name: 'Abort' })).toBeEnabled()

    release()

    await waitFor(() => expect(reasoningPane).toHaveTextContent('Rayleigh scattering.'))
    expect(contentPane).toHaveTextContent('The sky is blue.')
    expect(screen.getByText(/aborted: false/)).toBeInTheDocument()
    expect(screen.getByText(/cost: \$0\.0009184/)).toBeInTheDocument()
  })
})

describe('ProviderTestPage — abort', () => {
  it('reports aborted: true and keeps the partial text in both panes', async () => {
    const stream = vi.fn(async (opts) => {
      opts.callbacks?.onReasoningDelta?.('Half a thought.')
      opts.callbacks?.onContentDelta?.('Half a sentence')

      // Hangs until the harness aborts, exactly like a real in-flight stream.
      await new Promise<void>((resolve) => {
        opts.signal?.addEventListener('abort', () => resolve(), { once: true })
      })

      return { id: 'chatcmpl-aborted', model: 'deepseek-flash', reasoning: '', content: '', finishReason: null }
    })

    renderHarness({ createClient: () => stubClient({ stream }) })

    const reasoningPane = screen.getByRole('region', { name: 'reasoning_content' })
    const contentPane = screen.getByRole('region', { name: 'content' })

    fireEvent.click(screen.getByRole('button', { name: 'Run stream' }))
    await waitFor(() => expect(contentPane).toHaveTextContent('Half a sentence'))

    fireEvent.click(screen.getByRole('button', { name: 'Abort' }))

    await waitFor(() => expect(screen.getByText(/aborted: true/)).toBeInTheDocument())

    expect(
      screen.getByText(/aborted: true · partial preserved: \d+ reasoning chars, \d+ content chars kept/),
    ).toBeInTheDocument()
    expect(reasoningPane).toHaveTextContent('Half a thought.')
    expect(contentPane).toHaveTextContent('Half a sentence')
    expect(screen.getByRole('button', { name: 'Abort' })).toBeDisabled()
  })
})

describe('ProviderTestPage — session summary', () => {
  it('starts empty and reports each completed call through SessionUsageTracker.summary()', async () => {
    const complete = vi.fn().mockResolvedValue(completion())

    renderHarness({ createClient: () => stubClient({ complete }) })
    expect(screen.getByText('No calls recorded yet.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Run non-streaming' }))
    await screen.findByText('Hello there!')

    expect(
      screen.getByText('1 call · 3,000 tokens · $0.0009184 · deepseek-flash ×1'),
    ).toBeInTheDocument()
    expect(screen.getByText(/Recorded calls: 1/)).toBeInTheDocument()
  })

  it('does not record simulated calls, which spent nothing', async () => {
    const complete = vi
      .fn()
      .mockRejectedValue(new DeepSeekAuthError('DeepSeek API error (HTTP 401): Authentication Fails'))

    renderHarness({ createClient: () => stubClient({ complete }) })
    fireEvent.click(screen.getByRole('button', { name: 'Simulate 401' }))
    await screen.findByRole('alert')

    expect(screen.getByText('No calls recorded yet.')).toBeInTheDocument()
  })
})

describe('ProviderTestPage — model switch', () => {
  it('sends the switched model and marks the config readout as an override', async () => {
    const complete = vi.fn().mockResolvedValue(completion({ model: 'deepseek-v4-pro' }))

    renderHarness({ createClient: () => stubClient({ complete }) })
    fireEvent.click(screen.getByRole('radio', { name: 'deepseek-v4-pro' }))

    expect(screen.getByText(/override; saved: deepseek-flash/)).toBeInTheDocument()
    expect(screen.queryByText('(saved)')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Run non-streaming' }))
    await screen.findByText('Hello there!')

    expect(complete.mock.calls[0][0].model).toBe('deepseek-v4-pro')
    // The saved settings are untouched: the switch is page-local.
    expect(screen.getByText(/override; saved: deepseek-flash/)).toBeInTheDocument()
  })
})

describe('ProviderTestPage — error simulation', () => {
  it('runs a simulated 401 through the real client path and reports a non-retryable auth error', async () => {
    const modes: string[] = []
    const complete = vi
      .fn()
      .mockRejectedValue(new DeepSeekAuthError('DeepSeek API error (HTTP 401): Authentication Fails'))

    renderHarness({
      createClient: (_config, simulation) => {
        modes.push(simulation)
        return stubClient({ complete })
      },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Simulate 401' }))

    const alert = await screen.findByRole('alert')

    expect(alert).toHaveTextContent('DeepSeekAuthError')
    expect(alert).toHaveTextContent('HTTP 401')
    expect(alert).toHaveTextContent('retryable: false')
    expect(alert).not.toHaveTextContent('retryAfterMs')
    expect(modes).toEqual(['http-401'])
    expect(complete.mock.calls[0][0]).toMatchObject({ retry: false })
  })

  it('reports the simulated 429 as retryable, with the Retry-After budget', async () => {
    const complete = vi
      .fn()
      .mockRejectedValue(
        new DeepSeekRateLimitError('DeepSeek API error (HTTP 429): Rate limit reached', {
          status: 429,
          retryAfterMs: 1000,
        }),
      )

    renderHarness({ createClient: () => stubClient({ complete }) })
    fireEvent.click(screen.getByRole('button', { name: 'Simulate 429' }))

    const alert = await screen.findByRole('alert')

    expect(alert).toHaveTextContent('DeepSeekRateLimitError')
    expect(alert).toHaveTextContent('retryable: true')
    expect(alert).toHaveTextContent('retryAfterMs: 1000')
  })

  it('simulates abort with a pre-aborted signal, staying inside the browser', async () => {
    const stream = vi.fn(async (_opts: Parameters<HarnessClient['stream']>[0]) => ({
      id: 'chatcmpl-aborted',
      model: 'deepseek-flash',
      reasoning: '',
      content: '',
      finishReason: null,
    }))

    renderHarness({ createClient: () => stubClient({ stream }) })
    fireEvent.click(screen.getByRole('button', { name: 'Simulate abort' }))

    expect(
      await screen.findByText(/aborted: true · partial: 0 reasoning chars, 0 content chars/),
    ).toBeInTheDocument()
    expect(stream.mock.calls[0]?.[0]?.signal?.aborted).toBe(true)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
