# PHASE_1_EXIT_REPORT.md

Phase 1 exit verification for DeepSeek Writing Studio. Ten checks, machine-verifiable, run against
the working tree on branch `phase-0-foundation` at `efdf068` with `frontend/` uncommitted
(54 files staged-to-add on the first Phase 1 commit).

**Verdict: 10 / 10 PASS — no fix required.**

Nothing in the repo previously enumerated the exit checks, so they are derived from the two
authoritative sources and recorded here: the five `AI_CONTEXT.md` → *Open TODOs for Phase 1*, plus
the `.clinerules` hard constraints (typecheck gate, tests for new logic, no keys in source, no legacy
model aliases, no desktop packaging) and the `frontend/package.json` scripts. **This table is now the
definition of "Phase 1 exit".**

| Environment | Value |
| --- | --- |
| Date | 2026-12-07 |
| OS | macOS 12.7.6 |
| Node / npm | v24.23.0 / 11.21.3 |
| TypeScript / Vite / Vitest / oxlint | 7.0.2 / 8.4.1 / 5.1.2 / 1.97.0 |
| Branch / HEAD | `phase-0-foundation` / `efdf068 docs: mark Phase 0 complete in AI_CONTEXT.md` |
| Working tree | `frontend/` untracked (54 files, 0 from `node_modules`/`dist`); 3 docs modified |

## Summary

| # | Check | Source | Command / inspection | Result |
| --- | --- | --- | --- | --- |
| 1 | TypeScript compiles project-wide | `.clinerules` | `npm run typecheck` | **PASS** |
| 2 | Lint clean | `.clinerules` | `npm run lint` | **PASS** |
| 3 | Full test suite green | `.clinerules` | `npx vitest run` | **PASS** |
| 4 | Production build succeeds | `package.json` | `npm run build` | **PASS** |
| 5 | React 18 + TS + Vite coexists, legacy untouched | TODO 1 | `git status`, `frontend/src` tree | **PASS** |
| 6 | DeepSeek client: non-streaming + streaming + `reasoning_content` | TODO 2 | `ai/deepseek-client.ts`, 42 tests | **PASS** |
| 7 | Typed errors, retry policy, cost + session tracking | TODO 3 | `ai/errors.ts`, `retry.ts`, `cost.ts`, `session-tracker.ts`, 69 tests | **PASS** |
| 8 | Provider settings UI, key never leaked | TODO 4 | `components/provider-settings/`, 75 tests | **PASS** |
| 9 | `/dev/provider-test` harness, dev-only | TODO 5 | `pages/provider-test/`, 20 tests | **PASS** |
| 10 | Persistence matches `DATA_MODEL.md`; repo hygiene (no aliases, no secrets, no desktop deps, docs) | `.clinerules` | `data/db.ts` vs `DATA_MODEL.md`, greps, 19 tests | **PASS** |

---

## 1. TypeScript compiles project-wide — PASS

```console
$ cd frontend && npm run typecheck
> frontend@0.0.0 typecheck
> tsc -b
exit=0
```

`tsc -b` is the same command `npm run build` runs first, so a green typecheck means no `.ts`/`.tsx`
in `src/` is silently excluded from the build. `tsconfig.json` + `tsconfig.app.json` +
`tsconfig.node.json` cover `src/`, the tests and `vite.config.ts`.

## 2. Lint clean — PASS

```console
$ npm run lint
> oxlint
Found 0 warnings and 0 errors.
Finished in 53ms on 42 files with 116 rules using 8 threads.
exit=0
```

42 files linted — every file under `src/`, including both test trees. `.oxlintrc.json` carries the
rules (`no-console` in app code, `react/jsx-key`, hooks rules) that CI would enforce.

## 3. Full test suite green — PASS

```console
$ npx vitest run
 Test Files  18 passed (18)
      Tests  260 passed (260)
   Duration  10.09s
exit=0
```

Zero failures, zero skipped, zero todo — verified component-by-component from the JSON reporter
(`failing` column below is parsed from `--reporter=json`, not eyeballed):

