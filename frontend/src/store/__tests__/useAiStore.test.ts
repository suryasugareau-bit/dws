// The store is a module-level singleton, so every test starts from `reset()`: buffers left by an
// earlier test would make the next "starts empty" assertion pass for the wrong reason.
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { selectAiStatus, selectIsStreaming, useAiStore } from '../useAiStore'

const MODEL = 'deepseek-v4-pro' as const

const USAGE = {
  prompt_tokens: 12,
  completion_tokens: 34,
  total_tokens: 46,
}

/** Reads the whole stream snapshot, for assertions about what an action left alone. */
function snapshot() {
  const { status, model, reasoningBuffer, contentBuffer, usage, error, abortController } =
    useAiStore.getState()
  return { status, model, reasoningBuffer, contentBuffer, usage, error, abortController }
}

beforeEach(() => {
  useAiStore.getState().reset()
})

describe('initial state', () => {
  it('has no stream', () => {
    expect(snapshot()).toEqual({
      status: 'idle',
      model: null,
      reasoningBuffer: '',
      contentBuffer: '',
      usage: null,
      error: null,
      abortController: null,
    })
  })
})

describe('startStream', () => {
  it('opens a stream with the model and the controller it was given', () => {
    const controller = new AbortController()

    useAiStore.getState().startStream(MODEL, controller)

    expect(snapshot()).toEqual({
      status: 'streaming',
      model: MODEL,
      reasoningBuffer: '',
      contentBuffer: '',
      usage: null,
      error: null,
      abortController: controller,
    })
  })

  it('clears the previous answer', () => {
    useAiStore.getState().startStream('deepseek-flash', new AbortController())
    useAiStore.getState().appendContent('first answer')
    useAiStore.getState().appendReasoning('first reasoning')
    useAiStore.getState().setUsage(USAGE)
    useAiStore.getState().setError(new Error('boom'))

    const controller = new AbortController()
    useAiStore.getState().startStream(MODEL, controller)

    // A new stream is a new answer — and the previous error is gone with it.
    expect(snapshot()).toEqual({
      status: 'streaming',
      model: MODEL,
      reasoningBuffer: '',
      contentBuffer: '',
      usage: null,
      error: null,
      abortController: controller,
    })
  })
})

describe('deltas', () => {
  it('append in arrival order, one channel each', () => {
    useAiStore.getState().startStream(MODEL, new AbortController())

    useAiStore.getState().appendReasoning('Think')
    useAiStore.getState().appendReasoning('ing.')
    useAiStore.getState().appendContent('The ')
    useAiStore.getState().appendContent('alley was dark.')

    const state = snapshot()
    expect(state.reasoningBuffer).toBe('Thinking.')
    expect(state.contentBuffer).toBe('The alley was dark.')
  })

  it('keep a delta that looks like whitespace', () => {
    useAiStore.getState().startStream(MODEL, new AbortController())

    // Streaming splits words across deltas: a leading space is content, not noise.
    useAiStore.getState().appendContent('dark')
    useAiStore.getState().appendContent(' ')
    useAiStore.getState().appendContent('alley')

    expect(snapshot().contentBuffer).toBe('dark alley')
  })

  it('ignore an empty delta', () => {
    useAiStore.getState().startStream(MODEL, new AbortController())
    const before = useAiStore.getState()

    useAiStore.getState().appendContent('')
    useAiStore.getState().appendReasoning('')

    // No state write at all: an empty delta must not cost a re-render mid-stream.
    expect(useAiStore.getState()).toBe(before)
  })
})

describe('setUsage', () => {
  it('records the terminal usage chunk', () => {
    useAiStore.getState().setUsage(USAGE)

    expect(useAiStore.getState().usage).toEqual(USAGE)
  })
})

describe('setDone', () => {
  it('returns to idle and keeps the text and the usage', () => {
    const controller = new AbortController()
    useAiStore.getState().startStream(MODEL, controller)
    useAiStore.getState().appendContent('Finished prose.')
    useAiStore.getState().setUsage(USAGE)

    useAiStore.getState().setDone()

    const state = useAiStore.getState()
    expect(state.status).toBe('idle')
    expect(state.contentBuffer).toBe('Finished prose.')
    expect(state.usage).toEqual(USAGE)
    // Dropping the controller is what makes a late callback from this stream a no-op...
    expect(state.abortController).toBeNull()
    // ...and "done" is not a cancellation: the signal was never fired.
    expect(controller.signal.aborted).toBe(false)
  })
})

describe('setError', () => {
  it('marks the attempt failed and keeps the partial text', () => {
    useAiStore.getState().startStream(MODEL, new AbortController())
    useAiStore.getState().appendContent('Half a sen')

    const failure = new Error('connection dropped')
    useAiStore.getState().setError(failure)

    const state = useAiStore.getState()
    expect(state.status).toBe('error')
    expect(state.error).toBe(failure)
    // Text that already arrived is still the writer's; discarding it is never acceptable.
    expect(state.contentBuffer).toBe('Half a sen')
    expect(state.abortController).toBeNull()
  })
})

