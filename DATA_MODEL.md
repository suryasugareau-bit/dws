# DWS data model — Phases 1–2

Everything the frontend persists, where it lives, and the rules that keep it readable. The
machine-readable half of this document is `frontend/src/data/db.ts` (database name, version,
stores), `frontend/src/data/types.ts` (the manuscript record contracts) and
`frontend/src/data/project-ai-settings.ts` (the settings record contract); **edit them
together** — a schema change that only lands in code is a schema change nobody can review.

Three premises up front:

1. **Nothing is migrated yet.** The legacy PyQt5 application keeps owning `settings.json`,
   `Projects/*.json` and `Projects/<project>/`; Phases 1–2 add browser storage *alongside* it and
   never rewrite those files (see `ARCHITECTURE.md` §5). Phase 2 creates the stores the legacy
   JSON will eventually be imported *into*; the importer itself is a later phase.
2. **No secret is ever written to IndexedDB.** The DeepSeek API key has exactly one home — the
   versioned `localStorage` record described in §5 — and it is never copied into a project row,
   a log line or a DOM attribute.
3. **One writer per record.** Every manuscript record is produced by a function in
   `frontend/src/data/repositories/`, never assembled in a component, so the invariants in §3
   have exactly one place to be broken.


---

## 1. Storage surfaces at a glance

| Surface | Technology | Key / name | Written by | Read by |
| --- | --- | --- | --- | --- |
| Global provider config | `localStorage` | `dws.provider-config.v1` | `saveProviderConfig()` in `components/provider-settings/provider-config.storage.ts` | `loadProviderConfig()` (on mount) |
| Manuscript (books, chapters, scenes, compendium) | IndexedDB (`dws`, v2) | stores `projects`, `chapters`, `scenes`, `compendium`, key `id` | `data/repositories/*.repo.ts` functions | the same modules' `get*` / `list*` functions, read by surfaces through `useLiveQuery` (today: `pages/dashboard/DashboardPage.tsx` and `pages/project/ProjectWorkspace.tsx`) |
| Per-project AI overrides | IndexedDB (`dws`, v2) | store `projectAiSettings`, key `projectId` | `saveProjectAiSettings()` in `data/project-ai-settings.ts` | `getProjectAiSettings()` / `listProjectAiSettings()` |
| DeepSeek API key | the global provider config record only | field `apiKey` | the settings form, via `useProviderConfig().save()` | `src/ai/deepseek-client.ts` when a request is made |

There is deliberately nowhere else. A value that must survive a reload belongs to exactly one of
these rows, so "where did this come from?" has one answer per field.

Zustand stores, React Query caches and component state hold **derived, in-memory** values only;
they are not persistence and must be reconstructible from the rows above. The one store that exists
today is `src/store/useAppStore.ts` — the open project / chapter / scene, with `null` for "nothing
open", written by the library screen's project cards and by the workspace's scene clicks
(`pages/dashboard/DashboardPage.tsx`, `pages/project/ProjectWorkspace.tsx`) and read by any surface
that needs to know which book is open. Its ids are deliberately **not** persisted:
they are re-derived from the outline at launch, so a stale scene id cannot outlive a delete, an
import or a schema upgrade.

---

## 2. The IndexedDB database: `dws`

| Property | Value |
| --- | --- |
| Database name | `dws` (`DATABASE_NAME`) |
| Schema version | `2` (`DATABASE_VERSION`) |
| Stores | `projectAiSettings` (v1) plus `projects`, `chapters`, `scenes`, `compendium` (v2) |
| Opened | lazily, on first query — importing `db.ts` opens nothing |
| Instances | one app-wide `db`; tests build isolated ones with `createDwsDatabase('test-name')` |
| Typed as | `Dexie & { … }` alias (`DwsDatabase`) with one `EntityTable` per store |

### 2.1 The five stores

| Store | Record | Primary key | Secondary indexes | Rows |
| --- | --- | --- | --- | --- |
| `projects` | `Project` | `id` (UUID string, **not** auto-increment) | `title`, `updatedAt` | one per book |
| `chapters` | `Chapter` | `id` | `projectId`, `[projectId+order]` | one per chapter |
| `scenes` | `Scene` | `id` | `projectId`, `chapterId`, `[chapterId+order]` | one per scene |
| `compendium` | `CompendiumEntry` | `id` | `projectId`, `type`, `[projectId+name]` | one per entry |
| `projectAiSettings` | `ProjectAiSettings` (§4) | `projectId` | none | `0` or `1` per project |

