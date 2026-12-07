# DWS data model — Phase 1

Everything the frontend persists, where it lives, and the rules that keep it readable. The
machine-readable half of this document is `frontend/src/data/db.ts` (database name, version,
stores) and `frontend/src/data/project-ai-settings.ts` (record contract); **edit the two
together** — a schema change that only lands in code is a schema change nobody can review.

Two premises up front:

1. **Nothing is migrated yet.** The legacy PyQt5 application keeps owning `settings.json`,
   `Projects/*.json` and `Projects/<project>/`; Phase 1 adds browser storage *alongside* it and
   never rewrites those files (see `ARCHITECTURE.md` §5).
2. **No secret is ever written to IndexedDB.** The DeepSeek API key has exactly one home — the
   versioned `localStorage` record described in §4 — and it is never copied into a project row,
   a log line or a DOM attribute.

---

## 1. Storage surfaces at a glance

| Surface | Technology | Key / name | Written by | Read by |
| --- | --- | --- | --- | --- |
| Global provider config | `localStorage` | `dws.provider-config.v1` | `saveProviderConfig()` in `components/provider-settings/provider-config.storage.ts` | `loadProviderConfig()` (on mount) |
| Per-project AI overrides | IndexedDB (`dws`, v1) | store `projectAiSettings`, key `projectId` | `saveProjectAiSettings()` in `data/project-ai-settings.ts` | `getProjectAiSettings()` / `listProjectAiSettings()` |
| DeepSeek API key | the global provider config record only | field `apiKey` | the settings form, via `useProviderConfig().save()` | `src/ai/deepseek-client.ts` when a request is made |

There is deliberately no third place. A value that must survive a reload belongs to exactly one
of these rows, so "where did this come from?" has one answer per field.

Zustand stores, React Query caches and component state hold **derived, in-memory** values only;
they are not persistence and must be reconstructible from the two rows above.

---

## 2. The IndexedDB database: `dws`

| Property | Value |
| --- | --- |
| Database name | `dws` (`DATABASE_NAME`) |
| Schema version | `1` (`DATABASE_VERSION`) |
| Stores | `projectAiSettings` |
| Opened | lazily, on first query — importing `db.ts` opens nothing |
| Instances | one app-wide `db`; tests build isolated ones with `createDwsDatabase('test-name')` |

```ts
database.version(1).stores({
  projectAiSettings: 'projectId',
})
```

`projectId` is the primary key and is **not** auto-incrementing: the id comes from the project,
so re-saving the same project must overwrite its row instead of appending a neighbour. There are
no secondary indexes in v1 — every current read is a primary-key lookup or a full `toArray()`
over a table that holds one row per project.

---

## 3. `projectAiSettings` — per-project AI overrides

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

### 3.1 Precedence

Highest wins:

1. **Project row** — `getProjectAiSettings(projectId)`, when it returns a record;
2. **Global provider config** — `dws.provider-config.v1` (`ProviderConfig`);
3. **App defaults** — `DEFAULT_PROVIDER_CONFIG`.

A `null` return means "inherit", which is why the getter resolves to `null` rather than a
default-filled object: only the caller knows what inheriting means for the screen it is on.
`clearProjectAiSettings(projectId)` returns a project to step 2; it is idempotent.

### 3.2 What is *not* per project, and why

| Field | Why it stays global |
| --- | --- |
| `apiKey` | A credential belongs to the browser profile, not to a story. Copying it into every project row would multiply the places a secret can leak from, for no user benefit. |
| `baseUrl` | One endpoint per install, so a proxy cannot be silently swapped per project — that would be an exfiltration vector dressed up as a preference. |

`pickProjectAiOverrides(config)` is the only sanctioned way to project a full config onto the
override shape; it copies exactly `model`, `temperature` and `maxTokens`, so a new field added to
`ProviderConfig` stays global until someone deliberately adds it here.

### 3.3 API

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

## 4. `localStorage`: the global provider configuration

Documented here because it is persistence too, and because the precedence in §3.1 depends on it.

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

## 5. Validation, failure and secrets policy

- **Zod at every boundary.** Parsing happens when a row is written and when it is read back. A
  record that fails the schema is treated as *absent*, never repaired by guesswork: the UI then
  falls back to the global config, which is always a legal state.
- **Reads never throw.** A corrupted `localStorage` blob or a hand-edited IndexedDB row must not
  be able to blank the editor behind an exception.
- **Writes throw only on invalid input** (`ZodError`). That is a programming error, not a user
  error: user input is validated by `validateProviderConfig()` before it reaches storage.
- **Failure isolation in the form.** Saving with a project open writes the global config first and
  the project row second. A rejected config means no project write at all (a project may never
  reference settings that were never saved); a failed project write is reported on its own line
  and never masquerades as a failed config save.
- **No secrets in this model.** `projectAiSettings` rows contain no key and no base URL, so debug
  output derived from them cannot leak one. Anything that must print a key goes through
  `redactApiKey()` / `describeProviderConfig()` (`••••1a2b`).

---

## 6. Migrating the schema

- **IndexedDB:** bump `DATABASE_VERSION` in `frontend/src/data/db.ts`, keep the existing
  `.stores()` call for the *previous* version and add an `.upgrade()` transform. Never reinterpret
  an existing store in place — an old tab and a new tab share one database.
- **`localStorage`:** bump the key suffix (`dws.provider-config.v1` → `…v2`) and read the old key
  once in `loadProviderConfig()`. Versioned keys make a bad migration a non-event (the app falls
  back to defaults) instead of a crash loop.
- **This document** is part of the change: the tables in §2–§4 and the code must agree.

---

## 7. Inspecting the data by hand

DevTools → **Application** → **IndexedDB** → `dws` → `projectAiSettings`. Rows are plain objects;
`updatedAt` is a raw epoch millisecond value.

From a console (no app module access needed):

```js
const request = indexedDB.open('dws')
request.onsuccess = () => {
  const store = request.result.transaction('projectAiSettings').objectStore('projectAiSettings')
  store.getAll().onsuccess = (event) => console.table(event.target.result)
}
```

To reset everything: `indexedDB.deleteDatabase('dws')` plus removing the
`dws.provider-config.v1` key. Both are also what a "clear local data" button will do in a later
phase.

---

## 8. What proves it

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

All of it runs on `fake-indexeddb` (installed globally by `src/test/setup.ts`), so no browser and
no teardown script are involved.

---

## 9. Planned growth (not created in Phase 1)

The legacy JSON stores are the migration backlog. These names are targets, not commitments, and
none of them exist in `db.ts` yet.

| Legacy file (PyQt app) | Planned DWS store | Content |
| --- | --- | --- |
| `Projects/projects.json` | `projects` | project registry (id, title, timestamps) |
| `Projects/<project>/` (hierarchy, scene content, autosaves) | `scenes` / `autosaves` | act–chapter–scene tree plus the rolling autosaves |
| `Projects/prompts.json`, `prompts.bak.json` | `prompts` | prompt library entries |
| `Projects/conversations.json` | `conversations` | Workshop Chat history, one turn per record |
| `compendium/` (`*.json`) | `compendium` | character / location / lore records |
| `settings.json` → `llm_configs` | *replaced*, not migrated | the global record in §4 plus the per-project rows in §3 |

Every one of them will follow the rules above: Zod on both sides, defaults instead of exceptions
on read, no secrets, and this file updated in the same change.
