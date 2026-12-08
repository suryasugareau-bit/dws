# AI_CONTEXT.md - DeepSeek Writing Studio (DWS)

## Project
- Name: DeepSeek Writing Studio (DWS)
- Base: Fork of a-omukai/Writingway (v2)
- AI Backend: DeepSeek API only - deepseek-flash (default), deepseek-v4-pro
- Frontend: React/TypeScript (migration begins in Phase 1, coexisting with legacy)
- Persistence: Browser IndexedDB (source of truth); Python launcher retained for static serving and optional proxy
- Deployment: Browser-first; PWA installable; Tauri desktop shell dropped from scope
- Target platform: macOS Monterey (12.x) with Chrome 150

## Current Phase
- Phase: 2 - Manuscript Data Layer (frontend)
- Status: IN PROGRESS - data layer landed (types, Dexie v2, repositories, 89 data tests); no UI
  consumes it yet, so `getProjectAiSettings()` still has no reader
- Branch: cut `phase-2-manuscript` before Phase 3

## Completed Phases
- Phase 0 - Foundation & Environment Setup (tag v0.1.0-phase0)
- Phase 1 - Frontend Foundation & DeepSeek Integration (React 18 + TS + Vite shell, DeepSeek client,
  typed errors/retry/cost/session tracking, provider settings UI, Dexie persistence, dev harness)

## Phase 0 Deliverables
- [X] Forked repo with phase-0-foundation branch and v0.0.0-baseline tag
- [X] README-dev.md
- [X] scripts/verify-env.sh
- [X] .env.example + .gitignore
- [X] .clinerules
- [X] BASELINE_RUN.md
- [X] DEEPSEEK_CONNECTIVITY_TEST.md
- [X] ARCHITECTURE.md
- [X] AI_CONTEXT.md (this file)

## Phase 1 Deliverables
- [X] React 18 + TypeScript + Vite app in `frontend/`, additive to the PyQt legacy tree
- [X] `src/ai/types.ts` - canonical IDs (`deepseek-flash`, `deepseek-v4-pro`), Zod schemas
- [X] `src/ai/deepseek-client.ts` - `complete()`, `completeJson()`, `stream()` with
      `reasoning_content` capture + verbatim passback, `fetchImpl` DI seam
- [X] `src/ai/errors.ts` - 14-class taxonomy with `retryable` / `retryAfterMs`
- [X] `src/ai/retry.ts` - exponential backoff + jitter, `Retry-After` honoured
- [X] `src/ai/cost.ts` / `session-tracker.ts` / `prompt/model-limits.ts` - cost, session totals, ceilings
- [X] Provider settings UI (`components/provider-settings/`) - Zod-validated config in one
      `localStorage` record, key masked everywhere
- [X] Routing (`App.tsx`) + `/dev/provider-test` dev-only harness with 7 sections
- [X] Persistence (`src/data/`) - Dexie `dws` v1, `projectAiSettings`, mirrored in DATA_MODEL.md
- [X] 260 tests across 18 files, typecheck + lint + build green
- [X] PHASE_1_EXIT_REPORT.md (10/10 PASS) and PHASE_1_MANUAL_QA.md (real-key checklist)

## Phase 2 Deliverables (complete - PHASE_2_EXIT_REPORT.md: 7/7 PASS)
- [X] `src/data/types.ts` - `Project`, `Chapter`, `Scene`, `CompendiumEntry` (+ `CompendiumEntryType`,
      `InjectionPolicy`); plain interfaces, invariants documented in the module comment
- [X] `src/data/db.ts` - `DATABASE_VERSION = 2`: `projects`, `chapters`, `scenes`, `compendium` plus
      compound indexes; `.upgrade()` re-writes `projectAiSettings` so the v1 rows provably survive
- [X] `src/data/repositories/` - `support.ts` (id/order/word-count normalizers), `projects.repo.ts`,
      `chapters.repo.ts`, `scenes.repo.ts` (cascade deletes, `max(order)+1` appends, cached
      `wordCount`, patches that cannot re-home a row)
