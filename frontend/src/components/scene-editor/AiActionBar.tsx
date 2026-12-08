/**
 * The AI bar under the prose (Phase 3).
 *
 * One textarea, one model dropdown, Send, and an Abort that only exists while a request is open.
 * The bar owns *no* stream state: every delta goes straight into `useAiStore`, which is the single
 * place the buffers live, so a reasoning pane and a prose pane read the same text without the bar
 * having to hand it over.
 *
 * The wiring, in the order it happens:
 *  1. `startStream(model, controller)` — clears the buffers and makes this request the current
 *     one, so anything already on screen from the previous attempt is gone before the first token;
 *  2. a fresh `DeepSeekClient` from the saved provider settings — the key is read from
 *     `localStorage` once per mount, and the client is what refuses to send without one;
 *  3. `client.stream()` with the prompt, the model, the controller's `signal`, and one callback
 *     per channel (`onReasoningDelta` / `onContentDelta` / `onUsage` / `onDone` / `onError`).
 *
 * **Every callback is guarded by controller identity.** `abortStream()`, `setDone()`, `setError()`
 * and `reset()` all drop the store's controller, so `current()` goes false the moment this stream
 * stops being the one the store is following — and a token that arrives afterwards is dropped
 * instead of being appended to whatever the writer is doing now. Without that check, an abort
 * followed by a quick second Send is enough to mix two answers together.
 *
 * **An abort is not a failure.** The client resolves the partial result rather than throwing, the
 * store has already returned to `idle` with the buffers intact, and the reader keeps the text that
 * arrived — no error, nothing to dismiss. The one place an abort *can* surface as a throw is the
 * window between the client's pre-flight check and its first write (a drop mid-payload), so the
 * catch below treats an aborted signal as "stopped", not as "failed".
 *
 * **Two things the bar tells the writer rather than doing quietly.** The `deepseek-v4-pro` badge
 * exists because that tier ignores `temperature` / `top_p` (`ignoresSamplingParams`): a control the
 * model cannot hear is worth a sentence next to the control. And switching models *mid-stream*
 * asks first, because changing the dropdown would otherwise silently cost the writer the answer
 * they are watching — the confirmation aborts, then switches, and cancelling leaves the run alone.
 */
import { useId, useState } from 'react'

import { DEFAULT_MODEL, DeepSeekClient, normalizeError } from '@/ai/deepseek-client'
import { DeepSeekAbortError } from '@/ai/errors'
import { ignoresSamplingParams, type CanonicalModelId } from '@/ai/types'
import { loadProviderConfig } from '@/components/provider-settings/provider-config.storage'
import {
  PROVIDER_MODEL_OPTIONS,
  type ProviderConfig,
} from '@/components/provider-settings/provider-config.types'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { selectAiStatus, useAiStore } from '@/store/useAiStore'

export interface AiActionBarProps {
  /** DI seam: defaults to the saved config (`dws.provider-config.v1`). */
  config?: ProviderConfig
  /** DI seam: tests inject a stub; production builds a real `DeepSeekClient`. */
  createClient?: (config: ProviderConfig) => DeepSeekClient
}

function defaultCreateClient(config: ProviderConfig): DeepSeekClient {
  return new DeepSeekClient({
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
    defaultModel: config.model,
  })
}

/** Typed DeepSeek errors already carry a readable `name` and `message`; never the key. */
function describeError(error: unknown): string {
  const normalized = normalizeError(error)
  return `${normalized.name}: ${normalized.message}`
}