describe('abortStream', () => {
  it('aborts the live request, keeps the partial answer and returns to idle', () => {
    const controller = new AbortController()
    useAiStore.getState().startStream(MODEL, controller)
    useAiStore.getState().appendContent('Partial.')

    useAiStore.getState().abortStream()

    const state = useAiStore.getState()
    expect(controller.signal.aborted).toBe(true)
    expect(state.status).toBe('idle')
    expect(state.contentBuffer).toBe('Partial.')
    expect(state.abortController).toBeNull()
    expect(selectIsStreaming(state)).toBe(false)
  })

  it('is not an error, even though the client reports the abort as one', () => {
    useAiStore.getState().startStream(MODEL, new AbortController())

    useAiStore.getState().abortStream()

    expect(useAiStore.getState().status).toBe('idle')
    expect(useAiStore.getState().error).toBeNull()
  })

  it('calls abort() on the controller it was holding', () => {
    const controller = new AbortController()
    const abort = vi.spyOn(controller, 'abort')
    useAiStore.getState().startStream(MODEL, controller)

    useAiStore.getState().abortStream()

    // The signal is what actually stops the socket: without it the store would only be lying to
    // itself about being idle while the client kept draining.
    expect(abort).toHaveBeenCalledTimes(1)
    expect(controller.signal.aborted).toBe(true)
  })

  it('keeps the reasoning trace and the usage, not only the answer', () => {
    useAiStore.getState().startStream(MODEL, new AbortController())
    useAiStore.getState().appendReasoning('thinking about rain')
    useAiStore.getState().appendContent('The alley was dark')
    useAiStore.getState().setUsage(USAGE)

    useAiStore.getState().abortStream()

    // Every buffer survives: an abort stops the request, it does not unsay what arrived.
    expect(snapshot()).toMatchObject({
      status: 'idle',
      model: MODEL,
      reasoningBuffer: 'thinking about rain',
      contentBuffer: 'The alley was dark',
      usage: USAGE,
      error: null,
      abortController: null,
    })
  })

  it('is a no-op when nothing is streaming', () => {
    useAiStore.getState().setUsage(USAGE)
    const before = useAiStore.getState()

    expect(() => useAiStore.getState().abortStream()).not.toThrow()

    // Same object: no write at all, so nothing re-renders.
    expect(useAiStore.getState()).toBe(before)
  })

  it('fires the controller signal exactly once', () => {
    const controller = new AbortController()
    const abort = vi.fn()
    controller.signal.addEventListener('abort', abort)
    useAiStore.getState().startStream(MODEL, controller)

    useAiStore.getState().abortStream()
    useAiStore.getState().abortStream()

    expect(abort).toHaveBeenCalledTimes(1)
  })
})


describe('reset', () => {
  it('empties every field', () => {
    useAiStore.getState().startStream(MODEL, new AbortController())
    useAiStore.getState().appendContent('text')
    useAiStore.getState().setUsage(USAGE)
    useAiStore.getState().setError(new Error('boom'))

    useAiStore.getState().reset()

    expect(snapshot()).toEqual({
      status: 'idle',
      model: null,
      reasoningBuffer: '',
      contentBuffer: '',
      usage: null,
      error: null,
      abortController: null,
    })
  })

  it('aborts a stream that is still running', () => {
    const controller = new AbortController()
    useAiStore.getState().startStream(MODEL, controller)

    useAiStore.getState().reset()

    // Otherwise the stream would keep writing into the freshly emptied buffers.
    expect(controller.signal.aborted).toBe(true)
  })

  it('is safe to call when nothing has run', () => {
    expect(() => useAiStore.getState().reset()).not.toThrow()
    expect(useAiStore.getState().status).toBe('idle')
  })
})

describe('action identity', () => {
  it('keeps the same function references across state changes', () => {
    const { reset, startStream, appendContent, abortStream } = useAiStore.getState()

    useAiStore.getState().startStream(MODEL, new AbortController())
    useAiStore.getState().appendContent('text')

    // Appending a delta must not hand every subscriber new callbacks: the stream callbacks in
    // `AiActionBar` hold these identities for the life of a request.
    const state = useAiStore.getState()
    expect(state.reset).toBe(reset)
    expect(state.startStream).toBe(startStream)
    expect(state.appendContent).toBe(appendContent)
    expect(state.abortStream).toBe(abortStream)
  })
})

describe('selectors', () => {
  it('read the status they name', () => {
    expect(selectAiStatus(useAiStore.getState())).toBe('idle')
    expect(selectIsStreaming(useAiStore.getState())).toBe(false)

    useAiStore.getState().startStream(MODEL, new AbortController())

    expect(selectAiStatus(useAiStore.getState())).toBe('streaming')
    expect(selectIsStreaming(useAiStore.getState())).toBe(true)
  })
})

