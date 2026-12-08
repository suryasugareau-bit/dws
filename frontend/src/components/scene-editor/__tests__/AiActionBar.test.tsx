// The AI store is a module-level singleton: every test resets it, so a buffer left behind by an
// earlier case cannot make the next assertion pass for the wrong reason.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DeepSeekAbortError,
  DeepSeekAuthError,
  type DeepSeekClient,
  type StreamRequestOptions,
} from '@/ai/deepseek-client'
// `StreamCallbacks` and `StreamResult` live in `types.ts`; the client imports them without
// re-exporting them (`verbatimModuleSyntax` erases type-only re-exports).
import type { DeepSeekUsage, StreamCallbacks, StreamResult } from '@/ai/types'
import {
  DEFAULT_PROVIDER_CONFIG,
  type ProviderConfig,
} from '@/components/provider-settings/provider-config.types'
import { useAiStore } from '@/store/useAiStore'

import { AiActionBar } from '../AiActionBar'

const LONG_KEY = 'sk-live-1234567890abcd'

const config: ProviderConfig = { ...DEFAULT_PROVIDER_CONFIG, apiKey: LONG_KEY }

const USAGE: DeepSeekUsage = { prompt_tokens: 9, completion_tokens: 21, total_tokens: 30 }

/**
 * A stand-in client whose stream stays open until the test closes it, so "abort while streaming"
 * and "delta arrives, then done" can be observed in the order they really happen.
 */
interface ControllableStream {
  createClient: () => DeepSeekClient
  stream: ReturnType<typeof vi.fn>
  /** The callbacks the bar handed the client. Only meaningful after `send()`. */
  callbacks: () => StreamCallbacks
  /** The options the bar handed the client. Only meaningful after `send()`. */
  options: () => StreamRequestOptions
}

function controllableStream(): ControllableStream {
  let callbacks: StreamCallbacks = {}
  let options: StreamRequestOptions | null = null

  const stream = vi.fn(async (received: StreamRequestOptions) => {
    options = received
    callbacks = received.callbacks ?? {}
    return {} as StreamResult
  })

  return {
    createClient: () => ({ stream }) as unknown as DeepSeekClient,
    stream,
    callbacks: () => callbacks,
    options: () => options as StreamRequestOptions,
  }
}

