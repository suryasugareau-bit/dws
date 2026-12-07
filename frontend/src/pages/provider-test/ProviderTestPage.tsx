/**
 * `/dev/provider-test` — the raw DeepSeek harness (Phase 1, Step 1.13).
 *
 * Seven sections, each proving a different layer end to end:
 *
 *  1. **config check** — model, base URL and the key masked to `sk-…last4`;
 *  2. **non-streaming** — `complete()` with `Say hello in one sentence`, showing
 *     `content`, `reasoning_content`, `usage` and the priced cost;
 *  3. **streaming** — two live panes: the reasoning trace (grey, mono) beside the
 *     answer (serif), because folding them into one buffer is exactly what the
 *     client refuses to do;
 *  4. **abort** — stops an in-flight stream and reports `aborted`, leaving the
 *     partial text in the panes;
 *  5. **error simulation** — 401 / 429 / abort, answered by a stand-in `fetch`
 *     (see `harness.ts`) so the typed errors, `retryable` and `retryAfterMs` are
 *     the production ones;
 *  6. **session summary** — `SessionUsageTracker.summary()`;
 *  7. **model switch** — `deepseek-flash` ⇄ `deepseek-v4-pro` for this page only.
 *
 * Dev-only by construction: a production build redirects the route to `/`, so a
 * shipped bundle contains no harness and no way to spend money from a debug screen.
 * Every failure renders inline, next to the control that caused it, so one failed
 * probe never hides the previous success.
 */
