# PHASE_2_EXIT_REPORT.md

Phase 2 exit verification for DeepSeek Writing Studio — **the manuscript data layer and the two
surfaces that read it**. Seven checks, machine-verifiable, run against the working tree on branch
`phase-1-deepseek` at `b2a07b8` with all of Phase 2 still uncommitted (15 changed paths under
`frontend/src/`, one of them a deletion, plus `package.json`/lockfile and 3 docs).

**Verdict: 7 / 7 PASS — no fix required.**

Nothing in the repo enumerated Phase 2's exit checks, so they are derived the same way Phase 1's
were (`PHASE_1_EXIT_REPORT.md`, opening paragraphs) — from the two authoritative sources and
recorded here: the seven ticked `AI_CONTEXT.md` → *Phase 2 Deliverables* bullets (the eighth,
`compendium.repo.ts`, is explicitly deferred to the compendium UI) and the `.clinerules` hard
constraints, which include the `frontend/package.json` gates. Seven bullets throw off one extra
check because the `.clinerules` gates and the repo-hygiene greps are one machine-verifiable group.
**This table is now the definition of "Phase 2 exit".**

| Environment | Value |
| --- | --- |
| Date | 2026-12-07 |
| OS | macOS 12.7.6 |
| Node / npm | v24.23.0 / 11.21.3 |
| TypeScript / Vite / Vitest / oxlint | 7.0.2 / 8.4.1 / 5.1.2 / 1.97.0 |
| Runtime deps exercised | Dexie 4.4.7, `dexie-react-hooks` 4.4.0, Zustand 5.1.0, React 18.3.1, `react-router-dom` 7.18.7, Zod 4.6.7 |
| Test isolation | `fake-indexeddb` 6.2.9 (installed globally by `src/test/setup.ts`) |
| Branch / HEAD | `phase-1-deepseek` / `b2a07b8 Phase 1 complete: React frontend + DeepSeek client` (tag `v0.2.0-phase1`) |
| Working tree | Phase 2 uncommitted: 15 changed paths under `frontend/src/` (4 modified, 1 deleted, 10 new), `package.json` + lockfile, 3 docs; `pages/home/HomePage.tsx` deleted (superseded by `pages/dashboard/`) |

## Summary

| # | Check | Source | Command / inspection | Result |
| --- | --- | --- | --- | --- |
| 1 | Dexie `dws` v2 schema: four manuscript stores, compound indexes, proven v1 → v2 upgrade | Deliverable 2 | `data/db.ts` vs `DATA_MODEL.md` §2, `manuscript-schema.test.ts` (4) | **PASS** |
| 2 | Manuscript record contracts: `Project`, `Chapter`, `Scene`, `CompendiumEntry` + closed unions | Deliverable 1 | `data/types.ts` (145 lines), `types.ts` invariants vs `DATA_MODEL.md` §3 | **PASS** |
| 3 | Repository layer enforces the invariants (`id`, `order`, `wordCount`, cascade, no re-homing) | Deliverable 3 | `data/repositories/` (4 modules, 688 lines), 66 repo tests | **PASS** |
| 4 | Selection store: `activeProjectId` / `activeChapterId` / `activeSceneId`, in-memory by design | Deliverable 5 | `store/useAppStore.ts`, `useAppStore.test.ts` (15) | **PASS** |
| 5 | Project library on `/`: live list, loading ≠ empty ≠ broken, create dialog | Deliverable 6 | `pages/dashboard/`, `DashboardPage.test.tsx` (13) + `NewProjectModal.test.tsx` (4) | **PASS** |
| 6 | Project workspace on `/project/:projectId`: outline + editor pane, URL-driven selection | Deliverable 7 | `pages/project/`, `ProjectWorkspace.test.tsx` (15) + `PromptDialog.test.tsx` (6) | **PASS** |
| 7 | Gates green (typecheck, lint, tests, build) + hygiene (no aliases, no keys, no desktop deps, legacy untouched, docs mirrored) | `.clinerules` | the four commands, greps, `DATA_MODEL.md`/`ARCHITECTURE.md`/`AI_CONTEXT.md` | **PASS** |

---

## 1. Dexie `dws` v2 schema — PASS

`frontend/src/data/db.ts` (122 lines) declares one database, two generations, five stores:

