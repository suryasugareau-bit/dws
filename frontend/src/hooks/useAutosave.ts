/**
 * Debounced autosave (Phase 3) — the one place that decides *when* an edit is written.
 *
 * ## Why a hook rather than a timer inside the editor
 *
 * "Save 800 ms after the writer stops typing" is a policy, not a rendering detail. The prose
 * editor needs it now; the outline's title fields and the compendium's description fields will
 * need the same thing later. Keeping the policy here means the delay, the in-flight
 * bookkeeping and the status vocabulary cannot drift between surfaces — and it can be tested
 * without a DOM, a scene, or a database.
 *
 * ## The contract
 *
 *  - **The value the hook mounted with is already saved.** `savedRef` starts as that value, so
 *    opening a scene does not write the row back to itself, and an edit that is undone before
 *    the delay cancels its own write — a writer who types a word and deletes it again causes
 *    no I/O at all.
 *  - **One write per pause.** Every change clears the previous timer, so a burst of keystrokes
 *    collapses into a single save carrying the newest value.
 *  - **Writes are serialised.** A slow save is not overtaken by a later one: each write queues
 *    behind the previous, so the row ends up holding the newest text rather than whichever
 *    promise happened to resolve last.
 *  - **Unmount flushes.** Switching scenes — or closing the tab — with a write still pending
 *    would silently drop the last few keystrokes, so the cleanup writes them immediately. That
 *    flush is silent: there is no component left to tell.
 *  - **A failed save is not a lost edit.** The rejection is logged, the status drops back to
 *    `idle`, and the baseline is *not* advanced, so the next keystroke (or the next unmount)
 *    retries with the same text — which is still in the editor, because nothing here owns it.
 *    A visible failure state would need a fourth status and a retry affordance; that is
 *    deliberately out of scope until there is a surface that can offer one.
 *
 * ## What it deliberately does not do
 *
 * No throttling (one save per pause, and pauses are short), no "save on blur" (the editor
 * keeps the textarea focused while writing), no conflict resolution against another tab (last
 * write wins, as everywhere else in `DATA_MODEL.md` §3.2), and no persistence of the status
 * itself — "saved" is a claim about this session's newest write, not a stored flag.
 */
import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * What the writer is told, and the only three things they are told.
 *
 * `idle` means "nothing pending and nothing written yet" — the untouched scene, and also the
 * state an edit returns to between the keystroke and the write, so `Saved ✓` never lingers
 * over text that has changed since.
 */
export type AutosaveStatus = 'idle' | 'saving' | 'saved'

/** 800 ms: long enough that ordinary typing never schedules a write, short enough to feel live. */
export const DEFAULT_AUTOSAVE_DELAY = 800

/**
 * The write itself. A returned promise is awaited (so `saving` lasts as long as the write
 * does); a plain return value is fine too, for a caller with nothing to await.
 */
export type AutosaveWriter<T> = (value: T) => unknown

/**
 * Debounces `save(value)` by `delay` ms and reports where the write has got to.
 *
 * `value` is compared with `Object.is`, so callers should pass something stable per edit — a
 * string for prose, an object only when it is genuinely rebuilt on every change.
 */
export function useAutosave<T>(
  value: T,
  save: AutosaveWriter<T>,
  delay: number = DEFAULT_AUTOSAVE_DELAY,
): AutosaveStatus {
  const [status, setStatus] = useState<AutosaveStatus>('idle')

  // `save` is usually an inline closure, so it is kept in a ref: a new identity on every
  // render must not restart the timer the writer is waiting on.
  const saveRef = useRef(save)
  const valueRef = useRef(value)
  /** The value the database already holds. Advanced only by a write that landed. */
  const savedRef = useRef(value)

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Tail of the write queue — every save chains onto it, so writes cannot overlap. */
  const queueRef = useRef<Promise<void>>(Promise.resolve())
  /** Id of the newest write; an older completion must not announce itself over it. */
  const runRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    saveRef.current = save
    valueRef.current = value
  }, [save, value])

  /**
   * Queues one write of `payload`.
   *
   * `announce` is false for the unmount flush and for nothing else: a component that is
   * already gone has no status to show, and setting state on it would be a leak.
   */
  const write = useCallback((payload: T, announce: boolean) => {
    const run = ++runRef.current

    if (announce && mountedRef.current) setStatus('saving')

    const settled = queueRef.current.then(async () => {
      try {
        await saveRef.current(payload)
      } catch (cause) {
        // Keep the baseline where it was: the text is still in the editor and still dirty,
        // so the next edit retries instead of pretending the row is up to date.
        console.error('[useAutosave] save failed — the text is still in the editor', cause)
        if (announce && mountedRef.current && run === runRef.current) setStatus('idle')
        return
      }

      // Writes are serialised, so the last one to settle is what the row holds.
      savedRef.current = payload
      if (announce && mountedRef.current && run === runRef.current) setStatus('saved')
    })

    queueRef.current = settled
  }, [])

  // The debounce. Re-runs on every change, which is exactly what clears the previous timer.
  useEffect(() => {
    if (Object.is(value, savedRef.current)) {
      // The mounted value, or an edit undone before it was ever written — nothing to do.
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      return
    }

    // A pending edit is not "saved" any more, whatever the last write said.
    if (mountedRef.current) setStatus('idle')

    const timer = setTimeout(() => {
      timerRef.current = null
      write(value, true)
    }, delay)
    timerRef.current = timer

    return () => {
      clearTimeout(timer)
      if (timerRef.current === timer) timerRef.current = null
    }
  }, [value, delay, write])

  // The flush. Declared after the debounce effect so React's cleanups run timer-first, and
  // `mountedRef` is restored here because StrictMode unmounts and remounts in development.
  useEffect(() => {
    mountedRef.current = true

    return () => {
      mountedRef.current = false

      if (timerRef.current !== null) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }

      const pending = valueRef.current
      if (Object.is(pending, savedRef.current)) return

      // Claim it before writing: a second cleanup (StrictMode, or a fast remount) must not
      // queue the same text twice.
      savedRef.current = pending
      write(pending, false)
    }
  }, [write])

  return status
}