The table is a reading aid; the strings below are the schema. Both live in
`frontend/src/data/db.ts`, and the store names are exported as constants
(`PROJECTS_STORE`, `CHAPTERS_STORE`, `SCENES_STORE`, `COMPENDIUM_STORE`,
`PROJECT_AI_SETTINGS_STORE`) so a typo is a compile error instead of an empty table. Every
generation is declared in full and Dexie replays the chain from 1 upwards: an existing install
upgrades in place, a fresh install simply creates v2's stores.

```ts
export type DwsDatabase = Dexie & {
  projectAiSettings: EntityTable<ProjectAiSettings, 'projectId'>
  projects: EntityTable<Project, 'id'>
  chapters: EntityTable<Chapter, 'id'>
  scenes: EntityTable<Scene, 'id'>
  compendium: EntityTable<CompendiumEntry, 'id'>
}

database.version(1).stores({
  projectAiSettings: 'projectId',
})

database.version(2).stores({
  projects:          'id, title, updatedAt',
  chapters:          'id, projectId, [projectId+order]',
  scenes:            'id, projectId, chapterId, [chapterId+order]',
  compendium:        'id, projectId, type, [projectId+name]',
  projectAiSettings: 'projectId',
})
```

An `EntityTable` alias plus a `createDwsDatabase(name)` factory, rather than
`class DwsDatabase extends Dexie`, because each data test needs its own isolated database: a
class would make the name a constructor detail instead of the seam that `createDwsDatabase('dws-test-1')`
provides. `projectAiSettings: 'projectId'` is the primary key and is **not** auto-incrementing:
the id comes from the project, so re-saving the same project overwrites its row instead of
appending a neighbour. The four v2 stores are keyed by their own `id` (also never
auto-incrementing) and reference their parents by id rather than nesting them — the rules are
in §3.

### 2.2 Why each index exists

None of them is speculative:

| Index | Answers | Read as |
| --- | --- | --- |
| `projects.updatedAt` | "the book I was last in", for a switcher or a resume prompt | `orderBy('updatedAt').reverse()` |
| `projects.title` | the alphabetical sort of the project list, and a future prefix search | index scan |
| `chapters.projectId` | "the chapters of this book" | `where('projectId')` |
| `chapters.[projectId+order]` | the same set, **already sorted** by `order` | compound range scan |
| `scenes.projectId` | every scene of a book — word totals, export, search | `where('projectId')` |
| `scenes.chapterId` | cascade delete, and "the scenes of one chapter" unordered | `where('chapterId')` |
| `scenes.[chapterId+order]` | reading order inside a chapter | compound range scan |
| `compendium.type` | one compendium tab | `where('type')` |
| `compendium.[projectId+name]` | "which entry is called Mira Vale?" | compound range scan |
| `projectAiSettings.projectId` | per-project overrides | primary-key lookup |

The ordered reads are what the compound indexes are for, and they are used exactly that way:
`listChaptersByProject()` and `listScenesByChapter()` read `[parentId+order]` between
`Dexie.minKey` and `Dexie.maxKey`, so rows arrive sorted and no caller sorts by hand — which is
also how `createChapter()` / `createScene()` find the append position (`last().order + 1`) inside
the same transaction as the insert. `listScenesByProject()` is the one deliberate exception: it
uses the plain `projectId` index and sorts in JS by `(chapterId, order, id)`, because a
project-wide read has to order *across* chapters and the compound index only exists per chapter.

### 2.3 What the schema deliberately does not do

| Not present | Because |
| --- | --- |
| Foreign-key constraints | IndexedDB has none. The cascade is a transaction in `deleteProject()` / `deleteChapter()` (§3.4) instead of a constraint, and it is tested. |
| A soft-delete flag (`deletedAt`) | A deleted chapter whose scenes still count towards the word total is worse than an irreversible delete; the app has no undo history yet either. |
| An index on `scenes.content` | Prose is never queried by text — full-text search would be its own store, not a secondary index that copies megabytes of body text into the index. |
| A `[projectId+chapterId]` index | `chapterId` already determines the project, and `[chapterId+order]` is the read that exists. |
| A per-record version / migration counter | The database generation (`DATABASE_VERSION`) versions the *schema*; a record's own shape is versioned by the code that reads it (§7). |
| Nested children (`project.chapters[]`) | A scene must be readable and autosavable without loading its chapter (§3.2 rule 3). |

### 2.4 The v1 → v2 upgrade