/** Types a prompt and presses Send. */
function send(prompt = 'Describe the alley at dawn.'): void {
  fireEvent.change(screen.getByLabelText('Prompt'), { target: { value: prompt } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
}

/**
 * A client whose `stream()` throws before the first token — the setup-failure path, which never
 * reaches a callback and therefore lands in the bar's `catch`.
 */
function throwingStream(error: unknown): () => DeepSeekClient {
  const stream = vi.fn(async () => {
    throw error
  })

  return () => ({ stream }) as unknown as DeepSeekClient
}

/** Picks a model in the dropdown the way a writer would. */
function chooseModel(value: 'deepseek-flash' | 'deepseek-v4-pro'): void {
  fireEvent.change(screen.getByLabelText('Model'), { target: { value } })
}

beforeEach(() => {
  useAiStore.getState().reset()
})

describe('AiActionBar — controls', () => {
  it('renders a prompt, a model dropdown defaulting to deepseek-flash, and Send', () => {
    const client = controllableStream()

    render(<AiActionBar config={config} createClient={client.createClient} />)

    expect(screen.getByLabelText('Prompt')).toBeInTheDocument()
    expect(screen.getByLabelText('Model')).toHaveValue('deepseek-flash')
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument()
    // Nothing is streaming yet, so there is nothing to abort.
    expect(screen.queryByRole('button', { name: 'Abort' })).not.toBeInTheDocument()
  })

  it('offers both canonical models and no legacy alias', () => {
    const client = controllableStream()

    render(<AiActionBar config={config} createClient={client.createClient} />)

    const values = Array.from(
      (screen.getByLabelText('Model') as HTMLSelectElement).options,
      (option) => option.value,
    )
    expect(values).toEqual(['deepseek-flash', 'deepseek-v4-pro'])
  })

  it('keeps Send disabled until there is something to send', () => {
    const client = controllableStream()

    render(<AiActionBar config={config} createClient={client.createClient} />)

    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()

    fireEvent.change(screen.getByLabelText('Prompt'), { target: { value: '   ' } })
    // Whitespace is not a prompt: sending it would spend money asking nothing.
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()

    fireEvent.change(screen.getByLabelText('Prompt'), { target: { value: 'A line.' } })
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  })

  it('asks for a key instead of sending without one', () => {
    const client = controllableStream()

    render(
      <AiActionBar
        config={{ ...DEFAULT_PROVIDER_CONFIG, apiKey: '' }}
        createClient={client.createClient}
      />,
    )
    fireEvent.change(screen.getByLabelText('Prompt'), { target: { value: 'A line.' } })

    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    expect(screen.getByText(/Add an API key/)).toBeInTheDocument()
  })
})

describe('AiActionBar — sending', () => {
  it('starts the stream and calls the client with the prompt and the controller signal', () => {
    const client = controllableStream()
    const createClient = vi.fn(client.createClient)

    render(<AiActionBar config={config} createClient={createClient} />)
    send()

    // One request, built from the settings this bar was mounted with.
    expect(createClient).toHaveBeenCalledWith(config)
    expect(client.stream).toHaveBeenCalledTimes(1)

    const sent = client.options()
    expect(sent.messages).toEqual([{ role: 'user', content: 'Describe the alley at dawn.' }])
    expect(sent.model).toBe('deepseek-flash')
    expect(sent.signal).toBeInstanceOf(AbortSignal)

    // The store is the record of the request: streaming, with the model that is running.
    expect(useAiStore.getState().status).toBe('streaming')
    expect(useAiStore.getState().model).toBe('deepseek-flash')
    expect(useAiStore.getState().abortController?.signal).toBe(sent.signal)
  })

  it('trims the prompt before spending tokens on it', () => {
    const client = controllableStream()

    render(<AiActionBar config={config} createClient={client.createClient} />)
    send('   Two spaces, then a request.  ')

    expect(client.options().messages).toEqual([{ role: 'user', content: 'Two spaces, then a request.' }])
  })

  it('sends the model chosen in the dropdown', () => {
    const client = controllableStream()

    render(<AiActionBar config={config} createClient={client.createClient} />)
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'deepseek-v4-pro' } })
    send()

    expect(client.options().model).toBe('deepseek-v4-pro')
    expect(useAiStore.getState().model).toBe('deepseek-v4-pro')
  })

  it('swaps Send for Abort while the request is open', () => {
    const client = controllableStream()

    render(<AiActionBar config={config} createClient={client.createClient} />)
    send()

    expect(screen.getByRole('button', { name: 'Abort' })).toBeInTheDocument()
    // A second Send is impossible mid-stream: the button is disabled, not hidden.
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('Streaming…')
  })
})

