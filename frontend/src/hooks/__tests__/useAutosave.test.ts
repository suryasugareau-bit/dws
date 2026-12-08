// The hook is nothing but timing, so every case runs on fake timers: "800 ms passed" has to be
// a fact, not a sleep. The one exception is the unmount flush, which is observed through a
// promise that needs a real macrotask to settle.
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DEFAULT_AUTOSAVE_DELAY,
  useAutosave,
  type AutosaveWriter,
} from '../useAutosave'

interface Props {
  value: string
}

/**
 * Renders the hook with a value the test can change, and returns the writer spy it asserts on.
 *
 * A supplied `save` is used as-is (not re-wrapped), so a test can hand in a mock that rejects
 * once and still assert on the same object.
 */
function renderAutosave(
  initial: string,
  options: { delay?: number; save?: AutosaveWriter<string> } = {},
) {
  const save = options.save ?? vi.fn((_value: string) => Promise.resolve())

  const view = renderHook(({ value }: Props) => useAutosave(value, save, options.delay), {
    initialProps: { value: initial },
  })

  return { save, ...view }
}

/** Lets the write queue drain without moving the clock. */
async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the value it mounted with', () => {
  it('writes nothing, however long it is left alone', async () => {
    const { result, save } = renderAutosave('Rain on tin roofs')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEFAULT_AUTOSAVE_DELAY * 5)
    })

    // Opening a scene is not an edit: the row already holds this text.
    expect(save).not.toHaveBeenCalled()
    expect(result.current).toBe('idle')
  })
})

describe('debouncing', () => {
  it('writes once, with the newest value, only after the writer pauses', async () => {
    const { result, rerender, save } = renderAutosave('Rain')

    rerender({ value: 'Rain on' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEFAULT_AUTOSAVE_DELAY - 1)
    })
    expect(save).not.toHaveBeenCalled()

    // The second keystroke restarts the clock rather than queueing a second write.
    rerender({ value: 'Rain on tin' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEFAULT_AUTOSAVE_DELAY - 1)
    })
    expect(save).not.toHaveBeenCalled()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })

    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith('Rain on tin')
    expect(result.current).toBe('saved')
  })

  it('honours a custom delay', async () => {
    const { rerender, save } = renderAutosave('Rain', { delay: 100 })

    rerender({ value: 'Rain on' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(99)
    })
    expect(save).not.toHaveBeenCalled()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(save).toHaveBeenCalledWith('Rain on')
  })

  it('forgets an edit that is put back the way it was', async () => {
    const { rerender, save } = renderAutosave('Rain on tin roofs')

    rerender({ value: 'Rain on tin roofs.' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEFAULT_AUTOSAVE_DELAY / 2)
    })

    rerender({ value: 'Rain on tin roofs' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEFAULT_AUTOSAVE_DELAY * 2)
    })

    expect(save).not.toHaveBeenCalled()
  })
})

describe('status', () => {
  it('reports saving while the write is in flight, then saved', async () => {
    let finish: () => void = () => {}
    const save = vi.fn(
      (_value: string) =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    const { result, rerender } = renderAutosave('Rain', { save })

    rerender({ value: 'Rain on' })
    expect(result.current).toBe('idle')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEFAULT_AUTOSAVE_DELAY)
    })
    expect(result.current).toBe('saving')

    await act(async () => {
      finish()
    })
    await settle()
    expect(result.current).toBe('saved')
  })

  it('stops claiming "saved" the moment the text changes again', async () => {
    const { result, rerender } = renderAutosave('Rain')

    rerender({ value: 'Rain on' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEFAULT_AUTOSAVE_DELAY)
    })
    expect(result.current).toBe('saved')

    rerender({ value: 'Rain on tin' })
    expect(result.current).toBe('idle')
  })
})

describe('a failed write', () => {
  it('keeps the text dirty and retries on the next edit instead of claiming success', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const save = vi
      .fn()
      .mockRejectedValueOnce(new Error('database closed'))
      .mockResolvedValue(undefined)
    const { result, rerender } = renderAutosave('Rain', { save })

    rerender({ value: 'Rain on' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEFAULT_AUTOSAVE_DELAY)
    })

    expect(result.current).toBe('idle')
    expect(logged).toHaveBeenCalled()

    // The next keystroke retries, because the baseline never advanced.
    rerender({ value: 'Rain on tin' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEFAULT_AUTOSAVE_DELAY)
    })

    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith('Rain on tin')
    expect(result.current).toBe('saved')

    logged.mockRestore()
  })
})

describe('ordering', () => {
  it('queues a later write behind a slow earlier one rather than letting it overtake', async () => {
    const finish: Array<() => void> = []
    const save = vi.fn(
      (_value: string) =>
        new Promise<void>((resolve) => {
          finish.push(resolve)
        }),
    )
    const { rerender } = renderAutosave('Rain', { save })

    rerender({ value: 'Rain on' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEFAULT_AUTOSAVE_DELAY)
    })
    expect(save).toHaveBeenCalledTimes(1)

    rerender({ value: 'Rain on tin' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEFAULT_AUTOSAVE_DELAY)
    })

    // The first write is still open, so the second waits its turn — the two cannot land out
    // of order and leave the row holding stale text.
    expect(save).toHaveBeenCalledTimes(1)

    await act(async () => {
      finish[0]()
    })
    await settle()
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith('Rain on tin')

    await act(async () => {
      finish[1]()
    })
    await settle()
  })
})

describe('unmount', () => {
  it('writes a pending edit rather than dropping it', async () => {
    // Real timers: the flush is a promise, and `waitFor` needs a clock that moves.
    vi.useRealTimers()

    const save = vi.fn((_value: string) => Promise.resolve())
    const { rerender, unmount } = renderAutosave('Rain', { save })

    rerender({ value: 'Rain on tin' })
    unmount()

    await waitFor(() => expect(save).toHaveBeenCalledWith('Rain on tin'))
    expect(save).toHaveBeenCalledTimes(1)
  })
})