| Test file | Tests | Failing |
| --- | --- | --- |
| `src/ai/__tests__/cost.test.ts` | 12 | 0 |
| `src/ai/__tests__/deepseek-client.complete.test.ts` | 25 | 0 |
| `src/ai/__tests__/deepseek-client.stream.test.ts` | 17 | 0 |
| `src/ai/__tests__/errors.test.ts` | 28 | 0 |
| `src/ai/__tests__/model-limits.test.ts` | 9 | 0 |
| `src/ai/__tests__/retry.test.ts` | 15 | 0 |
| `src/ai/__tests__/session-tracker.test.ts` | 14 | 0 |
| `src/ai/__tests__/types.test.ts` | 21 | 0 |
| `src/App.test.tsx` | 5 | 0 |
| `src/components/provider-settings/__tests__/provider-config.storage.test.ts` | 17 | 0 |
| `src/components/provider-settings/__tests__/provider-config.types.test.ts` | 26 | 0 |
| `src/components/provider-settings/__tests__/ProviderSettingsPage.project.test.tsx` | 4 | 0 |
| `src/components/provider-settings/__tests__/ProviderSettingsPage.test.tsx` | 14 | 0 |
| `src/components/provider-settings/__tests__/TestConnectionButton.test.tsx` | 6 | 0 |
| `src/components/provider-settings/__tests__/useProviderConfig.test.ts` | 8 | 0 |
| `src/data/__tests__/project-ai-settings.test.ts` | 19 | 0 |
| `src/pages/provider-test/__tests__/harness.test.ts` | 7 | 0 |
| `src/pages/provider-test/__tests__/ProviderTestPage.test.tsx` | 13 | 0 |
| **TOTAL** | **260** | **0** |

`npm run test` is `vitest run` and the full suite also runs 5 `App.test.tsx` route assertions, so
routing is covered by the same gate.

## 4. Production build succeeds — PASS

```console
$ npm run build
> tsc -b && vite build
✓ 139 modules transformed.
dist/index.html                   0.47 kB │ gzip:   0.30 kB
dist/assets/index-CVcDvzW3.css    3.05 kB │ gzip:   0.93 kB
dist/assets/index-kKAiprPK.js   389.04 kB │ gzip: 122.79 kB
✓ built in 824ms
```

One JS chunk, one CSS chunk, 122.79 kB gzipped — no code-splitting needed yet, and `dist/` is
git-ignored (`frontend/.gitignore`). `tsc -b` inside `build` means check 1 cannot drift from
check 4.

## 5. React 18 + TS + Vite coexists; legacy tree untouched — PASS

```console
$ git status --short
 M .gitignore
 M ARCHITECTURE.md
 M README-dev.md
?? DATA_MODEL.md
?? PHASE_1_MANUAL_QA.md
?? frontend/
```

No tracked file outside the documentation set is modified, and no Python file, JSON store or
`requirements.txt` line is touched: the legacy PyQt application keeps running exactly as before
(`main.py` → `workbench.WorkbenchWindow`). The React app is **additive** in `frontend/`.

```console
$ ls frontend/src
App.test.tsx  App.tsx  ai  components  config  data  index.css  main.tsx  pages  test
```

All of `AI_CONTEXT.md`'s stack claims are installed and used: React 18.3, TypeScript 7, Vite 8,
`react-router-dom` 7, Dexie 4, Zod 4 (see check 10), Vitest 5, MSW 3, Testing Library.
`git add -An frontend` proposes 54 files and **0** from `node_modules` or `dist`.

## 6. DeepSeek client — non-streaming, streaming, `reasoning_content` — PASS

| Requirement | Evidence |
| --- | --- |
| Non-streaming `complete()` | `ai/deepseek-client.ts`; `deepseek-client.complete.test.ts` — 25 tests across `complete() — happy path (deepseek-flash)`, `… reasoning_content (deepseek-v4-pro)`, `completeJson()`, `complete() — failures`, `complete() — retry policy` |
| Streaming `stream()` | `deepseek-client.stream.test.ts` — 17 tests: reasoning/content as **separate channels** aggregated, empty deltas skipped, usage chunk captured, `data: [DONE]` stops the reader, multi-byte characters split across chunks reassembled, malformed JSON and schema-invalid chunks reported once then stopped |
| `reasoning_content` captured *and* echoed back | `ai/types.ts` documents the verbatim passback requirement on the assistant message; `types.test.ts` — 21 tests cover the round trip |
| Only canonical model IDs | `CANONICAL_MODEL_IDS = ['deepseek-flash', 'deepseek-v4-pro']` in `ai/types.ts`; `CanonicalModelId` is *derived* from the tuple, so a retired alias is not representable in TypeScript, and `CanonicalModelIdSchema` rejects it at runtime |
| Transport injectable | `fetchImpl` DI seam — the same seam the dev harness uses to fake failures without a socket |