describe('AiActionBar — stream callbacks', () => {
  it('feeds both channels and the usage chunk into the store', () => {
    const client = controllableStream()

    render(<AiActionBar config={config} createClient={client.createClient} />)
    send()

    act(() => {
      client.callbacks().onReasoningDelta?.('Thinking about rain. ')
      client.callbacks().onContentDelta?.('The alley was ')
      client.callbacks().onContentDelta?.('dark.')
      client.callbacks().onUsage?.(USAGE)
    })

    const state = useAiStore.getState()
    expect(state.reasoningBuffer).toBe('Thinking about rain. ')
    expect(state.contentBuffer).toBe('The alley was dark.')
    expect(state.usage).toEqual(USAGE)
  })

  it('returns to idle on done and keeps the text', () => {
    const client = controllableStream()

    render(<AiActionBar config={config} createClient={client.createClient} />)
    send()

    act(() => {
      client.callbacks().onContentDelta?.('Done prose.')
      client.callbacks().onDone?.({} as StreamResult)
    })

    const state = useAiStore.getState()
    expect(state.status).toBe('idle')
    expect(state.contentBuffer).toBe('Done prose.')
    expect(screen.queryByRole('button', { name: 'Abort' })).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('11 characters received')
  })

  it('shows a typed failure and stops streaming', () => {
    const client = controllableStream()

    render(<AiActionBar config={config} createClient={client.createClient} />)
    send()

    act(() => {
      client.callbacks().onError?.(new DeepSeekAuthError('API key rejected', { status: 401 }))
    })

    expect(screen.getByRole('alert')).toHaveTextContent('DeepSeekAuthError: API key rejected')
    expect(useAiStore.getState().status).toBe('error')
    expect(screen.queryByRole('button', { name: 'Abort' })).not.toBeInTheDocument()
  })
})