```ts
export const DATABASE_NAME = 'dws'
export const DATABASE_VERSION = 2

database.version(1).stores({ projectAiSettings: 'projectId' })

database.version(2).stores({
  projects:          'id, title, updatedAt',
  chapters:          'id, projectId, [projectId+order]',
  scenes:            'id, projectId, chapterId, [chapterId+order]',
  compendium:        'id, projectId, type, [projectId+name]',
  projectAiSettings: 'projectId',
})
```

| Requirement | Evidence |
| --- | --- |
| Four Phase 2 stores exist | `PROJECTS_STORE`, `CHAPTERS_STORE`, `SCENES_STORE`, `COMPENDIUM_STORE` exported as constants, so a typo is a compile error rather than an empty table |
| Typed tables | `DwsDatabase = Dexie & { … }` with one `EntityTable` per store; `createDwsDatabase(name)` is the test seam (a class would have made the name a constructor detail) |
| Ordered reads are range scans, not sorts | `[projectId+order]` and `[chapterId+order]`; `chapters.repo.ts` / `scenes.repo.ts` read them `.between([key, Dexie.minKey], [key, Dexie.maxKey])` |
| v1 data survives the upgrade | `.upgrade()` re-reads every `projectAiSettings` row and `bulkPut`s it back — idempotent belt-and-braces, and the hook a v3 would transform in |
| The upgrade seeds nothing | `starts the manuscript stores empty — v2 does not seed data` |
| Documented, not just coded | `DATA_MODEL.md` §2 (five-store table, literal declaration, why each index exists, what is deliberately absent, the upgrade, a stored row) |

The four tests in `data/__tests__/manuscript-schema.test.ts` open a **real** v1 database holding two
`projectAiSettings` rows, upgrade it through the public factory, and read both rows back unchanged;
they also assert the v2 store names, key paths and index lists from `DATA_MODEL.md`'s own table
rather than trusting `db.ts` to describe itself.

## 2. Manuscript record contracts — PASS

`frontend/src/data/types.ts` (145 lines) holds the four records plus the two closed unions:

| Record | Fields | Store |
| --- | --- | --- |
| `Project` | `id`, `title`, `description`, `createdAt`, `updatedAt` | `projects` |
| `Chapter` | `id`, `projectId`, `title`, `summary`, `order` | `chapters` |
| `Scene` | `id`, `projectId`, `chapterId`, `title`, `content`, `order`, `wordCount`, `updatedAt` | `scenes` |
| `CompendiumEntry` | `id`, `projectId`, `type`, `name`, `description`, `injectionPolicy` | `compendium` |

`CompendiumEntryType = 'character' | 'place' | 'item' | 'lore' | 'other'` and
`InjectionPolicy = 'always' | 'on-demand' | 'never'` are closed unions, so the UI can render a
fixed set of tabs and prompt assembly can answer "may this reach the model?" without interpreting a
free string. Plain interfaces rather than Zod schemas is a deliberate, documented departure from
`project-ai-settings.ts` (module comment): a settings row is untrusted on arrival, a manuscript row
is only ever produced by a repository — which is also what keeps a validator out of the initial
bundle.

The four cross-cutting invariants live in the module comment *and* in `DATA_MODEL.md` §3.2: UUID
ids, epoch-millisecond timestamps, parents referenced by id (never nested), `order` as a number
rather than an array index.

## 3. Repository layer — PASS

`frontend/src/data/repositories/`: `support.ts` (71) + `projects.repo.ts` (177) +
`chapters.repo.ts` (197) + `scenes.repo.ts` (243) = 688 lines, 66 tests across four suites.