```ts
database.version(2).upgrade(async (transaction) => {
  const settings = transaction.table<ProjectAiSettings>(PROJECT_AI_SETTINGS_STORE)
  const rows = await settings.toArray()
  if (rows.length > 0) await settings.bulkPut(rows)
})
```

`projectAiSettings` did not change, so Dexie would carry its rows over by itself — the re-write is
deliberate belt-and-braces. It is idempotent (same key, same values), it turns "we assume
inheritance" into "the upgrade read every row back and wrote it again", and it is the hook a
future v3 would use to *transform* the record instead of merely touching it. The new stores are
created empty: **v2 seeds nothing**, so an upgrade never invents a book the writer did not write.

Both halves are proven by `frontend/src/data/__tests__/manuscript-schema.test.ts`: one case opens
a real v1 database holding two rows, upgrades it, and reads both back unchanged; another asserts
the v2 store names, key paths and index lists.

### 2.5 A stored row, as DevTools shows it

The shapes a `get*` call returns, for orientation when reading the raw data (§8):

```js
// projects        — key: id
{ id: '0f1c…', title: 'The Salt Flats', description: 'A novel about maps.',
  createdAt: 1790000000000, updatedAt: 1790000600000 }

// chapters        — key: id, indexed: projectId, [projectId+order]
{ id: '4b7e…', projectId: '0f1c…', title: 'Act one', summary: '', order: 0 }

// scenes          — key: id, indexed: projectId, chapterId, [chapterId+order]
{ id: '9a02…', projectId: '0f1c…', chapterId: '4b7e…', title: 'The alley at midnight',
  content: 'She counted the doors twice.\n', order: 0, wordCount: 5, updatedAt: 1790000600000 }

// compendium      — key: id, indexed: projectId, type, [projectId+name]
{ id: 'c31d…', projectId: '0f1c…', type: 'character', name: 'Mira Vale',
  description: 'Cartographer. Bad at lying.', injectionPolicy: 'on-demand' }

// projectAiSettings — key: projectId
{ projectId: '0f1c…', model: 'deepseek-flash', temperature: 0.8, maxTokens: 4096,
  updatedAt: 1790000600000 }
```

There are no arrays, no nested objects and no `undefined` slots in any of them: every field is a
string, a number or is absent, so a row round-trips through IndexedDB's structured clone and
through `JSON.stringify()` unchanged.


---

## 3. Manuscript records (v2)

The types live in `frontend/src/data/types.ts`; the functions that write them live in
`frontend/src/data/repositories/` (`projects.repo.ts`, `chapters.repo.ts`, `scenes.repo.ts`, with
the shared rules in `support.ts`). Plain interfaces rather than Zod schemas — see the module
comment in `types.ts` for why — which means the invariants below are enforced by those
repositories and their tests, not by a parser.

### 3.1 Records and their fields

**`Project` → `projects`** — key `id`; indexes `title`, `updatedAt`

| Field | Type | Constraint |
| --- | --- | --- |
| `id` | `string` | `crypto.randomUUID()`; primary key; stamped by `createProject()`, never accepted from a caller |
| `title` | `string` | trimmed; never empty — a blank becomes `Untitled project` |
| `description` | `string` | trimmed; `''` is legal and is the default |
| `createdAt` | `number` | epoch ms; stamped once, never rewritten |
| `updatedAt` | `number` | epoch ms; re-stamped by every `updateProject()`; indexed for "most recent first" |

**`Chapter` → `chapters`** — key `id`; indexes `projectId`, `[projectId+order]`

| Field | Type | Constraint |
| --- | --- | --- |
| `id` | `string` | `crypto.randomUUID()`; primary key |
| `projectId` | `string` | must name an existing project; indexed; **not** patchable (§3.4) |
| `title` | `string` | trimmed; never empty — a blank becomes `Untitled chapter` |
| `summary` | `string` | trimmed; `''` is legal (an unwritten recap) |
| `order` | `number` | finite, `≥ 0`; fractions allowed; appends at `max + 1`; `RangeError` otherwise |

**`Scene` → `scenes`** — key `id`; indexes `projectId`, `chapterId`, `[chapterId+order]`

| Field | Type | Constraint |
| --- | --- | --- |
| `id` | `string` | `crypto.randomUUID()`; primary key |
| `projectId` | `string` | denormalised from the chapter so a whole book loads without a join; **not** patchable |
| `chapterId` | `string` | must name an existing chapter; indexed; **not** patchable |
| `title` | `string` | trimmed; never empty — a blank becomes `Untitled scene` |
| `content` | `string` | stored **verbatim** — never trimmed, never normalised (§3.2 rule 5) |
| `order` | `number` | finite, `≥ 0`; same rules as `Chapter.order` |
| `wordCount` | `number` | non-negative integer, cached by the repository (§3.3) |
| `reasoningLog` | `string[]` | traces the writer kept, oldest first; never indexed; `[]` when there are none (§3.4) |
| `updatedAt` | `number` | epoch ms; re-stamped on every content *or* metadata change |

