/**
 * The AI stream, in one place (Phase 3).
 *
 * A stream is *transient* — it belongs to the request that is running, not to the database and
 * not to `localStorage`. `DATA_MODEL.md` §1 says a value that must survive a reload belongs to
 * exactly one stored row; half an answer does not, so nothing here is persisted and a reload
 * simply starts from `idle`. This is the same reasoning as `useAppStore`, and it is why both
 * stores are plain in-memory Zustand: a stale stream that came back to life after a reload would
 * be a ghost, not a restored draft.
 *
 * Two buffers, never one. `reasoningBuffer` holds the thinking trace and `contentBuffer` the
 * answer, because `DeepSeekClient.stream()` delivers them on separate callbacks and folding them
 * into a single string would destroy the distinction the UI needs (grey reasoning pane beside
 * serif prose). Neither is trimmed, re-ordered or de-duplicated: each delta is appended exactly
 * as the API sent it, so concatenating the buffers always reproduces the stream.
 *
 * `status` has three values and no `'done'`:
 *  - `'idle'` — nothing in flight. Also the state a finished stream returns to: the answer *is*
 *    the result, so "finished" needs no separate flag, and the Send button is enabled again.
 *  - `'streaming'` — a request is open; `abortController` is the way to stop it.
 *  - `'error'` — the last attempt failed; `error` holds the raw thrown value (typed DeepSeek
 *    errors included) so a caller can decide how to phrase it, and the partial buffers are
 *    **kept** — text that already arrived is still the writer's, and discarding it on a dropped
 *    connection is the one thing a writing app must never do.
 *
 * **Stale streams.** Nothing in here decides which stream a delta belongs to; that is the
 * caller's job, and it is a one-line check — `useAiStore.getState().abortController === controller`
 * — because `abortStream()`, `setDone()`, `setError()` and `reset()` all *drop* the controller
 * they stopped. A caller that guards with that identity can never write a cancelled stream's
 * tokens into a new one's buffers (see `AiActionBar`).
 */
import { create } from 'zustand'

import type { CanonicalModelId, DeepSeekUsage } from '@/ai/types'

/** Where the current request has got to. */
export type AiStatus = 'idle' | 'streaming' | 'error'

export interface AiState {
  /** `'idle'` (nothing in flight), `'streaming'`, or `'error'` (the last attempt failed). */
  status: AiStatus
  /** The model the *current* stream was started with, or `null` when nothing has run. */
  model: CanonicalModelId | null
  /** Concatenated `reasoning_content` deltas — the thinking trace. */
  reasoningBuffer: string
  /** Concatenated `content` deltas — the answer itself. */
  contentBuffer: string
  /** `usage` as reported by the API's terminal chunk, or `null` before it arrives. */
  usage: DeepSeekUsage | null
  /** The raw value the last attempt threw, or `null`. Untyped on purpose: see the module note. */
  error: unknown
  /** The live request's controller, or `null` when no request is open. */
  abortController: AbortController | null

  /** Stops any open stream, then returns every field to its initial value. */
  reset: () => void
  /** Opens a stream: clears the buffers, records the model and adopts the controller. */
  startStream: (model: CanonicalModelId, controller: AbortController) => void
  /** Appends one reasoning delta. Empty deltas are ignored. */
  appendReasoning: (text: string) => void
  /** Appends one content delta. Empty deltas are ignored. */
  appendContent: (text: string) => void
  /** Records the terminal usage chunk (or `null` to clear it). */
  setUsage: (usage: DeepSeekUsage | null) => void
  /** Returns to `idle` after a successful stream, keeping the buffers and the usage. */
  setDone: () => void
  /** Marks the attempt failed, keeping whatever text already arrived. */
  setError: (error: unknown) => void
  /** Aborts the live request, keeps the partial buffers, and returns to `idle`. */
  abortStream: () => void
}

/** The fields `reset()` restores, named once so the initial state and the reset cannot drift. */
type AiSnapshot = Pick<
  AiState,
  'status' | 'model' | 'reasoningBuffer' | 'contentBuffer' | 'usage' | 'error' | 'abortController'
>

/** The one description of "no stream", shared by the initial state and `reset()`. */
const EMPTY_STREAM: AiSnapshot = {
  status: 'idle',
  model: null,
  reasoningBuffer: '',
  contentBuffer: '',
  usage: null,
  error: null,
  abortController: null,
}

export const useAiStore = create<AiState>()((set, get) => ({
  ...EMPTY_STREAM,

  reset: () => {
    // Stop first: a stream left running would keep appending into the fresh buffers, which is
    // exactly the bug a "start over" button is supposed to prevent.
    get().abortStream()
    set({ ...EMPTY_STREAM })
  },

  startStream: (model, controller) =>
    set({
      status: 'streaming',
      model,
      // A new stream is a new answer: last attempt's text, usage and error must not bleed in.
      reasoningBuffer: '',
      contentBuffer: '',
      usage: null,
      error: null,
      abortController: controller,
    }),

  appendReasoning: (text) => {
    if (text === '') return
    set((state) => ({ reasoningBuffer: state.reasoningBuffer + text }))
  },

  appendContent: (text) => {
    if (text === '') return
    set((state) => ({ contentBuffer: state.contentBuffer + text }))
  },

  setUsage: (usage) => set({ usage }),

  // The text stays: `idle` means "not in flight", not "nothing to show". Dropping the controller
  // is what tells a late callback that this stream is over.
  setDone: () => set({ status: 'idle', abortController: null }),

  setError: (error) => set({ status: 'error', error, abortController: null }),

  abortStream: () => {
    const { abortController } = get()
    if (abortController === null) return

    // Fire the signal **first**, so the client stops draining before the store lets go of the
    // controller: any delta that was already in flight then fails the caller's identity check and
    // is dropped, instead of landing in a stream the writer has already walked away from.
    abortController.abort()

    // Deliberately a partial write: `reasoningBuffer`, `contentBuffer`, `usage` and `model` are
    // **not** touched. Aborting stops the request, it does not unsay what the model already said —
    // half a paragraph the writer can keep is the whole reason Abort exists. Not `'error'` either:
    // the writer asked for this, so nothing red appears and no message has to be dismissed.
    set({ status: 'idle', error: null, abortController: null })
  },
}))

/*
 * Selectors, for components that need one field each — same reason as `useAppStore`: a bare
 * `useAiStore()` re-renders on every change of every field, and during a stream that is once per
 * token. To read several fields at once, wrap them in `useShallow(...)` from
 * `zustand/react/shallow`.
 */
export const selectAiStatus = (state: AiState): AiStatus => state.status

/** The one question the UI asks most: is a request open? */
export const selectIsStreaming = (state: AiState): boolean => state.status === 'streaming'

