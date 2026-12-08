# PHASE_3_EXIT_REPORT.md

Phase 3 exit verification for DeepSeek Writing Studio — **the writing surface: the prose editor, its
autosave, and the AI column beside it**. Eight checks, machine-verifiable, run against the working
tree on branch `phase-1-deepseek` at `96fc8dd` (tag `v0.3.0-phase2`) with all of Phase 3 still
uncommitted (25 paths: 10 modified, 15 new).

**Verdict: 8 / 8 PASS — no fix required.**

Nothing in the repo enumerated Phase 3's exit checks, so they are derived the way Phase 1's and
Phase 2's were (`PHASE_1_EXIT_REPORT.md`, `PHASE_2_EXIT_REPORT.md` → opening paragraphs) — from the
two authoritative sources and recorded here: the `AI_CONTEXT.md` → *Open TODOs for Phase 2* entry
that names Phase 3 ("the text pane behind `Editor for: …` — autosave through `updateScene()`, cached
`wordCount`, and Bucket A logic from ARCHITECTURE.md §7.1"), and `ARCHITECTURE.md` §6's three Phase 3
blocks (*The writing surface*, *The AI column*, *Styling*), plus the `.clinerules` hard constraints
as one machine-verifiable group. Phase 3 added eight things — a prose editor, an autosave hook, the
repository changes that back them, an AI stream store, an action bar, a reasoning pane, an output
pane, and the workspace layout that holds them — and the last check is the gates and hygiene that
`.clinerules` makes mandatory. **This table is now the definition of "Phase 3 exit".**

| Environment | Value |
| --- | --- |
| Date | 2026-12-08 |
| OS | macOS 12.7.6 |
| Node / npm | v24.23.0 / 11.21.3 |
| TypeScript / Vite / Vitest / oxlint | 7.0.2 / 8.4.1 / 5.1.2 / 1.97.0 |
| Runtime deps exercised | Dexie 4.4.7, `dexie-react-hooks` 4.4.0, Zustand 5.1.0, React 18.3.1, `react-router-dom` 7.18.7 |
| Test isolation | `fake-indexeddb` 6.2.9 (installed globally by `src/test/setup.ts`), jsdom 31.0.1 |
| Branch / HEAD | `phase-1-deepseek` / `96fc8dd Phase 2 complete: Data model and Project Workspace` (tag `v0.3.0-phase2`) |
| Working tree | Phase 3 uncommitted: 25 paths — 10 modified (8 under `frontend/src/`, plus `ARCHITECTURE.md`, `DATA_MODEL.md`), 15 new files under `frontend/src/` |

## Summary

| # | Check | Source | Command / inspection | Result |
| --- | --- | --- | --- | --- |
| 1 | Prose surface for the open scene: local copy seeded once, `<textarea>`, live word count, `insertAtCursor` with caret restore, empty/missing/broken states | Phase 3 TODO + *The writing surface* | `components/scene-editor/SceneProseEditor.tsx` (212 lines), `SceneProseEditor.test.tsx` (12) | **PASS** |
| 2 | Debounced autosave: 800 ms after the last keystroke, one write per pause, serialised, flushed on unmount, a failed write retried rather than swallowed | Phase 3 TODO + *The writing surface* | `hooks/useAutosave.ts` (172 lines), `useAutosave.test.ts` (9) | **PASS** |
| 3 | Autosave lands through the repository: `updateScene()` with an explicit `wordCount`, and `Scene.reasoningLog` added without a schema bump | Phase 3 TODO + `DATA_MODEL.md` §3 | `data/types.ts`, `data/repositories/scenes.repo.ts`, `scenes.repo.test.ts` (28) | **PASS** |
| 4 | AI stream store: `status` / `model` / two buffers / `usage` / raw `error` / live controller, nothing persisted, abort keeps the partial answer | *The AI column* | `store/useAiStore.ts` (157 lines), `useAiStore.test.ts` (20) | **PASS** |
| 5 | AI action bar: the only production `client.stream()` caller, saved provider config, per-request model defaulting to `deepseek-flash`, Send/Abort, missing key, typed failures, sampling warning, mid-stream switch behind a confirm | *The AI column* | `AiActionBar.tsx` (281 lines), `AiActionBar.test.tsx` (23), `ai/types.ts` capability table, `ConfirmDialog.tsx` (7) | **PASS** |
| 6 | Reasoning pane: shown always for the pro tier, only for a real trace on flash, collapsible, follows the newest token only while the writer is at the bottom | *The AI column* | `reasoning-panel/ReasoningPanel.tsx` (118) + `reasoning-visibility.ts` (43), `ReasoningPanel.test.tsx` (10) | **PASS** |
| 7 | AI output pane and the three-pane workspace: Copy / Insert at cursor / Save reasoning into `reasoningLog`; the AI column exists only while a scene is open | *The AI column* + *Styling* | `AiOutputPane.tsx` (147), `AiOutputPane.test.tsx` (11), `ProjectWorkspace.tsx`, `ProjectWorkspace.test.tsx` (17), `index.css` | **PASS** |
| 8 | Gates green (typecheck, lint, tests, build) + `.clinerules` hygiene (no legacy alias as a value, no key literal, no desktop dependency, legacy tree untouched) | `.clinerules` | the four commands, greps, `git status --porcelain -uall` | **PASS** |

---

## 1. The prose surface — PASS

`frontend/src/components/scene-editor/SceneProseEditor.tsx` (212 lines) is the pane the writer
actually types into. It takes no props: which scene is open comes from `useAppStore`, the row comes
from `useLiveQuery(() => getScene(sceneId))`, and a caller that wants to put text in holds a
`SceneProseEditorHandle` ref.

| Requirement | Evidence |
| --- | --- |
| The row is the record of truth; the component holds a **local copy** | `useState(scene.content)` is seeded once on mount and never re-seeded — a live query fires on every autosave write, so copying the row back would fight the writer for the caret (`SceneProseEditor.tsx` module comment) |
| Opening another scene is a remount, not an effect race | `SceneProseEditorBody` is split out and rendered with `key={read.scene.id}`, so the new scene gets a fresh local state, a fresh autosave baseline and a fresh unmount flush |
| Live word count under the textarea | `countWords(content)` on the local copy — the count moves as the writer types, before any save |
| `insertAtCursor(text)` through a `forwardRef` handle | The caret is read from the DOM (`selectionStart` / `selectionEnd`), the text is spliced in a **functional** update, and the caret is restored in a `useLayoutEffect` — a controlled `<textarea>` otherwise jumps to the end after every re-render. The caret is placed *after* the inserted text, so two insertions append rather than reverse |
| Three states beyond "ready" | no scene → "No scene is open. Choose one from the outline."; `undefined` from the live query → `role="status"` "Opening the scene…"; a **rejection** → `role="alert"` "This scene could not be opened: …"; a deleted row → "That scene is not in this browser any more." Rejections become data because `useLiveQuery` re-throws during render and would unmount the tree |
| The save indicator never lies | One `<p role="status">` stays mounted and is empty at `idle`, so it announces `Saving…` / `Saved ✓` without claiming a save over text that changed since the write |

Twelve tests in `scene-editor/__tests__/SceneProseEditor.test.tsx` (245 lines) cover it, including
"keeps an edit made within the debounce and writes it on the way out", "inserts at the caret and
leaves the caret after the new text", "replaces the selection when the writer has one", "autosaves
text that arrived through the handle, like any other edit" and "opens the new scene and keeps the
edit made in the one it left".

## 2. Debounced autosave — PASS

`frontend/src/hooks/useAutosave.ts` (172 lines) is the one place that decides *when* an edit is
written, and it is a hook rather than a timer inside the editor for a testable reason: the delay,
the in-flight bookkeeping and the status vocabulary cannot drift between the prose editor and the
title/description fields that will need the same policy.

| Contract | Evidence in the hook | Test |
| --- | --- | --- |
| The mounted value is already saved | `savedRef` starts as `value` | "writes nothing, however long it is left alone" |
| One write per pause, carrying the newest text | every change clears the previous timer | "writes once, with the newest value, only after the writer pauses" |
| The delay is a parameter | `DEFAULT_AUTOSAVE_DELAY = 800`, third argument overrides | "honours a custom delay" |
| An edit undone before the delay causes no I/O | `Object.is(value, savedRef.current)` short-circuits | "forgets an edit that is put back the way it was" |
| `saving` lasts as long as the write, then `saved` | status set on write, set again when the queue settles | "reports saving while the write is in flight, then saved" |
| `Saved ✓` never lingers over newer text | the debounce effect sets `idle` on every change | "stops claiming \"saved\" the moment the text changes again" |
| A failed write is not a lost edit | rejection is logged, status → `idle`, baseline **not** advanced, so the next edit or unmount retries | "keeps the text dirty and retries on the next edit instead of claiming success" |
| Writes are serialised | every write chains onto `queueRef` | "queues a later write behind a slow earlier one rather than letting it overtake" |
| Unmount flushes silently | cleanup writes a still-dirty payload with `announce: false`, claiming it first so StrictMode cannot double-write | "writes a pending edit rather than dropping it" |

Nine tests, no DOM and no database: the hook takes the writer as a parameter, so a test passes a spy
and fake timers.

## 3. Autosave writes through the repository — PASS

The editor never touches Dexie. It hands `{ content, wordCount: countWords(next) }` to
`updateScene(id, patch)`, which keeps **one** counting rule in charge of both the number in the
outline and the number under the textarea (`DATA_MODEL.md` §3.3), and keeps `content` byte-for-byte
as typed.

| Change | Why it is here | Proven by |
| --- | --- | --- |
| `Scene.reasoningLog: string[]` on the record (`data/types.ts`, +15 lines) | "Save reasoning" has to put the trace somewhere, and a scene is re-asked several times — an array, oldest first, not one overwritten string | "starts with an empty reasoning log, and keeps the one an importer supplies" |
| `normalizeReasoningLog(value)` in `scenes.repo.ts` | the field is unindexed, so no Dexie version bump was needed — but every `Scene` put back on disk must carry an array, or the next reader has to defend against `undefined` | "reads a row written before the log existed as an empty log" (writes a row without the field, reads it back as `[]`) |
| `createScene({ …, reasoningLog? })` | an importer can carry traces over | same test |
| `updateScene` carries the log over when the patch does not name it | this is what stops an autosaved sentence from wiping the traces the writer chose to keep | "saves reasoning traces, and survives the autosave that follows" |
| A named `reasoningLog` replaces the list; non-strings and whitespace-only entries are dropped, order preserved, entries untrimmed | a patch forged past the type cannot put junk in the log; a trace's indentation is part of how it reads | "replaces the log a patch names, and drops anything that is not a trace" |

`data/__tests__/scenes.repo.test.ts` is 28 tests (was 24; +4 for the log), and `DATA_MODEL.md` §3.1,
§3.2 rule 8 and §3.4 were updated in the same change — the record table, the invariant and both
function rows (`createScene`, `normalizeReasoningLog`), so the doc and the code cannot disagree.
`DATABASE_VERSION` stays `2`: adding an unindexed field is not a schema change, which is exactly why
the normalization exists.

## 4. The AI stream store — PASS

`frontend/src/store/useAiStore.ts` (157 lines) is the single owner of a stream. Nothing is
persisted — a stream belongs to the request that is running, and a reload starting from `idle` is
correct rather than a lost draft (`DATA_MODEL.md` §1's rule: a value that must survive a reload
belongs to exactly one stored row).

| Property | Evidence |
| --- | --- |
| Fields | `status` (`'idle' \| 'streaming' \| 'error'`), `model`, `reasoningBuffer`, `contentBuffer`, `usage`, `error: unknown`, `abortController` |
| Two buffers, never one | `appendReasoning` and `appendContent` are separate actions fed by separate client callbacks; empty deltas are ignored, whitespace-looking deltas are kept, order is arrival order |
| `'idle'` doubles as "finished" | `setDone()` sets `status: 'idle'` and drops the controller, keeping both buffers and `usage` — the answer *is* the result, so no `'done'` flag is needed |
| A failure keeps what arrived | `setError(raw)` sets `status: 'error'` and keeps the partial buffers — text that already reached the writer is still theirs |
| Abort is not a failure | `abortStream()` fires `abortController.abort()` **first**, then performs a *partial* write (`status: 'idle'`, `error: null`, controller dropped) that leaves `model`, both buffers and `usage` untouched |
| A stale stream cannot write into a new one | `abortStream` / `setDone` / `setError` / `reset` all drop the controller, so a caller's one-line guard `useAiStore.getState().abortController === controller` is a complete identity check |
| `reset()` stops before it clears | it calls `abortStream()` first, so a running request cannot keep appending into the fresh buffers |

Twenty tests in `store/__tests__/useAiStore.test.ts` (308 lines), including "aborts the live request,
keeps the partial answer and returns to idle", "is not an error, even though the client reports the
abort as one", "keeps the reasoning trace and the usage, not only the answer", "fires the controller
signal exactly once" and "keeps the same function references across state changes".

## 5. The AI action bar — PASS

`frontend/src/components/scene-editor/AiActionBar.tsx` (281 lines) is one textarea, one model
dropdown, Send, and an Abort that exists only while a request is open. It owns *no* stream state: it
feeds `useAiStore`, which is why the reasoning pane and the output pane agree without passing text
between them.

| Requirement | Evidence |
| --- | --- |
| The stream starts in one place | `startStream(model, controller)` clears the buffers and adopts the controller; the client is built from the saved provider config (`loadProviderConfig()`, read **once per mount**) and `client.stream()` is called with the prompt, the model, `controller.signal` and one callback per channel |
| Every callback is guarded by controller identity | each callback body is `if (current()) …`, where `current()` is `useAiStore.getState().abortController === controller`; a token arriving after an abort is dropped instead of being appended to the next answer |
| An abort is a stop, not a failure | a thrown `DeepSeekAbortError` (or an already-aborted signal) settles to `idle` via `setDone()` and shows no red line; only a genuine setup failure reaches `setError()` |
| Send is disabled exactly when it cannot work | `streaming \|\| empty \|\| missingKey`; the prompt is trimmed before it is spent, and a blank key renders "Add an API key in provider settings to send a prompt." |
| The default model is the cheap tier | `useState<CanonicalModelId>(DEFAULT_MODEL)` — `deepseek-flash` — even when the saved config names the pro tier, because this dropdown is a per-request choice, not a settings edit; the options come from `PROVIDER_MODEL_OPTIONS`, so there is no legacy alias string in the UI |
| The model dropdown tells the truth | `ai/types.ts` now owns a capability table (`SAMPLING_SUPPORT` + `supportsSamplingParams()` / `ignoresSamplingParams()`), and choosing `deepseek-v4-pro` renders "Reasoner ignores temperature/top_p." wired to the select with `aria-describedby` |
| Switching models mid-stream asks first | the select is controlled, so the pending choice lives in local state and the running model stays on screen; `ConfirmDialog` confirms → `abortStream()` then `setModel(next)`, cancels → nothing happens |
| Failures are readable and key-free | `describeError()` goes through `normalizeError()` and renders the typed error's `name` + `message` |

Twenty-three tests in `AiActionBar.test.tsx` (453 lines) — including "drops a delta that arrives
after the abort", "keeps the partial answer when the client reports the abort as a thrown error",
"still reports a genuine setup failure that throws before the first token", "asks before switching
mid-stream and keeps the running model selected" and "sends the next prompt to the model the writer
switched to" — plus seven for the shared dialog in `components/ui/__tests__/ConfirmDialog.test.tsx`.
Three more in `ai/__tests__/types.test.ts` pin the capability table: the reasoning tier's answer, the
negated question the bar asks, and "has an entry for every canonical model, so a new tier cannot
silently inherit one".

`ConfirmDialog.tsx` (97 lines) is the shared third-dialog shell the copies earned: `.modal` markup
reused, body mounted only while open, Escape and a backdrop click cancel, a click inside does not,
and **Cancel** is focused — the safe answer for every caller it exists for.

## 6. The reasoning pane — PASS

`components/reasoning-panel/ReasoningPanel.tsx` (118 lines) shows the trace as it arrives and hides
itself when there is nothing honest to show. The rule is deliberately a separate, DOM-free module
(`reasoning-visibility.ts`, 43 lines) because fast refresh only works in a module that exports
components, and the rule is the part with the interesting cases.

| Case | Rule |
| --- | --- |
| `model === null` (nothing has run) | no pane at all |
| `deepseek-v4-pro` | always, **before the first token** — an empty pane is the honest answer to "is it thinking yet?", and the trace is the reason the tier was chosen |
| `deepseek-flash` with a real trace, `streaming` or `idle` | shown — flash emits `reasoning_content` only when thinking is switched on |
| `deepseek-flash` with no trace, or a failed run | hidden — an empty grey box under every answer would train the writer to ignore it |
| Collapsing | local state, not a store field; the expanded `<pre>` is kept out of the DOM while collapsed so a screen reader does not read a hidden trace |
| Following the stream | scrolls to the newest token **only** while the writer is already at the bottom (24 px slack), so scrolling up to re-read a sentence is not undone by the next delta |

Ten tests in `ReasoningPanel.test.tsx` (174 lines) — "always shows the pane for deepseek-v4-pro, even
before the first token", "shows a deepseek-flash trace only while streaming or once finished",
"collapses to a one-line summary and expands again", "stops following once the writer scrolls up,
and resumes at the bottom" — and the `<pre>` keeps the trace's own line breaks and indentation
exactly as sent.

## 7. The AI output pane and the three-pane workspace — PASS

`components/scene-editor/AiOutputPane.tsx` (147 lines) sets the answer in the same serif as the
prose and offers the three things a writer does with it.

| Action | What it does | Why it is built that way |
| --- | --- | --- |
| **Copy** | the whole `contentBuffer` to the clipboard, with `role="status"` feedback | a refused clipboard is reported ("select the text and copy it by hand"), not swallowed |
| **Insert at cursor** | the whole buffer into the open scene through `SceneProseEditorHandle.insertAtCursor` | the pane never touches the prose's state, so autosave, the word count and the caret restore keep working exactly as they do for typed text |
| **Save reasoning** | `getScene(sceneId)` → `updateScene(sceneId, { reasoningLog: [...normalizeReasoningLog(log), trace] })` | the one action that writes to the database; it reads the row at click time rather than subscribing, so a prose autosave cannot re-render the pane |
| Nothing clears a buffer | both buffers belong to the request and stay until the next `startStream()` | a pane that emptied them after one insert would take away the writer's ability to paste the same answer twice |

`pages/project/ProjectWorkspace.tsx` (339 lines) arranges the panes: `.workspace__stage` is a grid
of `minmax(0,1fr) minmax(16rem,20rem)` — the prose takes the room, the assistant keeps a fixed
16–20 rem column — collapsing to one column under 64 rem, inside the existing 30 % / 70 % workspace
grid that collapses under 48 rem. The AI column is rendered **only** when a scene is open, because
every action in it needs an open row to land in; the editor ref is created in the workspace and
passed to both the editor and the output pane, which is the only wiring between them.

Styling is plain CSS in `src/index.css` (+486 / −22 lines) under the same BEM convention the Phase 1 and
Phase 2 screens use — no framework was added. `:root` now declares the palette and the three
families (`--paper`, `--surface`, `--ink`, `--ink-muted`, `--line`, `--accent`, `--warn-*`;
`--font-prose` serif, `--font-ui` sans, `--font-trace` monospace) so a dark theme is one block of
overrides. `color-scheme: light` is forced on purpose: leaving it `light dark` let the UA paint the
model dropdown and the prompt box dark against the white page.

Seventeen tests in `pages/project/__tests__/ProjectWorkspace.test.tsx` (342 lines), two of them new
for this phase and the rest rewritten around the real editor: "no scene, no assistant" asserts the
`AI assistant` landmark is absent until a scene is opened, and opening a scene now asserts the
`Prose for The alley` textarea holds `Rain on tin roofs` instead of the old "Editor for: …"
placeholder. Eleven tests in `AiOutputPane.test.tsx` cover Copy, insert, the missing-editor path,
and "appends the trace to the open scene, keeping the traces saved before it".

## 8. Gates and `.clinerules` hygiene — PASS

Every gate `.clinerules` requires, run in `frontend/` on the final tree, in this order:

```bash
npm run typecheck   # tsc -b            → exit 0, no diagnostics
npm run lint        # oxlint            → 0 warnings, 0 errors (76 files, 116 rules)
npm test            # vitest run        → 35 files passed / 485 tests passed (16.16 s)
npm run build       # tsc -b && vite build → 159 modules transformed, built in 238 ms
```

`dist/index.html` 0.47 kB, `dist/assets/index-*.css` 13.27 kB (gzip 3.03 kB),
`dist/assets/index-*.js` 414.66 kB (gzip 129.50 kB). Phase 3 added 101 tests: 92 in the seven new
suites (`SceneProseEditor` 12, `AiActionBar` 23, `AiOutputPane` 11, `ReasoningPanel` 10,
`ConfirmDialog` 7, `useAiStore` 20, `useAutosave` 9), 4 in `scenes.repo.test.ts`, 3 in
`ai/__tests__/types.test.ts` and 2 in `ProjectWorkspace.test.tsx`.

| Hygiene rule | Command | Result |
| --- | --- | --- |
| No legacy alias used as a model value | `grep -rn "deepseek-chat\|deepseek-reasoner" frontend/src` | only comments that name the retirement, negative assertions (`not.toContain`, `safeParse(...).success === false`, `@ts-expect-error`), and a forged-record test — no alias is ever *sent*, and `ai/types.ts` documents the retirement |
| No API key in source | `grep -rn "sk-[A-Za-z0-9]\{16,\}" frontend/src` | none; the key lives in `.env` / the `dws.provider-config.v1` record only |
| No desktop packaging dependency | `grep -n "tauri\|electron" frontend/package.json` | none |
| Legacy Writingway tree untouched | `git status --short -- . ':!frontend' ':!*.md'` | empty — the only changes outside `frontend/` are `ARCHITECTURE.md` and `DATA_MODEL.md` |
| Docs mirrored where the shape changed | `git diff ARCHITECTURE.md DATA_MODEL.md` | `ARCHITECTURE.md` +87 / −4 lines (three Phase 3 blocks: *The writing surface*, *The AI column*, *Styling*); `DATA_MODEL.md` §3.1, §3.2 rule 8, §3.4 — the `reasoningLog` record row, invariant and both function rows |

---

## What Phase 3 deliberately does not do

None of these is a regression or an oversight; each is recorded so the next phase inherits a
decision rather than a surprise. All eight checks above pass **with** these gaps, because none of
them is part of the Phase 3 surface as `AI_CONTEXT.md` and `ARCHITECTURE.md` define it.

1. **No browser round-trip test.** `@playwright/test` is still not a dependency, for the reason
   `PHASE_2_EXIT_REPORT.md` recorded: the claim that needs a browser — "type, wait, reload, text is
   still there" — is now testable, and it is the obvious first Playwright spec. Every Phase 3 claim
   today is proven in jsdom against a real `fake-indexeddb` database, which does exercise Dexie,
   the debounce and the live query, but not a real reload.
2. **A failed autosave has no visible state.** The hook logs, drops to `idle` and retries on the
   next edit; there is no fourth status and no retry button, because no surface yet offers one. The
   text is never lost — it is still in the editor — but the writer is not told the save failed.
3. **The AI prompt is just the prompt.** `AiActionBar` sends `[{ role: 'user', content: text }]`.
   There is no scene/chapter/compendium context assembly yet; that is the `ai/prompt/model-limits.ts`
   work item still open in `AI_CONTEXT.md`, and `clampMaxTokens()` remains the only place a window
   size is assumed.
4. **The outline is still read-only.** Chapter and scene *creation* is wired; rename, reorder and
   delete are not (`updateChapter` / `deleteChapter` / `updateScene` / `deleteScene` exist and are
   tested at the repository level, but no surface calls them for that purpose).
5. **Focus is not trapped.** `PromptDialog`, `NewProjectModal` and the new `ConfirmDialog` all close
   on Escape and a backdrop click, and each puts the caret somewhere sensible — `ConfirmDialog`
   focuses Cancel, the two input dialogs focus their field — but Tab can still leave the dialog in
   all three.
6. **The dev harness is still the other `client.stream()` caller.** `/dev/provider-test`
   (`pages/provider-test/ProviderTestPage.tsx`) calls the client directly to exercise the wire
   format; it is mounted in `App.tsx` as a route but redirects itself to `/` in a production build,
   so a shipped bundle carries no harness. `AiActionBar` is the only production caller.
7. **`getProjectAiSettings()` still has no reader.** Per-project overrides are stored and tested, but
   the AI bar reads the global provider config; binding the two is prompt-assembly work.

## Scope note — the two items `PHASE_2_EXIT_REPORT.md` pointed at

That report's closing notes said two leftovers were "Phase 3 work": the rename/reorder/delete half of
the outline, and a focus trap on the dialogs. Neither was built in Phase 3, so this report is
explicit rather than silently generous: **they are backlog, not Phase 3 deliverables.** Phase 3's
scope is the surface `AI_CONTEXT.md` names ("the text pane behind `Editor for: …`") expanded — by
`ARCHITECTURE.md` §6 — into the prose editor, its autosave and the AI column. Mixing an outline-CRUD
feature into a phase whose exit definition is "the writer can type, save and ask the model" would
make the report pass by renaming the work. Both items stay open in the backlog, and the Phase 2
phrase should be read as "after Phase 2" rather than "in Phase 3".

## Documentation drift left open

Two prose statements did not follow this phase and are not code gaps:

| File | What is stale | Correct statement |
| --- | --- | --- |
| `AI_CONTEXT.md` | *Current Phase* still says "Phase 2 — Manuscript Data Layer" and lists the scene editor as an open Phase 3 TODO | Phase 3 is the writer's surface, and it is code-complete per this report |
| `DATA_MODEL.md` §1 | "The one store that exists today is `src/store/useAppStore.ts`" | there are two in-memory stores: `useAppStore` (selection) and `useAiStore` (the live stream, nothing persisted) |

Both are one-paragraph updates and are deliberately left out of this report's diff so the exit
verification stays a verification; they are listed here so the next commit cannot forget them.

## Reproduce

```bash
cd frontend
npm run typecheck && npm run lint && npm test && npm run build
```

Expected: `tsc -b` silent, oxlint `0 warnings and 0 errors`, vitest `Test Files 35 passed` /
`Tests 485 passed`, Vite `✓ built`.

**Phase 3 exit: 8 / 8 PASS.**