**`CompendiumEntry` → `compendium`** — key `id`; indexes `projectId`, `type`, `[projectId+name]`

| Field | Type | Constraint |
| --- | --- | --- |
| `id` | `string` | `crypto.randomUUID()`; primary key |
| `projectId` | `string` | owning book; indexed |
| `type` | `CompendiumEntryType` | `character \| place \| item \| lore \| other`; `other` is the import escape hatch |
| `name` | `string` | display name; indexed with `projectId` for lookups |
| `description` | `string` | free text; `''` when the writer only stubbed it out |
| `injectionPolicy` | `InjectionPolicy` | `always \| on-demand \| never` — may prompt assembly inject it unseen? |

`type` is a closed union (`character | place | item | lore | other`) and `injectionPolicy` is
`always | on-demand | never`: the UI renders a fixed set of tabs, and prompt assembly must be able
to answer "may this reach the model?" without interpreting a free string. The flat `compendium`
store (one table, `type` as an index) beats one table per type because the query that matters is
"everything in this project".

`CompendiumEntry` is typed and stored but has **no repository module yet** — Phase 2 has no reader
for one, and a write path with no reader is a contract with no user. It arrives with the
compendium UI.

### 3.2 Invariants

1. **`id` is a `crypto.randomUUID()` string**, never reused and never derived from content:
   renaming a chapter must not move it, and a scene keeps its identity while the writer retypes
   every word of it.
2. **Timestamps are epoch milliseconds** (`Date.now()`), so they sort numerically and survive
   IndexedDB's structured clone. `createdAt` is written once; `updatedAt` is re-stamped by every
   successful patch.
3. **Parents are referenced by id, never nested** — a scene must be readable and autosavable
   without loading its chapter.
4. **`order` is a number, not an array index.** Reordering writes one row, not N; gaps are legal;
   appends read `max(order) + 1` *inside the same transaction as the insert*, so two tabs cannot
   land on the same position. A negative or non-finite `order` throws `RangeError` instead of
   quietly dropping the row out of the range index.
5. **`Scene.content` is stored verbatim** — never trimmed. Leading indentation, trailing blank
   lines and Markdown hard breaks belong to the writer.
6. **`Scene.wordCount` is derived, never scraped from the DOM** (§3.3).
7. **A blank title becomes a placeholder**, never an empty string: `Untitled project`,
   `Untitled chapter`, `Untitled scene` (exported as `UNTITLED_*_TITLE`). A blank `description` or
   `summary` stays blank — those fields are *allowed* to be empty.
8. **`Scene.reasoningLog` is an array of kept traces**, oldest first, appended by the AI output
   pane's "Save reasoning". It is *not* indexed — nothing ever queries across scenes for one — and
   it is stored untrimmed, because a trace's own line breaks are what make it readable. A row
   written before the field existed reads as `[]` (`normalizeReasoningLog()` in §3.4), which is why
   adding the field needed no schema version bump.

### 3.3 The word count

`countWords(content)` counts whitespace-delimited runs (`'one  two\nthree'` → 3), and blank prose
counts 0. Deliberately dumb: a cleverer rule (hyphens, Markdown syntax, CJK segmentation) would
have to be explained to the writer every time the outline disagreed with their editor. A caller
that counts better passes the number in.

It is cached on the record because the outline and the session statistics need totals for a whole
book without loading body text.

| Operation | Effect on `wordCount` |
| --- | --- |
| `createScene()` | computed from the body |
| `updateScene()` without `content` | unchanged — renaming a scene must not change its length |
| `updateScene()` with `content` | recomputed |
| `updateScene()` with an explicit `wordCount` | the caller's number wins; must be a non-negative integer, or `RangeError` |

### 3.4 API

Three modules — `projects.repo.ts`, `chapters.repo.ts`, `scenes.repo.ts` — plus the internal
`support.ts` (`newId()`, `normalizeText()`, `pruneUndefined()`, `normalizeOrder()`,
`normalizeWordCount()`, not re-exported: "what does a blank title become?" must have exactly one
answer in the codebase). Every function takes an optional `database` last argument — the test seam
of §4.3. App code passes nothing.