| Invariant | Enforced by | Proven by |
| --- | --- | --- |
| `id` is `crypto.randomUUID()`, never caller-supplied | `newId()` in `support.ts` | all three repo suites → "cannot be talked into …" |
| Appends are `max(order) + 1`, computed **inside** the insert transaction | `nextChapterOrder()` / `nextSceneOrder()` | `chapters.repo.test.ts` / `scenes.repo.test.ts` → "appends …" |
| `order` is finite and `≥ 0` | `normalizeOrder()` → `RangeError`, nothing written | "rejects a bad order and leaves the stored row untouched" |
| A patch cannot re-home a row | patch types omit `id`/`projectId`/`chapterId`; records rebuilt field by field | "cannot be talked into moving a scene to another chapter" |
| An explicit `undefined` in a patch means "leave it alone" | `pruneUndefined()` | the `updateScene` word-count cases |
| Blank titles become placeholders, blank summaries may stay blank | `normalizeText()` + `UNTITLED_*_TITLE` | the three "blank title" cases |
| `content` is verbatim | never trimmed anywhere | `scenes.repo.test.ts` → "stores the body verbatim" |
| `wordCount` is derived | `countWords()` on create, recomputed on a body change, kept on a rename, overridable | the four `updateScene` word-count cases |
| Deletes cascade and are idempotent | one transaction per delete (scenes before chapters, so a half-applied delete cannot strand a scene) | "removes … and nothing else" |
| Absent ≠ broken | `get*` → `null`, `list*` → `[]`, storage failure throws | each suite's "unknown or blank id" cases |
| Deterministic ordering | `listScenesByProject()` sorts `(chapterId, order, id)` | "… in the same order every time" |

`compendium.repo.ts` does **not** exist and this is a recorded decision, not an omission: the store
and the type ship in v2, no Phase 2 surface reads an entry, and a write path with no reader is a
contract with no user. It arrives with the compendium UI (`DATA_MODEL.md` §3.1, §10).


---

## 4. Selection store — PASS

`frontend/src/store/useAppStore.ts` (82 lines), Zustand 5:

| Requirement | Evidence |
| --- | --- |
| Three ids, `null` = nothing open | `activeProjectId`, `activeChapterId`, `activeSceneId`; `setActiveProject/Chapter/Scene(id \| null)` |
| Write-once reset | `clearActiveContext()` nulls all three — what the workspace calls when the URL names a *different* book |
| Ids are trimmed; blank is `null` | "treats a blank id as no selection", "trims padding but keeps a real id intact" |
| Selector-friendly | `selectActiveSceneId` etc. exported; "re-render a subscriber when its own id changes" and "leave a subscriber alone when a different id is **not** changed" prove the per-id subscriptions |
| In-memory only | no `persist` middleware, no `localStorage`, nothing written to IndexedDB (`DATA_MODEL.md` §1: derived state must be reconstructible) |

15 tests in `store/__tests__/useAppStore.test.ts`. The workspace reads the store with
`useAppStore.getState()` inside its mount effect rather than subscribing to the whole store, so a
re-render or a double mount is a no-op instead of a second clear.

## 5. Project library on `/` — PASS

`pages/dashboard/`: `DashboardPage.tsx` (141) + `NewProjectModal.tsx` (148), 17 tests.

| Requirement | Evidence |
| --- | --- |
| Live list, no fetch-on-mount | one `useLiveQuery(() => listAllProjects())`; "picks up a project written by someone else while the page is open" |
| Loading ≠ empty ≠ broken | `undefined` → loading, `[]` → "No projects yet. Create your first novel!", rejection → `role="alert"`; "invites the first novel when nothing exists" |
| Card contents | title, description, `<time dateTime={iso}>` last-updated; "shows the title, the description and a machine-readable last-updated date", "keeps a constant card shape when the blurb is empty" |
| Most recent first | "lists the most recently updated book first" (`updatedAt`, then `createdAt`, then `title`) |
| Opening a book | card is a `Link` to `/project/:projectId` **and** sets `activeProjectId`; "records the project and navigates to its route", "marks the project that is already open" |
| Create via repository only | `NewProjectModal` calls `createProject()`; "saves the project, closes the dialog and shows the new card without a reload" |
| Dismissal writes nothing | "writes nothing when the dialog is cancelled", "writes nothing when Escape closes the dialog" |
| A blank title is refused, not silently invented | `refuses an empty title instead of inventing "Untitled project"` — the dialog refuses rather than storing the placeholder |
| A failed write keeps the input | `NewProjectModal.test.tsx` → "keeps the typed title when the save fails" |
| Blank form on reopen | unmounted while closed, not a state-clearing effect; "starts from a blank form each time it is reopened" |

## 6. Project workspace on `/project/:projectId` — PASS

`pages/project/`: `ProjectWorkspace.tsx` (317) + `PromptDialog.tsx` (125), 21 tests.

