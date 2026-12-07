# DWS frontend (Phase 1)

React 18 + TypeScript + Vite single-page app for **DeepSeek Writing Studio**.
The app is *additive*: the legacy PyQt5 desktop application in the repository root is neither
replaced nor modified by anything under here.

```bash
npm install        # Node 20.19+ / 22.12+
npm run dev        # Vite dev server -> http://localhost:5173
npm run typecheck  # tsc -b (the required gate)
npm test           # Vitest (jsdom + fake-indexeddb)
npm run build      # typecheck + production bundle -> dist/
npm run lint       # Oxlint
```

- Full developer guide — toolchain, scripts, running this side by side with the PyQt app, and the
  DeepSeek rules: [`../README-dev.md`](../README-dev.md) (section 4.4).
- Repository map, fragile areas and Phase 0 boundaries: [`../ARCHITECTURE.md`](../ARCHITECTURE.md).
- Persisted schema — IndexedDB `dws` and the `localStorage` provider record: [`../DATA_MODEL.md`](../DATA_MODEL.md).
- DeepSeek secrets live in the repository-root `.env` — never in `src/`.

Source layout (Phase 1 skeleton):

```
src/
├── App.tsx                        # route table + shell (nav, `Routes`)
├── App.test.tsx                   # Vitest route tests (renders App in a MemoryRouter, `@` alias)
├── main.tsx                       # React root + BrowserRouter
├── ai/                            # DeepSeek client
│   ├── types.ts                   # wire types + Zod schemas (canonical model IDs only)
│   ├── deepseek-client.ts         # complete() / completeJson<T>() / stream() + consumeSseStream()
│   ├── cost.ts                    # estimateCost() → CostBreakdown (rates come from config/)
│   ├── session-tracker.ts         # SessionUsageTracker — per-session token + spend totals
│   ├── errors.ts                  # typed error hierarchy + errorFromResponse() / normalizeError()
│   ├── retry.ts                   # withRetry<T>() — exponential backoff, Retry-After, abort-aware
│   ├── prompt/model-limits.ts     # MODEL_LIMITS — context window + max output per model
│   └── __tests__/                 # MSW-backed client tests (complete + SSE stream + retry), types,
│                                  #   cost, errors, session tracker, model limits
├── components/provider-settings/   # provider settings screen
│   ├── ProviderSettingsPage.tsx    # /settings/provider — composition of the four below
│   ├── ProviderSettingsForm.tsx    # controlled, storage-blind form (noValidate)
│   ├── ApiKeyField.tsx             # masked key input: reveal toggle, clear, standing warning
│   ├── TestConnectionButton.tsx    # complete() probe → latency + model + cost
│   ├── useProviderConfig.ts        # draft / persisted / errors, isDirty, save(), clearApiKey()
│   ├── provider-config.types.ts    # ProviderConfigSchema (Zod), validation, redaction helpers
│   ├── provider-config.storage.ts  # one versioned localStorage record; never throws
│   └── __tests__/                  # schema + redaction, storage, hook, page (RTL), probe (mocked client)
├── config/                        # DeepSeek pricing table (rates live here and nowhere else)
├── data/                          # IndexedDB persistence (schema documented in ../DATA_MODEL.md)
│   ├── db.ts                      # `dws` database: version 1, store `projectAiSettings` (key: projectId)
│   ├── project-ai-settings.ts     # ProjectAiSettingsSchema + get / save / clear / list accessors
│   └── __tests__/                 # round-trip + upsert-on-same-projectId (fake-indexeddb)
├── pages/home/                    # `/` placeholder
├── pages/provider-test/           # `/dev/provider-test` dev-only harness (redirects to `/` when !DEV)
│   ├── ProviderTestPage.tsx       # 7 sections: config, complete, stream, abort, simulate, session, model
│   ├── harness.ts                 # prompts, SimulationMode, simulated fetch, createHarnessClient()
│   └── __tests__/                 # page (stub client) + simulated-fetch / real-client error mapping
└── test/
    ├── setup.ts                   # jest-dom + fake-indexeddb
    └── mocks/                     # MSW handlers
```

Placeholder folders are kept in git with `.gitkeep` files (`src/config/`, `src/components/provider-settings/`,
`src/data/` and `src/pages/provider-test/` hold real code, so they have none; `src/test/mocks/` still does).

Routing is `react-router-dom` 7 (`BrowserRouter` in `main.tsx`, the route table in `App.tsx`):
`/` (placeholder), `/settings/provider` (`ProviderSettingsPage`), `/dev/provider-test`
(`ProviderTestPage`, dev-only) and a `*` not-found fallback. Tests render `<App />` inside a
`MemoryRouter`, so any URL can be asserted without the history API. The harness route exists only in
a development build: `ProviderTestPage` returns `<Navigate to="/" replace />` when
`import.meta.env.DEV` is false, so nothing is shipped that could spend money from a debug screen.

Provider settings persist as **one** versioned `localStorage` record (`dws.provider-config.v1`) via
`provider-config.storage.ts`, validated by `ProviderConfigSchema` on read: a blocked/absent storage, a
quota error, a hand-edited record or non-JSON all fall back to `DEFAULT_PROVIDER_CONFIG` instead of
throwing, and a saved value is trimmed and its `maxTokens` clamped to `MODEL_LIMITS`. A blank API key is
a legal "not configured" state (a warning in the UI; the client is what refuses to send). The model
dropdown is generated from `CANONICAL_MODEL_IDS`, so `deepseek-flash` and `deepseek-v4-pro` are the only
choices selectable and no legacy alias exists in the UI to regress to.