| Function | Behaviour |
| --- | --- |
| `createProject({ title?, description? })` | Stamps a UUID and both timestamps; returns the stored record. |
| `createChapter({ projectId, title?, summary?, order? })` | Appends at `max(order) + 1` when `order` is omitted; the lookup and the insert share one transaction, so two tabs get 4 and 5 rather than two rows at 4. Throws `TypeError` on a blank `projectId`. |
| `createScene({ projectId, chapterId, title?, content?, order?, reasoningLog? })` | Same append rule per chapter; `wordCount` computed from `content`; `content` stored verbatim; `reasoningLog` normalized by `normalizeReasoningLog()`. Throws `TypeError` on a blank `projectId` or `chapterId`. |
| `getProject(id)` / `getChapter(id)` / `getScene(id)` | The record, or `null` for an unknown **or blank** id; a padded id is trimmed first. |
| `updateProject(id, patch)` / `updateChapter(id, patch)` / `updateScene(id, patch)` | Merges the patch, re-stamps `updatedAt` where the record has one, returns the stored record or `null`. A blank `title` in a patch keeps the old one (a blank title is not a rename); an explicit `undefined` means "leave this field alone". |
| `deleteProject(id)` | Deletes the book **and**, in one transaction, its chapters, its scenes, its compendium entries and its `projectAiSettings` row (scenes first, so a half-applied delete cannot leave a scene whose chapter is gone). |
| `deleteChapter(id)` | Deletes the chapter and its scenes, in one transaction. |
| `deleteScene(id)` | Deletes one scene; siblings keep their `order` values. |
| `listAllProjects()` | Every book, most recently updated first, ties broken by `createdAt` then `title` so two reads in the same millisecond agree. |
| `listChaptersByProject(projectId)` | That book's chapters, in reading order (`[projectId+order]`). |
| `listScenesByChapter(chapterId)` | That chapter's scenes, in reading order (`[chapterId+order]`). |
| `listScenesByProject(projectId)` | The whole book in one read via `projectId`, ordered by `(chapterId, order, id)` — deterministic, so an outline can rely on it. |
| `countWords(content)` | The word count of §3.3, exported so the editor and the repository can never disagree. |
| `normalizeReasoningLog(value)` | Coerces a stored or incoming trace list into `string[]`: a missing field becomes `[]`, non-strings and whitespace-only entries are dropped, order is preserved. Every `Scene` put back on disk passes through it, so an autosaved sentence can never wipe a kept trace. |
| `UNTITLED_PROJECT_TITLE` / `UNTITLED_CHAPTER_TITLE` / `UNTITLED_SCENE_TITLE` | The placeholders (`'Untitled project'`, …), exported so neither a test nor a surface retypes the string. |

The input and patch shapes are exported types (`NewProjectInput`, `NewChapterInput`,
`NewSceneInput`, `ProjectPatch`, `ChapterPatch`, `ScenePatch`), so a caller cannot invent a field
the repository would ignore.

Three decisions worth stating, because they are the ones a later phase will be tempted to undo:

- **The patch types exclude the parent ids** (`ChapterPatch` has no `projectId`; `ScenePatch` has
  no `id`, `projectId` or `chapterId`) and the implementations rebuild the record field by field,
  so a patch forged past the type cannot re-home a row. Moving a scene to another chapter changes
  what prompt assembly sends; that deserves an explicit operation, not a side effect of a text
  patch.
- **Deletes are idempotent and always cascade**, because a scene reachable only through a deleted
  chapter is invisible in the UI while still counting towards the book's word total.
- **Reads return `null` for absent and throw for broken.** Unlike `getProjectAiSettings()` (§4.3),
  which swallows storage failures because the global config is a legal fallback, a repository read
  has no fallback: "the row is not there" and "the database is blocked" must not look identical.

---

## 4. `projectAiSettings` — per-project AI overrides

One row per project, holding the knobs a single project may want to differ on.

| Field | Type | Constraint | Notes |
| --- | --- | --- | --- |
| `projectId` | `string` | 1–128 chars, trimmed | Primary key. `' proj-1 '` and `'proj-1'` are the same project — the schema trims before both the write and the lookup, so whitespace cannot fork a row. |
| `model` | `CanonicalModelId` | `'deepseek-flash' \| 'deepseek-v4-pro'` | Joined from `CANONICAL_MODEL_IDS`; a legacy alias (`deepseek-chat`, `deepseek-reasoner`) is rejected at parse time and therefore unstorable. |
| `temperature` | `number` | `0 ≤ t ≤ 2` | Same range as the form and `ProviderConfigSchema`. |
| `maxTokens` | `number` | integer `≥ 1` | Clamped to `MODEL_LIMITS[model].maxOutputTokens` by `clampMaxTokens()` on **write and on read**. |
| `updatedAt` | `number` | integer `≥ 0` | Epoch milliseconds. Stamped by `saveProjectAiSettings()` — callers never supply it. Sorts numerically, which is why `listProjectAiSettings()` can order rows. |