| Requirement | Evidence |
| --- | --- |
| The URL opens the book | `useParams()` → trimmed `key`; "records the project from the URL as the open one" |
| A stale selection cannot leak between books | `clearActiveContext()` before `setActiveProject()` when the id differs; "drops a selection left over from another book" |
| Loading / empty / broken / missing are four states | `role="status"` while loading, "No chapters yet…" when empty, `role="alert"` on a rejection, "Project not found" + link home for an unknown id; "says the project is gone, with a way back, when the id matches nothing", "reports a storage failure instead of pretending the book is empty" |
| One subscription, three reads | a single `useLiveQuery` awaits `getProject()` + `listChaptersByProject()` + `listScenesByProject()`; rejection caught into `{ status: 'error' }` because `useLiveQuery` re-throws during render |
| Outline grouping and order | scenes bucketed by `chapterId` in a `Map` from the repository's pre-sorted rows; "files each scene under its own chapter, with the count from the stored row", "lists chapters in the order the repository stores them", "lists a chapter's scenes in stored order" |
| Empty outline / empty chapter are said, not hidden | "invites the first chapter when the book has none", "says a chapter is empty rather than hiding it" |
| Layout | `minmax(0, 3fr) minmax(0, 7fr)` (30 % / 70 %), one column under 48rem, `.app-shell:has(.workspace)` widened to 72rem |
| Clicking a scene | sets `activeChapterId` **and** `activeSceneId`, `aria-current` follows; "opens the clicked scene in the store, the editor and the outline", "moves the current marker when another scene is opened" |
| Editor pane | "Select a scene…" before anything is open ("asks for a scene before anything is open"), `Editor for: <title>` after (Phase 3 note) |
| Chapter/scene creation | `createChapter()` / `createScene()` behind `PromptDialog`; "creates a chapter from the sidebar prompt and shows it", "creates a scene under the chapter that asked, and opens it", "writes nothing when the prompt is dismissed" |
| A real dialog, not `window.prompt()` | `PromptDialog.tsx`: the body only mounts while open (so a reopen starts blank), Escape / Cancel / backdrop close, whitespace refused, a rejected write keeps the typed text and shows `role="alert"` — 6 tests |


---

## 7. Gates green + hygiene — PASS

### 7.1 The four gates

```console
$ cd frontend && npm run typecheck
> frontend@0.0.0 typecheck
> tsc -b
exit=0

$ npm run lint
> oxlint
Found 0 warnings and 0 errors.
Finished in 21ms on 61 files with 116 rules using 8 threads.
exit=0

$ npx vitest run
 Test Files  28 passed (28)
      Tests  384 passed (384)
   Duration  12.12s
exit=0

$ npm run build
✓ 151 modules transformed.
dist/index.html                   0.47 kB │ gzip:   0.30 kB
dist/assets/index-CJ_K2pwP.css    7.16 kB │ gzip:   1.93 kB
dist/assets/index-BIht8Gx3.js   403.20 kB │ gzip: 126.63 kB
✓ built in 228ms
exit=0
```

Zero failures, zero skipped, zero todo. 384 tests across 28 files, up from Phase 1's 260 across 18:
`+124` tests in `+10` files, every one of the ten new files Phase 2's, and no Phase 1 test file
removed.

| Test file (new in Phase 2) | Tests |
| --- | --- |
| `src/data/__tests__/manuscript-schema.test.ts` | 4 |
| `src/data/__tests__/support.test.ts` | 9 |
| `src/data/__tests__/projects.repo.test.ts` | 16 |
| `src/data/__tests__/chapters.repo.test.ts` | 17 |
| `src/data/__tests__/scenes.repo.test.ts` | 24 |
| `src/store/__tests__/useAppStore.test.ts` | 15 |
| `src/pages/dashboard/__tests__/DashboardPage.test.tsx` | 13 |
| `src/pages/dashboard/__tests__/NewProjectModal.test.tsx` | 4 |
| `src/pages/project/__tests__/ProjectWorkspace.test.tsx` | 15 |
| `src/pages/project/__tests__/PromptDialog.test.tsx` | 6 |
| **New total** | **123** |

`src/App.test.tsx` grew from 5 to 6 (the `/project/abc-123` route now asserts the workspace's
"Project not found" instead of the old placeholder). Of the other 18 files, 17 are Phase 1's and
byte-for-byte unchanged; `App.test.tsx` is the one modified suite.

### 7.2 The `.clinerules` constraints, measured