The API key is masked behind `type="password"` until revealed, and it is **never** logged: use
`redactApiKey()` / `describeProviderConfig()` when something must appear in debug output. The
"Test connection" probe spends a fraction of a cent — one `complete()` with
`Respond with exactly: OK`, `maxTokens: 4`, `temperature: 0`, `retry: false` — and reports the latency,
the answering model and `cost.totalUsd`.

Per-project AI overrides live in IndexedDB (`dws`, version 1, store `projectAiSettings`, primary key
`projectId`) through `src/data/project-ai-settings.ts`. Exactly three fields are project-scoped —
`model`, `temperature`, `maxTokens` — plus an `updatedAt` stamped by the writer; the API key and the
base URL stay global, because a credential belongs to the browser profile rather than to a story and
one endpoint per install must not be switchable per project. `getProjectAiSettings()` returns `null`
for an unknown **or** an unparseable row, so precedence is just project row → global config →
defaults, and a corrupt row degrades to "inherit" instead of throwing.
`saveProjectAiSettings()` is an upsert (`put()` on a non-auto primary key), so re-saving a project
updates one row, and it clamps `maxTokens` to `MODEL_LIMITS`. `ProviderSettingsForm` takes an optional
`projectId`; when it is present the project row is written only after the global config saved and is
reported on its own status line, so a failed project write never looks like a failed config save.
`ProviderSettingsPage` forwards the prop, which is how Phase 2 will deep-link from the editor. The
schema, the migration policy and the hand-inspection recipes are in
[`../DATA_MODEL.md`](../DATA_MODEL.md).

The AI layer is DeepSeek-only. `src/ai/deepseek-client.ts` posts to `${baseUrl}/chat/completions`
with a 120 000 ms timeout bridged to the caller's `AbortSignal`, validates every response with
`DeepSeekResponseSchema`, throws the typed errors from `src/ai/errors.ts` (HTTP 401/403 →
`DeepSeekAuthError`, blank key → `DeepSeekAuthError` before any request) and attaches a
`CostBreakdown` from `src/ai/cost.ts`. `reasoning_content` and `content` come back as **two separate
strings and are never concatenated** — the reasoning trace is what Phase 11 passes back.

Streaming is `stream()` plus the exported `consumeSseStream()` helper. It sends `stream: true` with
`stream_options: { include_usage: true }`, decodes with `TextDecoder(…, { stream: true })` so a
multi-byte character split across chunks survives, buffers partial lines, ends at `data: [DONE]`,
validates every chunk against `DeepSeekStreamChunkSchema`, and dispatches per channel
(`onReasoningDelta` / `onContentDelta` / `onUsage`). Exactly one terminal callback fires: a malformed
chunk, a dropped connection or an abort calls `onError` or the done callback once and resolves with
the partial `StreamResult` instead of throwing. `stream: true` on `complete()` still throws
`DeepSeekConfigError` — streaming is a separate call path, never a flag.

Failures are never bare `Error`s. `src/ai/errors.ts` holds the whole taxonomy under `DeepSeekError`
(`Auth`, `Balance`, `BadRequest`, `RateLimit`, `Server`, `Overloaded`, `Unknown`, `Timeout`,
`Network`, `Abort`, `Config`, `Validation`), each carrying `retryable` and — for 429 — `retryAfterMs`
lifted from the `Retry-After` header by `errorFromResponse(status, body, headers)`. `normalizeError()`
classifies anything else thrown by the client into the same hierarchy. `src/ai/retry.ts` adds
`withRetry<T>(fn, opts)`: 3 attempts, 500 ms base delay doubling to an 8 000 ms cap, symmetric jitter,
and an abort-aware sleep that rejects the instant the caller's signal fires. `complete()` /
`completeJson<T>()` retry through it by default (`retry: false` disables, `retry: RetryOptions` tunes);
`Retry-After` is honoured exactly and `stream()` never retries — a stream that already emitted tokens
must not be replayed.

Spend is priced in `src/ai/cost.ts` from `src/config/deepseek-pricing.ts`, the only place a rate may
live: `estimateCost(usage, model)` returns a `CostBreakdown` with the prompt split into
`cacheHitTokens` / `cacheMissTokens` (a cache hit is a tenth of a miss) plus `completionTokens` and
`totalUsd`, and every figure is always present — a response without `usage` prices as zeros.
`DeepSeekResponse` and `StreamResult` both carry that record (`DeepSeekCompletion.cost` is required,
`StreamResult.cost` appears only when the usage chunk arrived). `src/ai/session-tracker.ts` keeps the
running total for a chat session: `record(model, usage)` / `recordResult(result)` append a turn and
`totals` returns `{ turns, promptTokens, cacheHitTokens, cacheMissTokens, completionTokens,
totalTokens, costUsd, byModel }` with both models always present. Context ceilings live in
`src/ai/prompt/model-limits.ts` (`MODEL_LIMITS`: 1 048 576 context / 393 216 output for both tiers),
with `clampMaxTokens()` and `fitsInContext()` helpers so prompt assembly never hard-codes a limit.