The Zod contract — the single definition of "a valid row":

```ts
export const ProjectAiSettingsSchema = z.object({
  projectId: z.string().trim().min(1).max(128),
  model: CanonicalModelIdSchema,
  temperature: z.number().min(0).max(2),
  maxTokens: z.number().int().min(1),
  updatedAt: z.number().int().nonnegative(),
})
```

### 4.1 Precedence

Highest wins:

1. **Project row** — `getProjectAiSettings(projectId)`, when it returns a record;
2. **Global provider config** — `dws.provider-config.v1` (`ProviderConfig`);
3. **App defaults** — `DEFAULT_PROVIDER_CONFIG`.

A `null` return means "inherit", which is why the getter resolves to `null` rather than a
default-filled object: only the caller knows what inheriting means for the screen it is on.
`clearProjectAiSettings(projectId)` returns a project to step 2; it is idempotent.

### 4.2 What is *not* per project, and why

| Field | Why it stays global |
| --- | --- |
| `apiKey` | A credential belongs to the browser profile, not to a story. Copying it into every project row would multiply the places a secret can leak from, for no user benefit. |
| `baseUrl` | One endpoint per install, so a proxy cannot be silently swapped per project — that would be an exfiltration vector dressed up as a preference. |

`pickProjectAiOverrides(config)` is the only sanctioned way to project a full config onto the
override shape; it copies exactly `model`, `temperature` and `maxTokens`, so a new field added to
`ProviderConfig` stays global until someone deliberately adds it here.

### 4.3 API

| Function | Behaviour |
| --- | --- |
| `getProjectAiSettings(projectId, database?)` | Row or `null`. `null` for unknown rows, for invalid rows **and** for a storage-level failure (blocked or evicted IndexedDB); never writes; never throws. |
| `saveProjectAiSettings(input, database?)` | Upsert on `projectId`; schema-validated, `maxTokens` clamped, `updatedAt` stamped. Invalid input rejects with the `ZodError` from `.parse()` and writes nothing. |
| `clearProjectAiSettings(projectId, database?)` | Deletes the row; no-op for an unknown or blank id. |
| `listProjectAiSettings(database?)` | Every valid row, oldest `updatedAt` first, corrupt rows skipped. |
| `pickProjectAiOverrides(config)` | The three project-scoped knobs, and nothing else. |
| `isProjectAiSettings(value)` | Type guard for anything arriving from storage or a fixture. |

The optional `database` argument is the test seam (`createDwsDatabase('dws-data-test-1')`), not a
production knob: app code imports `db` and passes nothing.

---

## 5. `localStorage`: the global provider configuration

Documented here because it is persistence too, and because the precedence in §4.1 depends on it.

| Property | Value |
| --- | --- |
| Key | `dws.provider-config.v1` — the suffix **is** the schema generation |
| Shape | `ProviderConfigSchema`: `apiKey`, `baseUrl`, `model`, `temperature`, `maxTokens` |
| Written by | `saveProviderConfig()` only |
| Failure policy | never throws: blocked/absent storage, quota errors, non-JSON and schema-invalid records all fall back to `DEFAULT_PROVIDER_CONFIG` |

`localStorage` rather than IndexedDB because the record is a handful of scalars needed
synchronously at startup, before the first request, and `localStorage` has no async open to wait
on. The trade-off is accepted and recorded: same-origin script can read it, which is exactly why
the key is never logged and never duplicated into IndexedDB. Moving it to a non-exportable
credential store is a Phase 2+ decision, not a Phase 1 task.

---

## 6. Validation, failure and secrets policy

Two record families with two different arrival stories, and therefore two different defences:

- **Settings records** (`projectAiSettings`, the global config) are untrusted on arrival: they
  round-trip through `localStorage`, a hand-editable DevTools panel and an older app version.
- **Manuscript records** (`projects`, `chapters`, `scenes`, `compendium`) are only ever produced by
  `data/repositories/*.repo.ts`, so their rules are enforced by the writer (§3.2) instead of by a
  parser on every read.

