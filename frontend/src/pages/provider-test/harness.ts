/**
 * Pure helpers behind the `/dev/provider-test` harness (Phase 1, Step 1.13).
 *
 * They live outside `ProviderTestPage.tsx` for two reasons: react-refresh's
 * `only-export-components` rule wants a module that exports components to export
 * *only* components, and every function here is testable without a render.
 *
 * The design rule for the whole harness: a simulation swaps the **transport**, not
 * the client. `createSimulatedFetch()` answers with a synthetic HTTP error, so the
 * real `DeepSeekClient` still parses it, still maps it through
 * `errors.ts#errorFromResponse` and still reports the real `retryable` /
 * `retryAfterMs` flags. A harness that faked the *error objects* would prove
 * nothing about what production does.
 */
import { DeepSeekClient } from '@/ai/deepseek-client'

import type { ProviderConfig } from '@/components/provider-settings/provider-config.types'

/** Section 2 sends exactly this; the UI quotes it, so nobody has to guess. */
export const NON_STREAMING_PROMPT = 'Say hello in one sentence'

/** Section 3 prompt: long enough that deepseek-v4-pro writes a reasoning trace. */
export const STREAMING_PROMPT = 'Explain in three sentences why the sky is blue.'

/**
 * What the harness can fake. `none` is a real request to the real endpoint;
 * `abort` cancels before the first byte; the two `http-*` modes answer locally.
 */
export type SimulationMode = 'none' | 'http-401' | 'http-429' | 'abort'

/** The modes that answer with a synthetic HTTP error instead of the network. */
export type HttpSimulation = 'http-401' | 'http-429'

/** `Retry-After` the simulated 429 sends (seconds), so the client can honour it. */
export const SIMULATED_RETRY_AFTER_SECONDS = '1'

/**
 * The client surface the harness drives. `DeepSeekClient` satisfies it
 * structurally, and tests pass a two-function stub instead of a network.
 */
export type HarnessClient = Pick<DeepSeekClient, 'complete' | 'stream'>

/**
 * A `fetch` that answers with a synthetic error body instead of going anywhere.
 *
 * The body is shaped like DeepSeek's own (`{ error: { message, type, code } }`) so
 * `payloadFromBody()` in `errors.ts` extracts the message exactly as it would for a
 * real 401, and the 429 carries `Retry-After` so `retryAfterMs` is non-zero.
 */
export function createSimulatedFetch(simulation: HttpSimulation): typeof fetch {
  const status = simulation === 'http-401' ? 401 : 429

  return async () =>
    new Response(
      JSON.stringify({
        error: {
          message: `Simulated HTTP ${status} from the dev harness — no request left the browser.`,
          type: 'simulated_error',
          code: `sim_${status}`,
        },
      }),
      {
        status,
        headers: {
          'Content-Type': 'application/json',
          ...(status === 429 ? { 'Retry-After': SIMULATED_RETRY_AFTER_SECONDS } : {}),
        },
      },
    )
}

/**
 * Builds the client for one run.
 *
 * `simulation` only chooses the transport; the request body, the streaming parser,
 * the schema validation and the error mapping are all the production ones. A blank
 * key is *not* papered over with a placeholder — the client's own `DeepSeekAuthError`
 * is what the harness is there to surface.
 */
export function createHarnessClient(
  config: ProviderConfig,
  simulation: SimulationMode,
): DeepSeekClient {
  const fetchImpl =
    simulation === 'http-401' || simulation === 'http-429'
      ? createSimulatedFetch(simulation)
      : undefined

  return new DeepSeekClient({
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
    defaultModel: config.model,
    ...(fetchImpl === undefined ? {} : { fetchImpl }),
  })
}
