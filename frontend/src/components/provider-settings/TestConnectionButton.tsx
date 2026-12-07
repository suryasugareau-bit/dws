/**
 * "Test connection" probe for the provider settings screen (Phase 1).
 *
 * The cheapest honest test the API allows: one non-streaming `complete()` capped at
 * four output tokens with a prompt that has exactly one correct answer. That proves
 * the base URL, the key, the model ID and the response schema in a single request
 * that costs a rounding error — and the readout shows the price, so the estimate in
 * `cost.ts` can be sanity-checked against a real bill.
 *
 * Two choices worth naming:
 *  - **`retry: false`.** A probe measures one attempt; the client's exponential
 *    backoff would silently turn a dead endpoint into "connected after 7 s".
 *  - **The failure text is the typed error's `name` + `message`.** DeepSeek errors
 *    never embed the key, and the config is never logged — only its redacted view
 *    would be, and this component does not log at all.
 */
import { useState } from 'react'

import { formatUsd } from '@/ai/cost'
import { DeepSeekClient, normalizeError } from '@/ai/deepseek-client'

import type { ProviderConfig } from './provider-config.types'

/** Answer we ask for; any other reply still proves the round trip works. */
const PROBE_PROMPT = 'Respond with exactly: OK'

/** Enough room for "OK" plus a stray token, and cheap enough to be free. */
const PROBE_MAX_TOKENS = 4

type ProbeStatus = 'idle' | 'running' | 'success' | 'error'

interface ProbeSuccess {
  latencyMs: number
  model: string
  costUsd: number
  reply: string
}

interface ProbeFailure {
  name: string
  message: string
}

export interface TestConnectionButtonProps {
  config: ProviderConfig
  /** DI seam: tests inject a stub; production builds a real `DeepSeekClient`. */
  createClient?: (config: ProviderConfig) => DeepSeekClient
  /** Clock seam for the latency readout; defaults to `performance.now()`. */
  now?: () => number
}

function defaultCreateClient(config: ProviderConfig): DeepSeekClient {
  return new DeepSeekClient({
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
    defaultModel: config.model,
  })
}

function defaultNow(): number {
  return typeof performance === 'undefined' ? Date.now() : performance.now()
}

export function TestConnectionButton({
  config,
  createClient = defaultCreateClient,
  now = defaultNow,
}: TestConnectionButtonProps) {
  const [status, setStatus] = useState<ProbeStatus>('idle')
  const [success, setSuccess] = useState<ProbeSuccess | null>(null)
  const [failure, setFailure] = useState<ProbeFailure | null>(null)

  const missingKey = config.apiKey.trim() === ''
  const busy = status === 'running'

  async function runProbe() {
    if (busy || missingKey) return

    setStatus('running')
    setSuccess(null)
    setFailure(null)

    const startedAt = now()

    try {
      const client = createClient(config)
      const completion = await client.complete({
        messages: [{ role: 'user', content: PROBE_PROMPT }],
        model: config.model,
        maxTokens: PROBE_MAX_TOKENS,
        temperature: 0,
        retry: false,
      })

      setSuccess({
        latencyMs: Math.max(0, Math.round(now() - startedAt)),
        model: completion.model,
        costUsd: completion.cost.totalUsd,
        reply: completion.content.trim(),
      })
      setStatus('success')
    } catch (error) {
      const normalized = normalizeError(error)
      setFailure({ name: normalized.name, message: normalized.message })
      setStatus('error')
    }
  }

  return (
    <div className="test-connection">
      <button
        type="button"
        onClick={() => {
          void runProbe()
        }}
        disabled={busy || missingKey}
      >
        {busy ? 'Testing…' : 'Test connection'}
      </button>

      {missingKey ? (
        <p className="test-connection__hint">Add an API key to run the connection test.</p>
      ) : null}

      {status === 'success' && success !== null ? (
        <p className="test-connection__result" role="status">
          Connected in {success.latencyMs} ms — {success.model} — {formatUsd(success.costUsd)}
          {success.reply === '' ? '' : ` — reply: ${success.reply}`}
        </p>
      ) : null}

      {status === 'error' && failure !== null ? (
        <p className="test-connection__error" role="alert">
          {failure.name}: {failure.message}
        </p>
      ) : null}
    </div>
  )
}