describe('AiActionBar — abort', () => {
  it('aborts the request, keeps the partial answer and shows no error', () => {
    const client = controllableStream()

    render(<AiActionBar config={config} createClient={client.createClient} />)
    send()

    act(() => {
      client.callbacks().onContentDelta?.('Half a sen')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Abort' }))

    expect(client.options().signal?.aborted).toBe(true)
    expect(useAiStore.getState().status).toBe('idle')
    expect(useAiStore.getState().contentBuffer).toBe('Half a sen')
    // Abort is a decision, not a failure: nothing red, and the Abort button is gone.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Abort' })).not.toBeInTheDocument()
  })

  it('drops a delta that arrives after the abort', () => {
    const client = controllableStream()

    render(<AiActionBar config={config} createClient={client.createClient} />)
    send()
    fireEvent.click(screen.getByRole('button', { name: 'Abort' }))

    // The client may still be draining when the writer aborts; those tokens are not theirs.
    act(() => {
      client.callbacks().onContentDelta?.('late token')
      client.callbacks().onDone?.({} as StreamResult)
    })

    expect(useAiStore.getState().contentBuffer).toBe('')
    expect(useAiStore.getState().status).toBe('idle')
  })

  it('keeps the partial answer when the client reports the abort as a thrown error', async () => {
    render(
      <AiActionBar
        config={config}
        createClient={throwingStream(new DeepSeekAbortError('DeepSeek request was aborted.'))}
      />,
    )

    fireEvent.change(screen.getByLabelText('Prompt'), { target: { value: 'A line.' } })
    // The rejection settles in a microtask, so the click has to be awaited: otherwise the store
    // write lands outside `act()` and the assertion below races it.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    })

    const state = useAiStore.getState()
    expect(state.status).toBe('idle')
    expect(state.error).toBeNull()
    expect(state.contentBuffer).toBe('')
    // Nothing red for a stop the writer asked for.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('still reports a genuine setup failure that throws before the first token', async () => {
    render(
      <AiActionBar
        config={config}
        createClient={throwingStream(new DeepSeekAuthError('API key rejected', { status: 401 }))}
      />,
    )

    fireEvent.change(screen.getByLabelText('Prompt'), { target: { value: 'A line.' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    })

    // Ignoring an abort must not become ignoring every failure.
    expect(screen.getByRole('alert')).toHaveTextContent('DeepSeekAuthError: API key rejected')
    expect(useAiStore.getState().status).toBe('error')
  })
})

describe('AiActionBar — reasoning-tier badge', () => {
  it('says nothing for deepseek-flash, which honours temperature', () => {
    const client = controllableStream()

    render(<AiActionBar config={config} createClient={client.createClient} />)

    expect(screen.queryByText('Reasoner ignores temperature/top_p.')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Model')).not.toHaveAttribute('aria-describedby')
  })

  it('warns that deepseek-v4-pro ignores temperature and top_p', () => {
    const client = controllableStream()

    render(<AiActionBar config={config} createClient={client.createClient} />)
    chooseModel('deepseek-v4-pro')

    expect(screen.getByText('Reasoner ignores temperature/top_p.')).toBeInTheDocument()
  })

  it('attaches the caveat to the dropdown it describes', () => {
    const client = controllableStream()

    render(<AiActionBar config={config} createClient={client.createClient} />)
    chooseModel('deepseek-v4-pro')

    const select = screen.getByLabelText('Model')
    const describedBy = select.getAttribute('aria-describedby')
    expect(describedBy).not.toBeNull()
    expect(document.getElementById(describedBy as string)).toHaveTextContent(
      'Reasoner ignores temperature/top_p.',
    )

    // Back to the cheap tier: the caveat describes nothing, so it goes away with the reference.
    chooseModel('deepseek-flash')
    expect(screen.queryByText('Reasoner ignores temperature/top_p.')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Model')).not.toHaveAttribute('aria-describedby')
  })
})

describe('AiActionBar — switching models', () => {
  it('switches silently while nothing is running', () => {
    const client = controllableStream()

    render(<AiActionBar config={config} createClient={client.createClient} />)
    chooseModel('deepseek-v4-pro')

    // No question worth asking: there is no answer in flight to lose.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Model')).toHaveValue('deepseek-v4-pro')
  })

  it('asks before switching mid-stream and keeps the running model selected', () => {
    const client = controllableStream()

    render(<AiActionBar config={config} createClient={client.createClient} />)
    send()
    chooseModel('deepseek-v4-pro')

    expect(screen.getByRole('dialog')).toHaveAccessibleName('Switch models?')
    expect(
      screen.getByText('Switching models will abort the current response. Continue?'),
    ).toBeInTheDocument()

    // The dropdown is controlled, so the choice stays where it was until the writer agrees.
    expect(screen.getByLabelText('Model')).toHaveValue('deepseek-flash')
    expect(useAiStore.getState().status).toBe('streaming')
    expect(client.options().signal?.aborted).toBe(false)
  })

  it('aborts, keeps the partial answer and switches when confirmed', () => {
    const client = controllableStream()

    render(<AiActionBar config={config} createClient={client.createClient} />)
    send()

    act(() => {
      client.callbacks().onContentDelta?.('Half a sen')
    })
    chooseModel('deepseek-v4-pro')
    fireEvent.click(screen.getByRole('button', { name: 'Switch model' }))

    expect(client.options().signal?.aborted).toBe(true)
    // Switching is not sending: no second request went out.
    expect(client.stream).toHaveBeenCalledTimes(1)
    expect(useAiStore.getState().status).toBe('idle')
    // The run stops; the words that already arrived are still the writer's.
    expect(useAiStore.getState().contentBuffer).toBe('Half a sen')
    expect(screen.getByLabelText('Model')).toHaveValue('deepseek-v4-pro')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('10 characters received')
  })

  it('leaves the stream alone when the switch is cancelled', () => {
    const client = controllableStream()

    render(<AiActionBar config={config} createClient={client.createClient} />)
    send()
    chooseModel('deepseek-v4-pro')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(client.options().signal?.aborted).toBe(false)
    expect(useAiStore.getState().status).toBe('streaming')
    expect(screen.getByLabelText('Model')).toHaveValue('deepseek-flash')
    expect(screen.getByRole('button', { name: 'Abort' })).toBeInTheDocument()
  })

  it('sends the next prompt to the model the writer switched to', () => {
    const client = controllableStream()

    render(<AiActionBar config={config} createClient={client.createClient} />)
    send()
    chooseModel('deepseek-v4-pro')
    fireEvent.click(screen.getByRole('button', { name: 'Switch model' }))

    send('Now think harder about the rain.')

    expect(client.options().model).toBe('deepseek-v4-pro')
    expect(useAiStore.getState().model).toBe('deepseek-v4-pro')
  })
})

