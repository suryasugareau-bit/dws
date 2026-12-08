// The AI store is a module-level singleton: every test resets it in `beforeEach`, so a trace left
// behind by an earlier case cannot make the next assertion pass for the wrong reason.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { useAiStore } from '@/store/useAiStore'

import { ReasoningPanel } from '../ReasoningPanel'
import { shouldShowReasoning } from '../reasoning-visibility'

/** Opens a stream the way `AiActionBar` does, without a network in sight. */
function startStream(model: 'deepseek-flash' | 'deepseek-v4-pro'): AbortController {
  const controller = new AbortController()
  act(() => useAiStore.getState().startStream(model, controller))
  return controller
}

/** One delta, as it would arrive from the client's `onReasoningDelta`. */
function append(text: string): void {
  act(() => useAiStore.getState().appendReasoning(text))
}

/** The toggle button, whatever its count currently says. */
function toggle() {
  return screen.getByRole('button', { name: /Reasoning/ })
}

/** The `<pre>` holding the trace. */
function body(): HTMLElement {
  return screen.getByText(/./, { selector: '.reasoning-panel__body' })
}

beforeEach(() => {
  useAiStore.getState().reset()
})

describe('shouldShowReasoning', () => {
  it('shows nothing before a model has run', () => {
    expect(shouldShowReasoning({ model: null, status: 'idle', reasoningBuffer: '' })).toBe(false)
  })

  it('always shows the pane for deepseek-v4-pro, even before the first token', () => {
    expect(
      shouldShowReasoning({ model: 'deepseek-v4-pro', status: 'streaming', reasoningBuffer: '' }),
    ).toBe(true)
    // A finished or failed pro run keeps its trace: the thinking is what the tier was bought for.
    expect(
      shouldShowReasoning({ model: 'deepseek-v4-pro', status: 'idle', reasoningBuffer: 'thought' }),
    ).toBe(true)
    expect(
      shouldShowReasoning({ model: 'deepseek-v4-pro', status: 'error', reasoningBuffer: 'thought' }),
    ).toBe(true)
  })

  it('shows a deepseek-flash trace only while streaming or once finished', () => {
    expect(
      shouldShowReasoning({ model: 'deepseek-flash', status: 'streaming', reasoningBuffer: 'hm' }),
    ).toBe(true)
    expect(
      shouldShowReasoning({ model: 'deepseek-flash', status: 'idle', reasoningBuffer: 'hm' }),
    ).toBe(true)
  })

  it('stays hidden for flash while there is no trace to show', () => {
    expect(
      shouldShowReasoning({ model: 'deepseek-flash', status: 'streaming', reasoningBuffer: '' }),
    ).toBe(false)
    // An empty grey box under every flash answer would train the writer to ignore the pane.
    expect(
      shouldShowReasoning({ model: 'deepseek-flash', status: 'idle', reasoningBuffer: '   \n ' }),
    ).toBe(false)
    expect(
      shouldShowReasoning({ model: 'deepseek-flash', status: 'error', reasoningBuffer: 'hm' }),
    ).toBe(false)
  })
})


describe('ReasoningPanel — visibility', () => {
  it('renders nothing at all before a stream has run', () => {
    render(<ReasoningPanel />)

    expect(screen.queryByRole('button', { name: /Reasoning/ })).toBeNull()
  })

  it('appears for a pro stream and counts the characters as they arrive', () => {
    render(<ReasoningPanel />)

    startStream('deepseek-v4-pro')
    // Empty pro pane on purpose: it is the honest answer to "is it thinking yet?".
    expect(screen.getByText('Waiting for the first thought…')).toBeInTheDocument()
    expect(screen.getByText('0 characters')).toBeInTheDocument()

    append('Weigh')
    expect(body()).toHaveTextContent('Weigh')
    append(' the light.')
    expect(body()).toHaveTextContent('Weigh the light.')
    expect(screen.getByText('16 characters')).toBeInTheDocument()
    expect(screen.queryByText('Waiting for the first thought…')).toBeNull()
  })

  it('appears for flash once a trace exists, and disappears with `reset`', () => {
    render(<ReasoningPanel />)

    startStream('deepseek-flash')
    expect(screen.queryByRole('button', { name: /Reasoning/ })).toBeNull()

    append('Maybe the alley first.')
    expect(screen.getByRole('button', { name: /Reasoning/ })).toBeInTheDocument()

    act(() => useAiStore.getState().reset())
    expect(screen.queryByRole('button', { name: /Reasoning/ })).toBeNull()
  })
})

describe('ReasoningPanel — collapsing', () => {
  it('collapses to a one-line summary and expands again', () => {
    render(<ReasoningPanel />)
    startStream('deepseek-v4-pro')
    append('First thought.')

    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    expect(body()).toBeInTheDocument()

    fireEvent.click(toggle())
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('First thought.')).toBeNull()
    // The count stays visible while collapsed: it is how the writer sees the trace growing.
    expect(screen.getByText('14 characters')).toBeInTheDocument()

    fireEvent.click(toggle())
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('First thought.')).toBeInTheDocument()
  })
})

describe('ReasoningPanel — following the stream', () => {
  it('scrolls to the newest token', () => {
    render(<ReasoningPanel />)
    startStream('deepseek-v4-pro')
    append('One.')

    const pane = body()
    // jsdom has no layout: the height is whatever the test says it is.
    Object.defineProperty(pane, 'scrollHeight', { value: 400, configurable: true })

    append(' Two.')

    expect(pane.scrollTop).toBe(400)
  })

  it('stops following once the writer scrolls up, and resumes at the bottom', () => {
    render(<ReasoningPanel />)
    startStream('deepseek-v4-pro')
    append('One.')

    const pane = body()
    Object.defineProperty(pane, 'scrollHeight', { value: 400, configurable: true })
    Object.defineProperty(pane, 'clientHeight', { value: 100, configurable: true })

    // Mid-trace, re-reading an earlier sentence: 300px from the bottom.
    pane.scrollTop = 0
    fireEvent.scroll(pane)
    append(' Two.')
    expect(pane.scrollTop).toBe(0)

    // Back at the bottom, the pane follows again.
    pane.scrollTop = 300
    fireEvent.scroll(pane)
    append(' Three.')
    expect(pane.scrollTop).toBe(400)
  })
})