The policy:

- **Zod at every settings boundary.** Parsing happens when a settings row is written and when it is
  read back. A record that fails the schema is treated as *absent*, never repaired by guesswork: the
  UI then falls back to the global config, which is always a legal state.
- **Manuscript reads trust the writer, not the row.** A row can only reach these stores through a
  repository, so `get*` returns what is stored and does not re-validate; a hand-edited row is a
  developer's problem, and re-parsing every scene body on every open would cost more than it
  protects.
- **Settings reads never throw.** A corrupted `localStorage` blob or a hand-edited IndexedDB row
  must not be able to blank the editor behind an exception.
- **Manuscript reads throw when storage fails** but return `null` when a row is simply absent —
  "not there" and "the database is blocked" must stay distinguishable, because a repository has no
  global-config fallback to degrade to (§3.4). A surface that keeps them distinguishable for the
  writer is `pages/dashboard/DashboardPage.tsx`: `useLiveQuery` re-throws a query error during
  render, so the querier catches it and shows "your library could not be opened" rather than the
  empty state.
- **Writes throw only on invalid input** (`ZodError` for settings, `TypeError`/`RangeError` for a
  manuscript record). That is a programming error, not a user error: user input is validated by
  `validateProviderConfig()` before it reaches storage.
- **Failure isolation in the form.** Saving with a project open writes the global config first and
  the project row second. A rejected config means no project write at all (a project may never
  reference settings that were never saved); a failed project write is reported on its own line
  and never masquerades as a failed config save.
- **No secrets in this model.** `projectAiSettings` rows contain no key and no base URL, and no
  manuscript record has a field a credential could hide in, so debug output derived from either
  cannot leak one. Anything that must print a key goes through `redactApiKey()` /
  `describeProviderConfig()` (`••••1a2b`).

---

## 7. Migrating the schema

- **IndexedDB:** bump `DATABASE_VERSION` in `frontend/src/data/db.ts`, keep the existing
  `.stores()` call for the *previous* version and add an `.upgrade()` transform. Never reinterpret
  an existing store in place — an old tab and a new tab share one database.
- **`localStorage`:** bump the key suffix (`dws.provider-config.v1` → `…v2`) and read the old key
  once in `loadProviderConfig()`. Versioned keys make a bad migration a non-event (the app falls
  back to defaults) instead of a crash loop.
- **This document** is part of the change: the tables in §2–§5 and the code must agree.

---

## 8. Inspecting the data by hand

DevTools → **Application** → **IndexedDB** → `dws` → pick a store: `projects`, `chapters`, `scenes`,
`compendium` or `projectAiSettings`. Rows are plain objects and every timestamp is a raw epoch
millisecond value, so sort a column numerically rather than lexically.

From a console (no app module access needed):

```js
const request = indexedDB.open('dws')
request.onsuccess = () => {
  const store = request.result.transaction('scenes').objectStore('scenes')
  store.getAll().onsuccess = (event) => console.table(event.target.result)
}
```

The hierarchy is by id, so the quickest orientation is `projects` first, then
`chapters.where('projectId')` for the book you picked, then `scenes.where('chapterId')` for a
chapter — the same route `chapters.repo.ts` and `scenes.repo.ts` take.

To reset everything: `indexedDB.deleteDatabase('dws')` plus removing the
`dws.provider-config.v1` key. Both are also what a "clear local data" button will do in a later
phase.

---

## 9. What proves it