## 7. Typed errors, retry policy, cost + session tracking — PASS

```console
$ grep -n 'export class' frontend/src/ai/errors.ts
DeepSeekError, DeepSeekConfigError, DeepSeekValidationError, DeepSeekAbortError,
DeepSeekTimeoutError, DeepSeekNetworkError, DeepSeekApiError, DeepSeekAuthError,
DeepSeekBalanceError, DeepSeekBadRequestError, DeepSeekRateLimitError,
DeepSeekServerError, DeepSeekOverloadedError, DeepSeekUnknownError
```

| Concern | Evidence |
| --- | --- |
| Typed error taxonomy | 14 classes above; each carries `retryable` and `retryAfterMs`; `errors.test.ts` — 28 tests |
| Retry policy | `retry.ts`: `DEFAULT_MAX_ATTEMPTS = 3`, `DEFAULT_BASE_DELAY_MS = 500`, `DEFAULT_MAX_DELAY_MS = 8_000`, `DEFAULT_JITTER = 0.5`, `isRetryable()`, `exponentialDelayMs()`; `retry.test.ts` — 15 tests (`Retry-After` honoured, no retry on 401/400) |
| Cost tracking | `cost.ts`: `splitPromptTokens()` (cache hit/miss priced separately), `roundUsd()`, `formatUsd()`, `estimateCost()` → `CostBreakdown`; `cost.test.ts` — 12 tests |
| Session accounting | `session-tracker.ts`: `recordResult()`, `turnCount`, `totals`, `summary()`; `session-tracker.test.ts` — 14 tests |
| Token ceilings | `ai/prompt/model-limits.ts` + `clampMaxTokens()`; `model-limits.test.ts` — 9 tests |


## 8. Provider settings UI, key never leaked — PASS

`components/provider-settings/`: `ProviderConfigSchema` (Zod) → `provider-config.storage.ts`
(one versioned `localStorage` record, `dws.provider-config.v1`, never throwing) →
`useProviderConfig.ts` (the only place the draft lives) → `ProviderSettingsPage.tsx`,
`ProviderSettingsForm.tsx`, `ApiKeyField.tsx`, `TestConnectionButton.tsx`. 75 tests:

```console
provider-config.storage.test.ts              17
provider-config.types.test.ts                26
ProviderSettingsPage.test.tsx                14
ProviderSettingsPage.project.test.tsx         4
TestConnectionButton.test.tsx                 6
useProviderConfig.test.ts                     8
```

Security-relevant assertions that really run: `masks the key until the user asks to see it` ·
`keeps the browser from remembering the key` · `offers exactly the two canonical models and no
legacy alias` · `never writes the API key to the console` (spies on the whole `console`) ·
`refuses to persist a base URL that is not absolute` · `refuses a temperature above 2 and a
maxTokens below 1`. Display masks are the sanctioned `redactApiKey()` /
`describeProviderConfig()` / `maskApiKey()` — no component formats a key itself.

## 9. `/dev/provider-test` harness, dev-only — PASS

`pages/provider-test/ProviderTestPage.tsx` (565 lines) + `harness.ts` (95 lines); 20 tests
(`ProviderTestPage.test.tsx` 13, `harness.test.ts` 7).

Seven sections present (`grep '<h2 id="provider-test-'` → 1, 2, 3, 5, 6, 7, plus
`<h3>4. Abort</h3>` nested inside the streaming section because it acts on that stream):

1. Config check · 2. Non-streaming completion · 3. Streaming · 4. Abort · 5. Error simulation ·
6. Session summary · 7. Model switch

Dev-only guard, verified by execution rather than by reading:

```ts
// ProviderTestPage.tsx:121 — hook-free, so a production build creates no harness state
if (!import.meta.env.DEV) return <Navigate to="/" replace />
```

The test `it('redirects to the app home in a production build')` runs `vi.stubEnv('DEV', false)` and
asserts `/` wins. `App.tsx` registers the route; `App.test.tsx` asserts it (5 route tests).