| Constraint | Command | Result |
| --- | --- | --- |
| No legacy model aliases | `grep -rn 'deepseek-chat\|deepseek-reasoner' frontend/src` filtered to non-test hits | **3**, all inside doc comments that *name* the retired aliases (`ai/types.ts`, `provider-config.types.ts`, `ProviderSettingsForm.tsx`) and zero in executable code; every runtime path goes through `CanonicalModelId` |
| No API keys in source | `grep -rnE 'sk-[A-Za-z0-9]{8,}' frontend/src` · `git grep -lE 'sk-[A-Za-z0-9]{16,}'` | **0** in `src`, **0** tracked files |
| No desktop packaging | `grep -rniE 'tauri\|electron' frontend/src frontend/package.json` | **0** |
| Legacy Writingway tree untouched | `git status --short` | only `frontend/` + 3 docs; no Python file, JSON store or `requirements.txt` line modified, no IndexedDB schema file outside `frontend/src/data/` |
| Tests for new logic | every new module has a suite — `manuscript-schema.test.ts` for `db.ts`, one per repository plus `support`, `useAppStore.test.ts`, and one per page (§7.1: 123 tests) | **yes** |

### 7.3 Documentation mirrored

| Document | Phase 2 content |
| --- | --- |
| `DATA_MODEL.md` | §1 surfaces (with `ProjectWorkspace` named as a reader), §2 the `dws` v2 schema — five-store table, typed alias, literal declaration, per-index rationale, what the schema deliberately omits, the v1 → v2 upgrade, a stored row — §3 records + invariants + `wordCount` + API, §9 proof table, §10 planned growth |
| `ARCHITECTURE.md` | route table (`/project/:projectId` → `ProjectWorkspace`), *Project library (Phase 2)*, *Project workspace (Phase 2)* |
| `AI_CONTEXT.md` | Phase 2 deliverables ticked, Phase 2 TODOs narrowed to what is genuinely left (rename/reorder/delete in the outline, a focus trap, Phase 3's editor) |

`DATA_MODEL.md`, `db.ts` and `types.ts` agree line for line — the schema strings, key paths, index
lists, placeholders and store-name constants quoted in §1–§3 above were read out of the source,
not remembered.

---

## Observations (non-blocking, no action required for exit)

1. **`PHASE_1_MANUAL_QA.md` is still open.** Nothing above exercises a live DeepSeek endpoint; Phase
   1's seven-row checklist is still the only thing that can prove the wire format, SSE framing and
   billing figures. Phase 2 adds no network code, so it does not widen that gap.
2. **`@playwright/test` is not installed**, although the stack list mentions it. No Phase 2 test
   needs a browser: every surface test runs in jsdom against `fake-indexeddb`, and the app's own
   `useLiveQuery` behaviour is what the suites assert. End-to-end coverage belongs with the Phase 3
   editor, where "type, wait, reload, text still there" is the claim that actually needs a browser.
3. **Chapters and scenes are created through `PromptDialog`, not `window.prompt()`.** A deliberate
   deviation from the smallest possible implementation (a deviation recorded in `ARCHITECTURE.md`):
   `prompt` is unimplemented in jsdom, blocked in embedded contexts, cannot show a save failure, and
   cannot be asserted on — three of those four are exit-check problems, the fourth is a user-facing
   one.
4. **The rename/reorder/delete half of the outline is not built.** Chapter and scene *creation* is
   wired; `updateChapter`/`updateScene`/`deleteChapter`/`deleteScene` exist and are tested at the
   repository level but no surface calls them yet. That is Phase 3 work, and `AI_CONTEXT.md` records
   it as such.
5. **Focus is not trapped in the two dialogs.** Escape, Cancel and backdrop close are tested; a
   `<dialog>`-grade focus trap is a pending accessibility item (`AI_CONTEXT.md`).
6. **`frontend/src/pages/home/HomePage.tsx` is deleted** — `/` is the project library now, and the
   file had been superseded. Git will show it as `D`.

## Sign-off

| Item | Value |
| --- | --- |
| Checks run | 7 / 7 |
| Passed | 7 |
| Failed | 0 |
| Blocking issues | none |
| Verdict | **Phase 2 is complete and ready to commit.** |

Machine evidence is reproducible with four commands inside `frontend/` — `npm run typecheck`,
`npm run lint`, `npx vitest run`, `npm run build` — plus the greps in §7.2. Re-run all four after
any change to `src/data/`, since every later surface reads through those repositories.