import { useRef, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'

import { formatUsd, splitPromptTokens } from '@/ai/cost'
import { normalizeError } from '@/ai/deepseek-client'
import { SessionUsageTracker, type RecordableResult } from '@/ai/session-tracker'
import { CANONICAL_MODEL_IDS, type CanonicalModelId, type DeepSeekUsage } from '@/ai/types'
import { loadProviderConfig } from '@/components/provider-settings/provider-config.storage'
import {
  maskApiKey,
  type ProviderConfig,
} from '@/components/provider-settings/provider-config.types'

import {
  NON_STREAMING_PROMPT,
  STREAMING_PROMPT,
  createHarnessClient,
  type HarnessClient,
  type HttpSimulation,
  type SimulationMode,
} from './harness'

export interface ProviderTestPageProps {
  /** DI seam: defaults to the saved config (`dws.provider-config.v1`). */
  config?: ProviderConfig
  /** DI seam: tests inject a stub; production builds a real `DeepSeekClient`. */
  createClient?: (config: ProviderConfig, simulation: SimulationMode) => HarnessClient
  /** DI seam: one tracker per visit unless a parent supplies its own. */
  tracker?: SessionUsageTracker
}

type Phase = 'idle' | 'running' | 'done'

interface Failure {
  name: string
  message: string
}

interface HttpFailure extends Failure {
  retryable: boolean
  retryAfterMs: number | null
}

interface NonStreamingView {
  status: Phase
  content: string
  reasoning: string
  usage: DeepSeekUsage | null
  costUsd: number
  finishReason: string | null
  error: Failure | null
}

interface StreamingView {
  status: Phase
  reasoning: string
  content: string
  usage: DeepSeekUsage | null
  costUsd: number | null
  aborted: boolean
  error: Failure | null
}

interface SimulationView {
  status: Phase
  note: string | null
  error: HttpFailure | null
}

const IDLE_NON_STREAMING: NonStreamingView = {
  status: 'idle',
  content: '',
  reasoning: '',
  usage: null,
  costUsd: 0,
  finishReason: null,
  error: null,
}

const IDLE_STREAMING: StreamingView = {
  status: 'idle',
  reasoning: '',
  content: '',
  usage: null,
  costUsd: null,
  aborted: false,
  error: null,
}

const IDLE_SIMULATION: SimulationView = { status: 'idle', note: null, error: null }

/**
 * Dev guard, deliberately hook-free: a production build never mounts the harness,
 * so no state is created before the redirect.
 */
export function ProviderTestPage(props: ProviderTestPageProps = {}) {
  if (!import.meta.env.DEV) return <Navigate to="/" replace />

  return <ProviderTestHarness {...props} />
}

function ProviderTestHarness({
  config: injectedConfig,
  createClient,
  tracker: injectedTracker,
}: ProviderTestPageProps) {
  // Read once per mount: the harness is a snapshot of the saved config, and
  // re-reading localStorage on every keystroke elsewhere would be noise.
  const [config] = useState<ProviderConfig>(() => injectedConfig ?? loadProviderConfig())
  const [model, setModel] = useState<CanonicalModelId>(config.model)
  const [fallbackTracker] = useState(() => new SessionUsageTracker())
  const tracker = injectedTracker ?? fallbackTracker

  const makeClient = createClient ?? createHarnessClient
  const abortRef = useRef<AbortController | null>(null)

  const [nonStreaming, setNonStreaming] = useState<NonStreamingView>(IDLE_NON_STREAMING)
  const [streaming, setStreaming] = useState<StreamingView>(IDLE_STREAMING)
  const [simulation, setSimulation] = useState<SimulationView>(IDLE_SIMULATION)
  const [session, setSession] = useState(() => ({
    summary: tracker.summary(),
    turns: tracker.turnCount,
  }))

  const ready = config.apiKey.trim() !== ''
  const streamBusy = streaming.status === 'running'
  const simulating = simulation.status === 'running'

  /** Records one call in the session tracker and re-renders the summary. */
  function record(result: RecordableResult): void {
    tracker.recordResult(result)
    setSession({ summary: tracker.summary(), turns: tracker.turnCount })
  }

  /** Turns anything thrown into the two strings the harness shows. */
  function failureOf(error: unknown): Failure {
    const normalized = normalizeError(error)
    return { name: normalized.name, message: normalized.message }
  }

  async function runNonStreaming(): Promise<void> {
    if (nonStreaming.status === 'running') return

    setNonStreaming({ ...IDLE_NON_STREAMING, status: 'running' })

    try {
      const client = makeClient(config, 'none')
      const completion = await client.complete({
        messages: [{ role: 'user', content: NON_STREAMING_PROMPT }],
        model,
        // Deterministic: the harness checks the plumbing, not the prose.
        temperature: 0,
      })

      setNonStreaming({
        status: 'done',
        content: completion.content,
        reasoning: completion.reasoning,
        usage: completion.usage ?? null,
        costUsd: completion.cost.totalUsd,
        finishReason: completion.finishReason,
        error: null,
      })
      record(completion)
    } catch (error) {
      setNonStreaming({ ...IDLE_NON_STREAMING, status: 'done', error: failureOf(error) })
    }
  }

  async function runStream(): Promise<void> {
    if (streamBusy) return

    const controller = new AbortController()
    abortRef.current = controller
    setStreaming({ ...IDLE_STREAMING, status: 'running' })

    try {
      const client = makeClient(config, 'none')
      const result = await client.stream({
        messages: [{ role: 'user', content: STREAMING_PROMPT }],
        model,
        signal: controller.signal,
        callbacks: {
          // Appending per delta is what makes the panes live; on abort these partial
          // strings are simply never cleared.
          onReasoningDelta: (delta) =>
            setStreaming((previous) => ({ ...previous, reasoning: previous.reasoning + delta })),
          onContentDelta: (delta) =>
            setStreaming((previous) => ({ ...previous, content: previous.content + delta })),
        },
      })

      setStreaming((previous) => ({
        ...previous,
        status: 'done',
        usage: result.usage ?? previous.usage,
        costUsd: result.cost?.totalUsd ?? previous.costUsd,
        aborted: controller.signal.aborted,
      }))
      record(result)
    } catch (error) {
      setStreaming((previous) => ({
        ...previous,
        status: 'done',
        aborted: controller.signal.aborted,
        error: failureOf(error),
      }))
    } finally {
      abortRef.current = null
    }
  }

  function abortStream(): void {
    abortRef.current?.abort()
  }

  async function simulateHttp(mode: HttpSimulation): Promise<void> {
    if (simulating) return

    setSimulation({ status: 'running', note: null, error: null })

    try {
      const client = makeClient(config, mode)
      const completion = await client.complete({
        messages: [{ role: 'user', content: NON_STREAMING_PROMPT }],
        model,
        // A canned status must surface now, not after three backoff waits.
        retry: false,
      })

      setSimulation({
        status: 'done',
        note: `No error: the client answered ${completion.model} for ${formatUsd(completion.cost.totalUsd)}.`,
        error: null,
      })
    } catch (error) {
      const normalized = normalizeError(error)
      setSimulation({
        status: 'done',
        note: null,
        error: {
          name: normalized.name,
          message: normalized.message,
          retryable: normalized.retryable,
          retryAfterMs: normalized.retryAfterMs ?? null,
        },
      })
    }
  }

  async function simulateAbort(): Promise<void> {
    if (simulating) return

    // Pre-aborted on purpose: the client's own pre-flight check fires, which is the
    // deterministic half of the abort contract. Section 4 covers the other half
    // (stop mid-stream and keep the partial text).
    const controller = new AbortController()
    controller.abort()
    setSimulation({ status: 'running', note: null, error: null })

    try {
      const client = makeClient(config, 'abort')
      const result = await client.stream({
        messages: [{ role: 'user', content: STREAMING_PROMPT }],
        model,
        signal: controller.signal,
      })

      setSimulation({
        status: 'done',
        note:
          `aborted: ${controller.signal.aborted}` +
          ` · partial: ${result.reasoning.length} reasoning chars, ${result.content.length} content chars`,
        error: null,
      })
    } catch (error) {
      const normalized = normalizeError(error)
      setSimulation({
        status: 'done',
        note: null,
        error: {
          name: normalized.name,
          message: normalized.message,
          retryable: normalized.retryable,
          retryAfterMs: normalized.retryAfterMs ?? null,
        },
      })
    }
  }

  const preserved =
    streaming.status === 'done' && streaming.aborted
      ? `${streaming.reasoning.length} reasoning chars, ${streaming.content.length} content chars kept`
      : 'n/a'

  return (
    <main className="provider-test">
      <h1>Provider test harness</h1>
      <p className="provider-test__hint">
        Dev-only (`import.meta.env.DEV`). A production build redirects this route to{' '}
        <Link to="/">home</Link>.
      </p>

      {ready ? null : (
        <p className="provider-test__hint">
          Add an API key in <Link to="/settings/provider">provider settings</Link> to run the
          harness.
        </p>
      )}

      <section className="provider-test__section" aria-labelledby="provider-test-config">
        <h2 id="provider-test-config">1. Config check</h2>
        <dl className="provider-test__config">
          <dt>model</dt>
          <dd>
            <code>{model}</code>
            {model === config.model ? ' (saved)' : ` (override; saved: ${config.model})`}
          </dd>
          <dt>baseUrl</dt>
          <dd>
            <code>{config.baseUrl}</code>
          </dd>
          <dt>apiKey</dt>
          <dd>
            <code>{maskApiKey(config.apiKey)}</code>
          </dd>
        </dl>
      </section>

      <section className="provider-test__section" aria-labelledby="provider-test-complete">
        <h2 id="provider-test-complete">2. Non-streaming completion</h2>
        <p className="provider-test__prompt">
          prompt: <code>{NON_STREAMING_PROMPT}</code> · model: <code>{model}</code>
        </p>
        <div className="provider-test__actions">
          <button
            type="button"
            onClick={() => {
              void runNonStreaming()
            }}
            disabled={!ready || nonStreaming.status === 'running'}
          >
            {nonStreaming.status === 'running' ? 'Calling…' : 'Run non-streaming'}
          </button>
        </div>

        {nonStreaming.error === null ? null : (
          <p className="provider-test__error" role="alert">
            {nonStreaming.error.name}: {nonStreaming.error.message}
          </p>
        )}

        {nonStreaming.status === 'done' && nonStreaming.error === null ? (
          <div className="provider-test__readout">
            <h3>content</h3>
            <pre className="provider-test__text">{nonStreaming.content}</pre>
            <h3>reasoning_content</h3>
            <pre className="provider-test__text">
              {nonStreaming.reasoning === '' ? '(empty)' : nonStreaming.reasoning}
            </pre>
            <UsageReadout usage={nonStreaming.usage} />
            <p className="provider-test__cost">
              cost: {formatUsd(nonStreaming.costUsd)} · finish_reason:{' '}
              {nonStreaming.finishReason ?? '(none)'}
            </p>
          </div>
        ) : null}
      </section>

      <section className="provider-test__section" aria-labelledby="provider-test-stream">
        <h2 id="provider-test-stream">3. Streaming</h2>
        <p className="provider-test__prompt">
          prompt: <code>{STREAMING_PROMPT}</code> · model: <code>{model}</code>
        </p>
        <div className="provider-test__actions">
          <button
            type="button"
            onClick={() => {
              void runStream()
            }}
            disabled={!ready || streamBusy}
          >
            {streamBusy ? 'Streaming…' : 'Run stream'}
          </button>
        </div>

        {streaming.error === null ? null : (
          <p className="provider-test__error" role="alert">
            {streaming.error.name}: {streaming.error.message}
          </p>
        )}

        <div className="provider-test__panes">
          <section
            className="provider-test__pane provider-test__pane--reasoning"
            aria-label="reasoning_content"
          >
            <h3>reasoning_content</h3>
            <pre className="provider-test__pane-body">{streaming.reasoning}</pre>
          </section>
          <section
            className="provider-test__pane provider-test__pane--content"
            aria-label="content"
          >
            <h3>content</h3>
            <pre className="provider-test__pane-body">{streaming.content}</pre>
          </section>
        </div>

        <UsageReadout usage={streaming.usage} />

        {streaming.costUsd === null ? null : (
          <p className="provider-test__cost">cost: {formatUsd(streaming.costUsd)}</p>
        )}

        <div className="provider-test__abort">
          <h3>4. Abort</h3>
          <div className="provider-test__actions">
            <button type="button" onClick={abortStream} disabled={!streamBusy}>
              Abort
            </button>
          </div>
          <p className="provider-test__abort-readout" role="status">
            aborted: {streaming.aborted ? 'true' : 'false'} · partial preserved: {preserved}
          </p>
        </div>
      </section>

      {/* MORE SECTIONS */}
      <section className="provider-test__section" aria-labelledby="provider-test-simulate">
        <h2 id="provider-test-simulate">5. Error simulation</h2>
        <p className="provider-test__hint">
          Simulations answer locally instead of calling DeepSeek, but they run through the real
          client, so the error class and its flags are the production ones. They are sent with{' '}
          <code>retry: false</code> so a canned status surfaces immediately.
        </p>
        <div className="provider-test__actions">
          <button
            type="button"
            onClick={() => {
              void simulateHttp('http-401')
            }}
            disabled={!ready || simulating}
          >
            Simulate 401
          </button>
          <button
            type="button"
            onClick={() => {
              void simulateHttp('http-429')
            }}
            disabled={!ready || simulating}
          >
            Simulate 429
          </button>
          <button
            type="button"
            onClick={() => {
              void simulateAbort()
            }}
            disabled={!ready || simulating}
          >
            Simulate abort
          </button>
        </div>

        {simulation.error === null ? null : (
          <p className="provider-test__error" role="alert">
            {simulation.error.name}: {simulation.error.message} · retryable:{' '}
            {simulation.error.retryable ? 'true' : 'false'}
            {simulation.error.retryAfterMs === null
              ? ''
              : ` · retryAfterMs: ${simulation.error.retryAfterMs}`}
          </p>
        )}

        {simulation.note === null ? null : (
          <p className="provider-test__simulation-note" role="status">
            {simulation.note}
          </p>
        )}
      </section>

      <section className="provider-test__section" aria-labelledby="provider-test-session">
        <h2 id="provider-test-session">6. Session summary</h2>
        <p className="provider-test__summary" role="status">
          {session.summary}
        </p>
        <p className="provider-test__hint">
          Recorded calls: {session.turns} · from <code>SessionUsageTracker.summary()</code>.
          Simulated calls are not recorded — they spent nothing.
        </p>
      </section>

      <section className="provider-test__section" aria-labelledby="provider-test-model">
        <h2 id="provider-test-model">7. Model switch</h2>
        <fieldset className="provider-test__model">
          <legend>Request model</legend>
          {CANONICAL_MODEL_IDS.map((id) => (
            <label key={id} className="provider-test__model-option">
              <input
                type="radio"
                name="provider-test-model"
                value={id}
                checked={model === id}
                onChange={() => {
                  setModel(id)
                }}
              />
              {id}
            </label>
          ))}
        </fieldset>
        <p className="provider-test__hint">
          Changes the model this page sends, without rewriting your saved settings.
        </p>
      </section>
    </main>
  )
}

/** `usage` block as a definition list; absent usage says so instead of showing zeros. */
function UsageReadout({ usage }: { usage: DeepSeekUsage | null }) {
  if (usage === null) return <p className="provider-test__hint">usage: not reported</p>

  const { cacheHitTokens, cacheMissTokens } = splitPromptTokens(usage)

  return (
    <dl className="provider-test__usage">
      <dt>prompt_tokens</dt>
      <dd>{usage.prompt_tokens}</dd>
      <dt>completion_tokens</dt>
      <dd>{usage.completion_tokens}</dd>
      <dt>total_tokens</dt>
      <dd>{usage.total_tokens}</dd>
      <dt>cache hit / miss</dt>
      <dd>{`${cacheHitTokens} / ${cacheMissTokens}`}</dd>
    </dl>
  )
}