Design rule confirmed in code: simulations replace the **transport**
(`createSimulatedFetch()` → `fetchImpl`), never the error objects — `harness.test.ts` asserts a
simulated 401 surfaces as the production `DeepSeekAuthError` (`retryable: false`) and a simulated
429 as `DeepSeekRateLimitError` with `retryAfterMs: 1000`, and that no network call is made.
Simulated calls are never recorded in the tracker (they spent nothing).

## 10. Persistence matches `DATA_MODEL.md`; repo hygiene — PASS

**Persistence.** `data/db.ts` declares `DATABASE_NAME = 'dws'`, `DATABASE_VERSION = 1`, store
`projectAiSettings` keyed by `projectId`; `DATA_MODEL.md` says the same thing:

```console
db.ts:30          DATABASE_NAME = 'dws'          DATA_MODEL.md:40  Schema version | 1 (DATABASE_VERSION)
db.ts:33          DATABASE_VERSION = 1          DATA_MODEL.md:41  Stores | projectAiSettings
db.ts:36          PROJECT_AI_SETTINGS_STORE      DATA_MODEL.md:47  projectAiSettings: 'projectId'
```

`project-ai-settings.ts` owns the record contract and its accessors; `project-ai-settings.test.ts` —
19 tests (round trip, `updatedAt` bump, rejection of `deepseek-chat` rows, override projection).
No key or base URL is ever copied into a row (`DATA_MODEL.md` §3 "No secrets in this model").

**Hygiene.** All four `.clinerules` constraints, measured:

| Constraint | Command | Result |
| --- | --- | --- |
| No legacy model aliases in code | `grep -rn 'deepseek-chat\|deepseek-reasoner' frontend/src` filtered to non-comment, non-test lines | **0** (the 18 raw hits are 3 doc comments + 15 negative assertions that *reject* the aliases) |
| No API keys in source | `grep -rn 'sk-[A-Za-z0-9]\{8,\}' frontend/src` · `git grep -lE 'sk-[A-Za-z0-9]{16,}'` | **0** in `src`, **0** tracked files; `.env` is git-ignored (`.gitignore:36`) and `.env.example` ships `sk-your-key-here` only |
| No desktop packaging | `grep -rniE 'tauri\|electron' frontend` (all `.ts/.tsx/.json/.md`, excl. `node_modules`/`dist`) | **0** hits in `package.json`, `package-lock.json` and all source |
| Docs updated | `ARCHITECTURE.md` (repo map, route table, Steps 1.7–1.13), `DATA_MODEL.md`, `README-dev.md`, `frontend/README.md`, `PHASE_1_MANUAL_QA.md` | All present; every Phase 1 module is described where it lives |

---

## Observations (non-blocking, no action required for exit)

1. **`PHASE_1_MANUAL_QA.md` is still open.** The ten checks above are machine-verifiable and cannot
   prove the wire format, SSE framing or live billing figures — only a real key can. Run the
   seven-row checklist once before tagging if a live key is available; it costs well under one cent
   on `deepseek-flash`.
2. **`zustand` and `@tanstack/react-query` are declared but not imported yet.** Both are named in
   `ARCHITECTURE.md` §6 as the Phase 1 stack; the current data flow is `useState` + Dexie, so the
   dependencies are staged for Phase 2. Harmless (tree-shaken from the bundle) — flagged only so the
   omission reads as intentional.
3. **`frontend/` is entirely untracked (54 files).** The Phase 1 commit is the first that adds it;
   `frontend/.gitignore` keeps `node_modules/`, `dist/` and logs out, confirmed by
   `git add -An frontend` (54 paths, 0 ignored-directory hits).
4. **oxlint resolves to 1.97.0** against a `^1.94.0` range — expected, no pin needed.

## Sign-off

| Item | Value |
| --- | --- |
| Checks run | 10 / 10 |
| Passed | 10 |
| Failed | 0 |
| Blocking issues | none |
| Verdict | **Phase 1 is complete and ready to commit and tag.** |

Machine evidence is reproducible with four commands inside `frontend/` — `npm run typecheck`,
`npm run lint`, `npx vitest run`, `npm run build` — plus the greps quoted above. Re-run all four
after any change to `src/ai/`, since every Phase 2 feature calls through it.