- [X] DATA_MODEL.md mirrored to v2 (§2 schema + upgrade, §3 manuscript rules, §9 proof table)
- [X] `src/store/useAppStore.ts` - Zustand 5 selection store (`activeProjectId` /
      `activeChapterId` / `activeSceneId`, `null` = nothing open), in-memory by design;
      `dexie-react-hooks` installed so surfaces can read the stores reactively with `useLiveQuery`
- [X] `pages/dashboard/` - the first reader of the data layer: `/` lists every project from
      `useLiveQuery(() => listAllProjects())` in a responsive grid (title, description, `<time>`
      last-updated), keeps loading / empty / broken as three distinct screens, and cards set
      `activeProjectId` and link to `/project/:projectId`; `NewProjectModal.tsx` creates through
      `createProject()` with Cancel / Escape / backdrop close and a failed-save message
- [X] `pages/project/` - `/project/:projectId` is a real surface: `ProjectWorkspace.tsx` reads the id
      with `useParams()`, records it in `useAppStore` (clearing a selection from another book first),
      renders chapters + their scenes from one `useLiveQuery` in a 30% / 70% outline+editor grid, and
      creates chapters/scenes through `chapters.repo.ts` / `scenes.repo.ts` behind `PromptDialog.tsx`;
      clicking a scene sets `activeChapterId` + `activeSceneId`. The editor pane is still a
      placeholder ("Editor for: …") - that is Phase 3
- [ ] `compendium.repo.ts` - store and type exist; the repository ships with the compendium UI
- [X] PHASE_2_EXIT_REPORT.md - 7/7 checks PASS (schema, records, repositories, store, library, workspace, gates + hygiene)
- [ ] Phase 2 manual QA pass - the live-key checklist in PHASE_1_MANUAL_QA.md is still open

## Do Not Touch (Phase 0)
- Python launcher/server files
- IndexedDB schema files
- Provider configuration file (refactored in Phase 1)

## Legacy Model Aliases - FORBIDDEN
deepseek-chat and deepseek-reasoner retired 2026-07-24. Use deepseek-flash and deepseek-v4-pro exclusively.

## Open TODOs for Phase 2
- [ ] Run PHASE_1_MANUAL_QA.md once against a live key (wire format, SSE framing, billing figures)
- [ ] Project switcher / project list on `/` backed by Dexie - **done** for list + create
      (`pages/dashboard/`) and for opening a book (`pages/project/ProjectWorkspace.tsx`); still to
      come: rename/delete from the card, chapter/scene rename + reorder + delete in the outline, a
      focus trap on the two dialogs, and nothing yet reads `getProjectAiSettings()`
      (`saveProjectAiSettings()` is reachable only from settings)
- [ ] Zustand store for app/project state - **partly done**: `store/useAppStore.ts` holds the active
      project/chapter/scene ids, written by the dashboard and by the workspace's scene clicks; still to
      come, per surface, is the outline/editor store (pick one of Zustand or `@tanstack/react-query`
      per surface rather than both; `dexie-react-hooks` is installed and is the sanctioned way to read
      Dexie reactively)
- [ ] Lazy-load `dexie` so the initial bundle does not pay for persistence before first query
- [ ] Scene/editor surface (Phase 3): the text pane behind "Editor for: …" - autosave through
      `updateScene()`, cached `wordCount`, and Bucket A logic from ARCHITECTURE.md §7.1 (never port
      PyQt widgets)
- [ ] Prompt assembly against `ai/prompt/model-limits.ts` ceilings; keep `clampMaxTokens()` the only
      place a window size is assumed
- [ ] Re-run the four gates (`typecheck`, `lint`, `vitest run`, `build`) after every change to `src/ai/`
- [ ] No Tauri / Electron / desktop packaging, ever (`.clinerules`)

## Release Commands (not yet run)
```bash
git checkout -b phase-1-deepseek
git add frontend/ ARCHITECTURE.md DATA_MODEL.md README-dev.md PHASE_1_MANUAL_QA.md PHASE_1_EXIT_REPORT.md AI_CONTEXT.md .gitignore
git commit -m "Phase 1: React foundation and DeepSeek integration"
git tag -a v0.2.0-phase1 -m "Phase 1 complete: DeepSeek client, settings UI, persistence, dev harness"
git checkout main && git merge --no-ff phase-1-deepseek && git push -u origin phase-1-deepseek --tags
```