export function AiActionBar({
  config: injectedConfig,
  createClient = defaultCreateClient,
}: AiActionBarProps = {}) {
  // Read once per mount: the bar works from the settings that were saved when it appeared, and
  // re-reading `localStorage` on every keystroke would be noise.
  const [config] = useState<ProviderConfig>(() => injectedConfig ?? loadProviderConfig())
  const [prompt, setPrompt] = useState('')
  // `deepseek-flash` by default — the cheap tier — even when the saved config names the pro tier:
  // this dropdown is a per-request choice, not an edit of the settings.
  const [model, setModel] = useState<CanonicalModelId>(DEFAULT_MODEL)
  // A model chosen while a stream is open waits here until the writer confirms the switch.
  const [pendingModel, setPendingModel] = useState<CanonicalModelId | null>(null)

  const modelCaveatId = useId()

  const status = useAiStore(selectAiStatus)
  const error = useAiStore((state) => state.error)
  const contentLength = useAiStore((state) => state.contentBuffer.length)

  const startStream = useAiStore((state) => state.startStream)
  const appendReasoning = useAiStore((state) => state.appendReasoning)
  const appendContent = useAiStore((state) => state.appendContent)
  const setUsage = useAiStore((state) => state.setUsage)
  const setDone = useAiStore((state) => state.setDone)
  const setError = useAiStore((state) => state.setError)
  const abortStream = useAiStore((state) => state.abortStream)

  const streaming = status === 'streaming'
  const missingKey = config.apiKey.trim() === ''
  const empty = prompt.trim() === ''
  // A reasoning tier that ignores `temperature` / `top_p`: the writer deserves to know before
  // they go looking for a creativity knob that is not connected.
  const samplingIgnored = ignoresSamplingParams(model)

  /**
   * The dropdown is controlled, so *not* calling `setModel` here is what keeps the old model on
   * screen while the question is open — no revert logic, no second source of truth.
   */
  function chooseModel(next: CanonicalModelId): void {
    if (next === model) return

    if (streaming) {
      setPendingModel(next)
      return
    }

    setModel(next)
  }

  function confirmModelSwitch(): void {
    const next = pendingModel
    setPendingModel(null)
    if (next === null) return

    // The confirmation exists precisely so this is allowed to cost the writer the run: they were
    // told. `abortStream()` keeps whatever text already arrived, so the answer is not lost, only
    // stopped — and the next Send goes to the model they just picked.
    abortStream()
    setModel(next)
  }

  function cancelModelSwitch(): void {
    setPendingModel(null)
  }

  async function send(): Promise<void> {
    const text = prompt.trim()
    if (text === '' || streaming) return

    const controller = new AbortController()
    startStream(model, controller)

    /** `true` while this request is still the one the store is following. */
    const current = (): boolean => useAiStore.getState().abortController === controller

    try {
      const client = createClient(config)
      await client.stream({
        messages: [{ role: 'user', content: text }],
        model,
        signal: controller.signal,
        callbacks: {
          onReasoningDelta: (delta) => {
            if (current()) appendReasoning(delta)
          },
          onContentDelta: (delta) => {
            if (current()) appendContent(delta)
          },
          onUsage: (usage) => {
            if (current()) setUsage(usage)
          },
          onDone: () => {
            if (current()) setDone()
          },
          onError: (failure) => {
            if (current()) setError(failure)
          },
        },
      })
    } catch (failure) {
      if (!current()) return

      // An abort that raced the first write reaches here as a `DeepSeekAbortError`. It is still a
      // decision, not a failure: settle to `idle` with the buffers as they are, so the partial
      // answer stays on screen and the writer gets no red message for pressing their own button.
      if (controller.signal.aborted || normalizeError(failure) instanceof DeepSeekAbortError) {
        setDone()
        return
      }

      // Setup failures (blank key, 401, unreachable host) throw before any callback runs.
      setError(failure)
    }
  }

  // While a request is open the bar says so; afterwards it reports how much arrived. The answer
  // itself is in `AiOutputPane`, but the count is what tells a writer who just pressed Abort how
  // much of the run they actually got to keep.
  const statusLine = streaming
    ? 'Streaming…'
    : contentLength === 0
      ? ''
      : `${contentLength} ${contentLength === 1 ? 'character' : 'characters'} received`

  return (
    <div className="ai-bar">
      <label className="ai-bar__label" htmlFor="ai-bar-prompt">
        Prompt
      </label>
      <textarea
        id="ai-bar-prompt"
        className="ai-bar__prompt"
        value={prompt}
        rows={3}
        placeholder="Ask for a rewrite, a description, the next line…"
        onChange={(event) => setPrompt(event.target.value)}
      />

      <div className="ai-bar__controls">
        <label className="ai-bar__label" htmlFor="ai-bar-model">
          Model
        </label>
        <select
          id="ai-bar-model"
          className="ai-bar__model"
          value={model}
          onChange={(event) => chooseModel(event.target.value as CanonicalModelId)}
          // The caveat is attached to the control it describes, so it is announced where the
          // choice is made instead of being decoration further down the bar.
          aria-describedby={samplingIgnored ? modelCaveatId : undefined}
        >
          {/* Built from the canonical list — there is no legacy alias string in the UI to regress to. */}
          {PROVIDER_MODEL_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>

        {/* Informational, not an error: the tier works, it just cannot hear `temperature`. */}
        {samplingIgnored ? (
          <span className="ai-bar__badge" id={modelCaveatId}>
            Reasoner ignores temperature/top_p.
          </span>
        ) : null}

        <button
          type="button"
          className="ai-bar__send"
          onClick={() => {
            void send()
          }}
          disabled={streaming || empty || missingKey}
        >
          Send
        </button>

        {/* Only while a request is open: an idle Abort would be a dead button. */}
        {streaming ? (
          <button type="button" className="ai-bar__abort" onClick={abortStream}>
            Abort
          </button>
        ) : null}
      </div>

      {missingKey ? (
        <p className="ai-bar__hint">Add an API key in provider settings to send a prompt.</p>
      ) : null}

      {error === null ? null : (
        <p className="ai-bar__error" role="alert">
          {describeError(error)}
        </p>
      )}

      <p className="ai-bar__status" role="status">
        {statusLine}
      </p>

      {/* Mounted only while a switch is waiting on an answer, so there is no state to reset. */}
      <ConfirmDialog
        open={pendingModel !== null}
        heading="Switch models?"
        message="Switching models will abort the current response. Continue?"
        confirmLabel="Switch model"
        onConfirm={confirmModelSwitch}
        onCancel={cancelModelSwitch}
      />
    </div>
  )
}