| Invariant | Test |
| --- | --- |
| Store exists, `projectId` is a non-auto primary key | `frontend/src/data/__tests__/project-ai-settings.test.ts` → "dws schema" |
| Round-trip | same file → "round-trips one project" |
| Re-saving a project **updates** one row (`count() === 1`) | same file → "updates — rather than duplicates — on the same projectId" |
| No key / base URL is ever stored | same file → "stores no API key and no base URL" |
| A corrupt row is treated as absent | same file → "defensive reads" |
| A blocked/failing store degrades to `null` instead of throwing | same file → "resolves to null when the store itself fails" |
| `maxTokens` clamped on write *and* on read | same file → the two "clamp" cases |
| The form writes the project row only after a successful global save | `frontend/src/components/provider-settings/__tests__/ProviderSettingsPage.project.test.tsx` |
| v2 opens with the five stores, `id` keys and the index lists in §2 | `frontend/src/data/__tests__/manuscript-schema.test.ts` → "dws schema v2" |
| Every manuscript store is keyed by its own `id`, with exactly the documented indexes | same file → "keys every store by its own id and adds the indexes the queries rely on" |
| An upgrade adds the stores but seeds no data (§2.4) | same file → "starts the manuscript stores empty — v2 does not seed data" |
| A real v1 database upgrades with every `projectAiSettings` row intact | same file → "v1 → v2 upgrade" |
| Chapters and scenes append at `max(order) + 1`, per parent | `chapters.repo.test.ts` / `scenes.repo.test.ts` → "appends …" |
| A reorder writes one row and leaves the siblings' `order` alone | `chapters.repo.test.ts` → "reflects a reorder as exactly one moved row" |
| `order`/`wordCount` outside their domain throw `RangeError` and write nothing | `… → "rejects a bad order and leaves the stored row untouched"`, `scenes.repo.test.ts` → "rejects a fractional word count …" |
| A patch cannot move `id`, `createdAt`, `projectId` or `chapterId` | all three repository suites → "cannot be talked into …" |
| Blank titles fall back to a placeholder; blank summaries/descriptions stay blank | `projects.repo.test.ts` / `chapters.repo.test.ts` / `scenes.repo.test.ts` |
| `content` is stored verbatim | `scenes.repo.test.ts` → "stores the body verbatim" |
| `wordCount` recomputed on body change, kept on a rename, overridable | same file → the four `updateScene` word-count cases |
| Delete cascades without touching other projects | `projects.repo.test.ts` / `chapters.repo.test.ts` → "removes … and nothing else" |
| Unknown and blank ids return `null` / `[]` / resolve, never throw | each repository's "unknown or blank id" cases |
| `listScenesByProject` is grouped and deterministic | `scenes.repo.test.ts` → "… in the same order every time" |
| The shared normalizers behave as documented | `frontend/src/data/__tests__/support.test.ts` |
| The library screen is a live subscription, not a fetch-on-mount | `frontend/src/pages/dashboard/__tests__/DashboardPage.test.tsx` → "picks up a project written by someone else while the page is open" |
| Empty ≠ broken: an empty store shows the invite, never an error | same file → "invites the first novel when nothing exists" |
| Creating a project through the dialog lands in IndexedDB and appears without a reload | same file → "saves the project, closes the dialog and shows the new card without a reload" |
| Cancel / Escape write nothing; a blank title is refused rather than becoming `Untitled project` | same file → the two "writes nothing" cases and "refuses an empty title…" |
| A failed write keeps the dialog open with the typed title intact | `frontend/src/pages/dashboard/__tests__/NewProjectModal.test.tsx` → "keeps the typed title when the save fails" |
| The outline is a live subscription: a chapter or scene written anywhere appears without a reload | `frontend/src/pages/project/__tests__/ProjectWorkspace.test.tsx` → the two "creates … and shows/opens it" cases |
| The outline follows stored order, filing each scene under its own chapter | same file → "lists chapters in the order the repository stores them", "lists a chapter's scenes in stored order" and "files each scene under its own chapter" |
| An id that matches no project is reported, not rendered as an empty book | same file → "says the project is gone, with a way back, when the id matches nothing" |
| A blocked store is a `role="alert"`, never the empty state | same file → "reports a storage failure instead of pretending the book is empty" |
| The selection follows the URL and cannot leak between books | same file → "records the project from the URL as the open one", "drops a selection left over from another book" |

All of it runs on `fake-indexeddb` (installed globally by `src/test/setup.ts`), so no browser and
no teardown script are involved.

---

## 10. Planned growth

What still has no store, or no repository, or no importer:

| Legacy file (PyQt app) | DWS target | Status |
| --- | --- | --- |
| `Projects/projects.json` | `projects` store | **store + repository exist** (Phase 2); importer pending |
| `Projects/<project>/` hierarchy | `chapters` + `scenes` stores | **stores + repositories exist** (Phase 2); importer pending |
| `compendium/` (`*.json`) | `compendium` store | **store + type exist** (Phase 2); repository and UI pending |
| `Projects/<project>/` autosaves | `autosaves` store | not started |
| `Projects/prompts.json`, `prompts.bak.json` | `prompts` store | not started |
| `Projects/conversations.json` | `conversations` store | not started |
| `settings.json` → `llm_configs` | *replaced*, not migrated | the global record in §5 plus the per-project rows in §4 |

Importing legacy JSON is the next data phase, and it is the one that has to be idempotent: run it
twice and the second run must not duplicate a chapter. Every store above will follow the rules in
§3 and §6 — validated at the boundary, defaults instead of exceptions on read, no secrets, and this
file updated in the same change.
