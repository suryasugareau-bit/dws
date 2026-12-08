# ARCHITECTURE.md — DeepSeek Writing Studio (`dws/`)

> **Phase 0 deliverable.** Documentation only — no source file was created, moved, or modified to
> produce this map. Generated 2026-12-07 from the tree on branch `phase-0-foundation`.
>
> Verified numbers: **113 git-tracked Python files**, **87 of them import PyQt5**, **19 are
> Qt-free logic modules** (plus 7 package `__init__.py`), **0 JavaScript/TypeScript/CSS files**.

---

## 0. Read this first — three premises in the brief do not match this repo

The repository today is **legacy Writingway 2: a single-process PyQt5 desktop application**. It has
no web frontend, no browser storage, and no HTTP server. Two of the requested items therefore
describe things that **do not exist yet**, and inventing plausible-sounding paths for them would be
worse than useless. Each is documented in both tenses — *what is there today* and *where Phase 1
will create the real thing*:

| Brief item | Reality in `dws/` today | Where it will exist |
| --- | --- | --- |
| "Server launcher" | There is **no server**. The launcher is a desktop GUI: `main.py` → `QApplication` → `workbench.WorkbenchWindow`. No Flask/FastAPI/`http.server`/uvicorn/websocket anywhere in the tree. | Phase 1 adds a static-file/dev server for the React build (serving `frontend/dist`), optionally a DeepSeek key proxy. |
| "IndexedDB-related files" | **None.** `indexedDB` / `idb` appear nowhere in the code; all persistence is JSON files on disk (`settings.json`, `Projects/*.json`, `conversations.json`, autosave files). | Phase 1 `frontend/src/db/` — Dexie schema, migrations, repositories (source of truth per `AI_CONTEXT.md:8`). |
| "Current frontend is JavaScript/HTML" | **It is Python/PyQt5.** There are no `.js`, `.mjs`, `.jsx`, `.ts`, `.tsx`, or `.css` files at all. The only `.html` files are *generated output*, never hand-written UI: `test.html` (a committed sample of the statistics export) and `Projects/**/*.html` (exported scenes, git-ignored). | Phase 1 introduces React 18 + TypeScript + Vite **alongside** the legacy GUI (see §6). |

The one brief item that matches reality exactly is the provider configuration file — it is real,
it is loaded at import time, and it is genuinely fragile (§4, §5).

---

## 1. Top-level directory tree (2-3 levels)

```
dws/
├── main.py                          PyQt5 launcher: import-order fixes, gettext, QApplication
├── workbench.py                     main window: project gallery, menu bar, settings cog
├── start.sh / start.bat             activate venv, then `python main.py`
├── setup_writingway.sh / .bat       create venv + `pip install -r requirements.txt` + spaCy model
├── copy_userFiles.sh / .bat         copy user data in from an older Writingway install
├── requirements.txt                 pip dependency set (PyQt5, langchain*, spaCy, whisper, faiss…)
├── pyproject.toml                   ruff / mypy / pyright config, dev extras, py311 pin
├── version.json                     {"version": "1.0.1"}
├── settings.json                    runtime settings store, incl. llm_configs   (git-ignored)
├── .env                             DeepSeek secrets                             (git-ignored)
├── MyFirstProject_structure.json    sample project hierarchy (tracked, template only)
├── prompts_MyFirstProject.json      sample prompt library (tracked, template only)
├── test.html                        committed sample of a statistics HTML export
├── README.md / README-dev.md        user + developer docs
├── AI_CONTEXT.md                    project charter, phase state, do-not-touch list
├── BASELINE_RUN.md                  Phase 0 smoke-run record
├── DEEPSEEK_CONNECTIVITY_TEST.md    Phase 0 provider connectivity procedure
├── ARCHITECTURE.md                  this file
├── DATA_MODEL.md                    Phase 1 persisted schema: IndexedDB `dws` + the provider-config record
├── PHASE_1_MANUAL_QA.md             Phase 1 manual acceptance run for `/dev/provider-test` (7 rows)
├── PHASE_1_EXIT_REPORT.md           Phase 1 exit verification: 10 machine checks, all PASS
├── .github/
│   ├── assets/
│   ├── parameters/setup-macports-arm64.yaml      MacPorts packages for CI (portaudio)
│   └── workflows/build-osx-arm64.yml             PyInstaller macOS arm64 release workflow
├── Projects/                                     user data root            (git-ignored)
│   ├── BaselineTest/  Deepy/  default/           one folder per project (scenes, autosaves)
│   ├── projects.json                             project registry
│   ├── project_settings.json                     per-project settings
│   └── prompts.json / prompts.bak.json           live prompt library + rolling backup
├── assets/                                       static resources, no code
│   ├── backgrounds/  dictionaries/  icons/  quotes/
│   ├── locale/{de,es,fr,ja,ko,pl,pt,ru,zh}/      translation assets
│   └── logo.png
├── compendium/                                   characters / locations / lore + AI dialog
├── exporter/                                     DOCX / PDF / HTML export
├── frontend/                                     Phase 1 React 18 + TS + Vite SPA (port 5173, additive)
├── muse/                                         prompt library: assembly, storage, panel
├── project_window/                               project editor: tree, scene editor, summaries
├── pyinstaller/
│   ├── Writingway_osx.spec                       release build definition
│   └── Writingway/                               onedir build scaffold
├── scripts/verify-env.sh                         Phase 0 toolchain check (node/npm/git/python)
├── settings/                                     settings store, LLM providers, dialogs, themes
├── util/                                         cross-cutting helpers + per-language analyzers
│   └── analyzers/                                23 language modules + shared analyzer
├── workshop/                                     "Workshop Chat": RAG, embeddings, chat sessions
└── venv/                                         local virtualenv — excluded from this map
```

Excluded from the tree and from every count in this document: `venv/`, `__pycache__/`, `.git/`,
`node_modules/` (including `frontend/node_modules/`), `build/`, `dist/` (including `frontend/dist/`)
and `frontend/coverage/`.

---

## 2. What each top-level folder is for

**`compendium/`** — the story bible. `compendium_manager.py` (Qt-free, fully portable) owns the
character/location/lore records and a `CompendiumEventBus` that other modules subscribe to for
change notifications; the rest of the folder is presentation: `compendium_panel.py` and
`context_panel.py` (side panels), `enhanced_compendium.py` (searchable table view),
`ai_compendium_dialog.py` (LLM-assisted entry extraction), `pov_combobox.py`. Records are merged
into prompts as context, so the manager's data shape is effectively a public contract.

**`exporter/`** — everything that turns a project into a document. `export_dialog.py` is the UI,
`export_pdf.py` renders PDF/HTML, `heading_formatter.py` (Qt-free) computes the heading tree and
numbering (`HeadingFormatter`, `HeadingFormat`, `NumberingUtility`), `heading_style_editor.py` edits
those styles visually, and `export_settings_manager.py` (Qt-free) persists them as JSON. The
numbering model is shared by every export target, so changing it changes all exported documents.

**`frontend/`** — **Phase 1 only, additive.** A React 18 + TypeScript + Vite single-page app that
runs beside the PyQt GUI and touches none of the Python modules above. Contains `src/ai/` (DeepSeek
client + its tests), `src/components/provider-settings/`, `src/config/`, `src/data/` (Dexie schema),
`src/pages/provider-test/` and `src/test/` (`setup.ts`, MSW handlers). Config lives in
`vite.config.ts` (alias `@` → `src`, Vitest inside the same file), `tsconfig.app.json` (mirrors the
alias) and `package.json` (scripts: `dev`, `build`, `typecheck`, `test`, `test:watch`, `lint`). Phase 1 steps
1.1–1.12 have landed — the DeepSeek client (`complete` / `completeJson` / `stream`), the typed error
hierarchy with retry, cost and session accounting, routing plus the provider settings screen, and the
`dws` IndexedDB schema (`DATA_MODEL.md`) — but the provider settings screen is still the only
product-visible surface (§6).

**`muse/`** — the prompt library and the "generate" path. `prompt_handler.py` (Qt-free) exposes
`assemble_final_prompt`, `preview_final_prompt` and `send_final_prompt`, the funnel every
generation passes through; `prompt_utils.py` (Qt-free) loads/saves the prompt store and always
writes a `prompts.bak.json` backup; `prompt_panel.py` is the prompt list plus the provider/model
combo, and `prompt_preview_dialog.py` shows the assembled text before sending.

**`project_window/`** — the editor, and the largest folder (20 modules, ~920-line orchestrator).
`project_window.py` wires the activity bar, toolbar, project tree, scene editor, bottom stack and
search/replace together; `project_model.py` holds the in-memory hierarchy and emits change signals;
`project_structure_manager.py` performs the act/chapter/scene mutations that reach disk;
`project_tree_widget.py`, `tree_manager.py`, `scene_editor.py`, `focus_mode.py`,
`rewrite_feature.py`, `search_replace_panel.py` are widgets; `summary_controller/model/service`
implement LLM summaries; `project_settings_manager.py` (Qt-free) reads/writes per-project settings;
`token_limit_dialog.py` and `progress_dialog.py` are small utilities.

**`settings/`** — configuration, LLM plumbing and app-wide services (13 modules).
`settings_manager.py` (Qt-free) is the `SettingsManager` singleton exported as `WWSettingsManager`,
the only reader/writer of `settings.json`. `llm_api_aggregator.py` (Qt-free) defines one class per
provider family plus `CustomProvider` (any OpenAI-compatible endpoint) and the `LLMAPIAggregator`
facade; `llm_worker.py` wraps it in a `QThread`. `provider_dialog.py`, `provider_info_dialog.py`,
`settings_dialog.py`, `llm_settings_dialog.py` are the dialogs; `theme_manager.py`,
`translation_manager.py`, `selection_manager.py`, `autosave_manager.py` (Qt-free) and
`backup_manager.py` are app-wide services.

**`util/`** — cross-cutting helpers that belong to no single feature (21 modules + `analyzers/`).
The biggest item is text analysis: `base_text_analysis.py` + `text_analysis.py` (English) form the
Qt-free core, `analyzers/` holds 23 per-language modules, and `text_analysis_gui.py` is the window.
`statistics.py` (1,695 lines) computes project statistics and renders the HTML report that
`test.html` is a sample of. Also here: `color_manager.py` (theme colour helpers),
`find_dialog.py`, `tts_manager.py` (Qt-free speech), `web_llm.py` (embedded browser via
PyQtWebEngine), `whisper_app.py` (audio transcription), `wikidata_dialog.py`, and the Internet
Archive tools (`ia_*.py`).

**`workshop/`** — "Workshop Chat", the long-form AI conversation feature (16 modules).
`workshop_model.py`, `chat_session.py` (`BaseChatSession` + writing-coach/role-play sessions),
`conversation_manager.py`, `conversation_history_manager.py` (token estimation, summarisation,
pruning) and `project_context_provider.py` are Qt-free logic; `embedding_manager.py` (Qt-free)
builds the FAISS embedding index; `rag_*.py` are the retrieval pipelines and their progress UIs;
`workshop_controller.py` converts model events into Qt signals; `workshop_view.py`,
`new_chat_dialog.py`, `audio_utils.py` are UI/IO.

**`pyinstaller/`** — packaging only. `Writingway_osx.spec` is the authoritative release build
definition (hidden imports, `copy_metadata` calls, bundle layout) and `Writingway/` is the onedir
scaffold. A new runtime dependency usually needs a matching edit here and in
`.github/workflows/build-osx-arm64.yml`.

**`scripts/`** — developer tooling. Currently one file: `verify-env.sh`, the Phase 0 gate that
checks node ≥ 20, npm ≥ 10, git ≥ 2 and python3 before any frontend work starts.

**`.github/`** — CI and repo metadata: `workflows/build-osx-arm64.yml` builds the macOS arm64
release on tag push, `parameters/setup-macports-arm64.yaml` pins the MacPorts packages it needs
(portaudio for `pyaudio`), and `assets/` holds repo images.

**`Projects/`** (git-ignored) — the runtime data root, not code. Each subfolder is one project
(`BaselineTest/`, `Deepy/`, `default/`) holding the hierarchy file, scene content and autosaves; the
shared JSONs beside them (`projects.json`, `project_settings.json`, `prompts.json`,
`prompts.bak.json`) are the live application stores. This is the data Phase 1 must keep readable.

**`assets/`** — static resources only: backgrounds, icons, dictionaries, quote files, per-language
translation assets under `locale/`, and the logo. No Python.

**`venv/`** — the local virtualenv created by `setup_writingway.sh`. Never referenced by source,
never edited by hand, excluded from every listing above.

---

## 3. Critical files, one line each

### 3.1 Launcher (there is no server to launch)

| File | One line | Lines |
| --- | --- | --- |
| `main.py` | **Launcher.** Applies import-order fixes (torch before PyQt5, patched `importlib.metadata.version`), initialises `TranslationManager` before gettext, checks deps, then creates `QApplication` and shows `WorkbenchWindow`. | 140 |
| `start.sh` / `start.bat` | Activates `venv/` (setting `KMP_DUPLICATE_LIB_OK=TRUE`) and runs `python main.py`. | 13 |
| `workbench.py` | Main window: project gallery, menu bar, and the settings cog → `open_settings()` (L530). | 702 |
| `project_window/project_window.py` | Per-project editor shell that instantiates every panel, tree and toolbar. | 920 |

No static file server, dev server, or backend API exists in this repository today; the app talks to
DeepSeek directly from the Qt process (see §3.2).

### 3.2 Provider configuration

| File | One line | Lines |
| --- | --- | --- |
| `settings/llm_api_aggregator.py` | **The provider configuration file (code).** `LLMProviderBase` + one subclass per family (`OpenAIProvider` 166, `AnthropicProvider` 234, `GeminiProvider` 273, `OllamaProvider` 366, `OpenRouterProvider` 425, `TogetherAIProvider` 493, `LMStudioProvider` 577, **`CustomProvider` 598**), `WW_Aggregator` 625, `LLMAPIAggregator` 700; builds `ChatOpenAI(base_url, api_key, model_name)` and caches instances per session. | 872 |
| `settings/settings_manager.py` | **The provider configuration file (store access).** `SettingsManager` singleton (`WWSettingsManager`, L561) with `DEFAULT_SETTINGS` L21-71 (`llm_configs`, `active_llm_config`), migration `_convert_old_settings` L153, `get_active_llm_name` L246, `update_llm_configs` L323. | 588 |
| `settings.json` | The runtime store the two files above read/write (`llm_configs`, `active_llm_config`). Git-ignored — it holds live API keys. | — |
| `settings/provider_dialog.py` | The dialog that edits endpoint / model / API key / timeout and has the **Test** button. | 348 |
| `settings/llm_worker.py` | `QThread` wrapper that runs `send_prompt_to_llm` off the UI thread. | 67 |

### 3.3 "Frontend entry point"

| File | One line |
| --- | --- |
| `main.py` → `workbench.WorkbenchWindow` → `project_window/project_window.py` | The whole UI entry chain: process start → `QApplication` → workbench → project editor. **There is no `index.html`, no `main.tsx`, no router.** |
| `settings/settings_dialog.py` | Global Preferences dialog (General / Appearance / Providers), the closest thing to an app-wide settings page. |
| `muse/prompt_panel.py`, `workshop/workshop_view.py` | The two surfaces where a prompt is actually typed and sent. |

### 3.4 "IndexedDB-related files"

| File | Status |
| --- | --- |
| — | **None existed** before Phase 1: zero matches for `indexedDB`, `idb`, or any browser-storage API in the legacy tree. Phase 1 created `frontend/src/data/db.ts` — database `dws`, `DATABASE_VERSION = 1`, store `projectAiSettings` keyed by `projectId` — plus `project-ai-settings.ts` (the record contract and its accessors). `DATA_MODEL.md` is the schema document; the legacy JSON stores below stay authoritative for the PyQt app and are not rewritten. |
| Today's equivalent (must stay readable) | `settings.json` (settings + provider keys), `Projects/*.json` + `Projects/<project>/` (hierarchy, scene content, autosaves), `Projects/conversations.json` (Workshop Chat history), `Projects/prompts.json` + `prompts.bak.json` (prompt library), `Projects/projects.json` (registry). |

### 3.5 Other files that matter

| File | One line |
| --- | --- |
| `settings/autosave_manager.py` | Qt-free autosave: builds scene identifiers/paths, loads the newest autosave, keeps the last 6. |
| `muse/prompt_handler.py` | `assemble_final_prompt` / `send_final_prompt` — the single funnel for prompt assembly and dispatch. |
| `project_window/project_model.py` | In-memory project hierarchy + change signals (Qt-coupled). |
| `project_window/project_structure_manager.py` | Act/chapter/scene add/rename/move operations that persist the hierarchy. |
| `util/statistics.py` | Computes project statistics and renders the HTML report (source of `test.html`). |
| `exporter/heading_formatter.py` | Heading tree + numbering shared by every export format. |
| `pyinstaller/Writingway_osx.spec` | Release build definition; must match `requirements.txt` changes. |
| `scripts/verify-env.sh` | Phase 0 toolchain gate (node ≥ 20, npm ≥ 10, git ≥ 2, python3). |

---

## 4. Fragile areas — do not modify without understanding the dependents

Ranked by blast radius. "Dependents" = what breaks or silently misbehaves when the contract shifts.

| File | Why it is fragile | Dependents / blast radius |
| --- | --- | --- |
| `main.py` | The order of its first 60 lines is load-bearing: `import torch` before `PyQt5` works around a Windows `c10.dll` failure; `importlib.metadata.version` is monkey-patched globally (L56-57) before `moviepy`/`whisper` import; `TranslationManager` must be imported **before** `from gettext import gettext` (L8-10) or every string stays untranslated. `check_dependencies()` runs before `QApplication` exists. | Whole app fails to start, or starts untranslated. |
| `settings/settings_manager.py` | `WWSettingsManager` is instantiated **at import time** (L561) and every module reads through that one instance. `_load_settings` writes defaults and migrates old files via `_convert_old_settings` (L153) — a shape change silently rewrites users' `settings.json`. `llm_configs` is keyed by user-chosen names with `active_llm_config` pointing at a key. | Every window, prompt send, autosave, export, theme, translation. A bad default can wipe live provider keys. |
| `settings/llm_api_aggregator.py` | Provider classes are **auto-discovered** via `LLMProviderBase.__subclasses__()` (used by `get_llm_providers`), so adding/renaming/removing a class changes the provider dropdown everywhere. Instances are cached per session (`_provider_cache`), so edits need an app restart. `CustomProvider` carries quirks (blank key → `"not-needed"` → HTTP 401; default endpoint `http://localhost:11434/v1/`). | Provider dropdowns, the Test button, all generation, Workshop Chat. |
| `project_window/project_window.py` | 920-line orchestrator that wires every panel by hand; most cross-module signals are connected here, so a "small" rename breaks unrelated features at runtime — no static check catches Qt signal wiring. | Toolbar, tree, editor, search, summaries, prompt panel, compendium context. |
| `project_window/project_model.py` | Holds the in-memory hierarchy that the tree, autosave, statistics and export all read; its signals are the only notification path. | Tree view, autosave naming, statistics, export, focus mode. |
| `project_window/project_structure_manager.py` | Performs hierarchy mutations that `autosave_manager.build_scene_identifier` relies on (it joins the hierarchy list into filename parts). Reordering or renaming changes on-disk autosave paths and orphans existing autosaves. | Autosave, load-latest, scene files, statistics. |
| `settings/autosave_manager.py` | Encodes the on-disk autosave naming/uuid scheme and the "keep last 6" cleanup, plus a protected-backup exemption list. Changing the scheme silently loses users' recovery points. | Data recovery for every project. |
| `muse/prompt_utils.py` | Writes both `prompts.json` and `prompts.bak.json`; several modules read that schema directly (prompt panel, handler, exporters). | Prompt library, generation path, `prompts_MyFirstProject.json` template. |
| `workshop/conversation_manager.py`, `workshop/conversation_history_manager.py` | Own `conversations.json` persistence plus token-budget pruning/summarisation thresholds. Wrong pruning silently deletes chat history or overflows the context window. | Workshop Chat history, DeepSeek token cost. |
| `util/statistics.py` | 1,695 lines that read project JSON directly and embed the HTML report template; that report is the de-facto output contract (`test.html` is a committed sample). | Statistics window and every exported HTML report. |
| `exporter/heading_formatter.py` | Single numbering model consumed by PDF, DOCX and HTML export; changing it renumbers every previously exported document. | All export formats. |
| `pyinstaller/Writingway_osx.spec`, `.github/workflows/build-osx-arm64.yml` | Release path only — a missing `copy_metadata(...)` or hidden import is invisible in dev and fails only in the frozen build (`main.py`'s `hooked_version` exists precisely for this). | Shipped macOS builds. |
| `settings/translation_manager.py`, `assets/locale/**` | Language is chosen at startup from `settings.json` and applied before any widget exists; locale assets are loaded by name. | Every visible string. |

---

## 5. Phase 0 "do not touch" list

`AI_CONTEXT.md:31-34` names three items. Mapped to the real tree — nothing here may be edited,
moved, reformatted, or given a new schema during Phase 0:

1. **Python launcher ("/server") files** — `main.py`, `workbench.py`, `start.sh` / `start.bat`,
   `setup_writingway.sh` / `.bat`. There is no server among them; the GUI *is* the launcher. Phase 1
   adds the dev/static server as **new** files (§0) and does not convert these.
2. **IndexedDB schema files** — *none exist yet*, so the rule is "do not pre-create them in Phase 0".
   Phase 1 owns `frontend/src/data/`. Equally off-limits is any change to the **on-disk JSON shapes**
   that IndexedDB will later migrate: `settings.json` (`llm_configs`, `active_llm_config`),
   `Projects/projects.json`, `Projects/project_settings.json`, `Projects/prompts.json`,
   `Projects/conversations.json`, project hierarchy files, and autosave filenames.
3. **Provider configuration file (refactored in Phase 1)** — `settings/llm_api_aggregator.py`
   together with its store/access layer `settings/settings_manager.py` (`DEFAULT_SETTINGS`,
   `llm_configs` methods) and the editing dialogs `settings/provider_dialog.py` +
   `settings/settings_dialog.py`. Read them (§3.2), document them
   (`DEEPSEEK_CONNECTIVITY_TEST.md`), never edit them in Phase 0.

Practical consequences while Phase 0 is open: no refactors, no lint/format sweeps, no import
reordering, no typing annotations, no dependency bumps in `requirements.txt`, and no tooling writes
to `settings.json` or `.env` (configure DeepSeek through the GUI, per `DEEPSEEK_CONNECTIVITY_TEST.md`).

---

## 6. Frontend stack: what it is now, and what Phase 1 adds alongside it

**Now (legacy, Phase 0 baseline):** the frontend is **Python + PyQt5**, not JavaScript/HTML. 87 of the
113 tracked Python files import `PyQt5`. Outside the Phase 1 `frontend/` app there are zero `.js` /
`.mjs` / `.jsx` / `.ts` / `.tsx` / `.css` files and no bundler. Dialogs and windows are built
imperatively in Python; the only styling layer is `settings/theme_manager.py` (Qt stylesheets) plus
`assets/backgrounds/`.

The three `.html` files in the repo are **output artifacts, not UI source**:

* `test.html` — committed sample of the report produced by `util/statistics.py`;
* `Projects/BaselineTest/*.html`, `Projects/Deepy/*.html` — exported scenes (inside git-ignored
  `Projects/`).

**Phase 1 (additive, never a big-bang rewrite):** a React 18 + TypeScript + Vite application is
introduced in a new `frontend/` directory and runs **alongside** the legacy PyQt GUI, exactly as
`AI_CONTEXT.md:7` states ("migration begins in Phase 1, coexisting with legacy"). Per
`.clinerules` and the Phase 1 TODO list, that stack is: Dexie/IndexedDB for persistence, Zustand for
state, Vitest + Playwright + MSW for tests, and a DeepSeek-only client (`deepseek-flash` default,
`deepseek-v4-pro`) with streaming and `reasoning_content` capture. The Python side is retained for
static serving and an optional key proxy. Tauri/Electron are explicitly out of scope — the target is
browser-first/PWA on macOS Monterey with Chrome 150.

**Phase 1 scaffold, as landed (2026-12-07):** `frontend/` holds React 18.3 + TypeScript 7 + Vite 8,
with Dexie 4, Zod 4, Zustand 5 and TanStack Query 5 as runtime dependencies; tests run on Vitest 5
(jsdom) with Testing Library, MSW and `fake-indexeddb`; the dev server listens on port 5173 and `@`
aliases `frontend/src`. Operational detail lives in `README-dev.md` §4.4.

**AI layer contract (first module, 2026-12-07):** `frontend/src/ai/types.ts` pins the DeepSeek Chat
Completions wire format in one place — `CANONICAL_MODEL_IDS` (`deepseek-flash`, `deepseek-v4-pro`
only, so a retired alias is neither representable in TypeScript nor accepted at runtime), the
`messages` entry with its optional `reasoning_content` passback field, the `thinking` switch, and the
`stream_options.include_usage` mapping. Streaming is validated per `data:` chunk by
`DeepSeekStreamChunkSchema`, deltas are delivered through separate `onReasoningDelta` /
`onContentDelta` callbacks, and a finished stream resolves to `StreamResult { reasoning, content }` —
two strings, never one merged blob. `reasoning_content` is echoed back on the assistant turn because
Phase 11 (multi-turn, continuous reasoning) depends on that passback.

**Non-streaming client (Step 1.7):** `frontend/src/ai/deepseek-client.ts` implements that contract for
requests: `complete()` and `completeJson<T>()` post to `${baseUrl}/chat/completions` (trailing slash
stripped, bearer auth), map camelCase options to the wire names (`streamOptions` → `stream_options`,
`maxTokens` → `max_tokens`, `topP` → `top_p`), bound every call with a 120 000 ms timeout bridged to
the caller's `AbortSignal`, validate each body against `DeepSeekResponseSchema`, and attach a
`CostBreakdown` priced by `frontend/src/ai/cost.ts`. Failures are the typed classes in
`frontend/src/ai/errors.ts` — HTTP 401/403 and a blank key both surface as `DeepSeekAuthError`
before any network call, malformed or shape-invalid bodies as `DeepSeekValidationError`, elapsed
timeouts as `DeepSeekTimeoutError`. `stream: true` throws `DeepSeekConfigError`: streaming is a
separate call path, not a flag.

**Streaming client (Phase 1.4):** `stream()` lives in the same module and reuses the transport, the
typed errors and `StreamCallbacks`. It always sends `stream: true` with
`stream_options: { include_usage: true }` and drains the body through the exported, dependency-free
`consumeSseStream()`: `TextDecoder.decode(…, { stream: true })` (flushed at EOF) reassembles a
multi-byte UTF-8 character split across chunks, partial lines stay buffered until their `\n`, a blank
line closes an event, `data: [DONE]` ends the stream, and `:` comments / `event:` / `id:` / `retry:`
fields are ignored. Every `data:` payload is validated by `DeepSeekStreamChunkSchema` before use;
`delta.reasoning_content` and `delta.content` are appended to two separate accumulators and fanned
out to `onReasoningDelta` / `onContentDelta` (non-empty fragments only), the usage chunk goes to
`onUsage` and onto `result.usage`. The terminal contract is exactly one of `onError` **or** the done
callback: a malformed chunk, a dropped connection or a caller abort resolves with the partial
`StreamResult` instead of throwing (abort is a normal stop, not an error), while setup failures —
blank key, HTTP 401/403, connection refused before the first chunk — still throw. Streaming has no
total timeout, because a long reasoning trace is legitimate; the caller's `AbortSignal` is the
bound.

**Error taxonomy & retry (Step 1.9):** `frontend/src/ai/errors.ts` gives every failure its own class
under `DeepSeekError`, carrying two orthogonal facts: *what happened* (`DeepSeekAuthError` 401/403,
`DeepSeekBalanceError` 402, `DeepSeekBadRequestError` 400/422, `DeepSeekRateLimitError` 429,
`DeepSeekServerError` 500, `DeepSeekOverloadedError` 503, `DeepSeekUnknownError` otherwise, plus
`DeepSeekTimeoutError`, `DeepSeekNetworkError`, `DeepSeekAbortError`, `DeepSeekConfigError`,
`DeepSeekValidationError`) and *what to do about it* (`retryable`, `retryAfterMs`).
`errorFromResponse(status, body, headers)` owns the status→class table and the `Retry-After`
extraction (delta-seconds or HTTP-date, on the 429 bucket only); `normalizeError(err)` classifies
anything thrown by name/code/message as timeout, network or abort and passes typed errors through
untouched. Only the transient buckets are `retryable` (429, 500, 503, timeout, network) — a blank key,
a bad request or a schema mismatch would fail identically forever. `frontend/src/ai/retry.ts` provides
`withRetry<T>(fn, opts)` — 3 attempts, 500 ms base delay doubling to an 8000 ms cap, symmetric jitter,
abort-aware sleep that rejects the moment the signal fires — and `complete()` / `completeJson()`
use it by default (opt out with `retry: false`, override with a `RetryOptions` object). A
server-mandated `Retry-After` is honoured exactly, unjittered and uncapped, because ignoring it would
just earn another 429. `stream()` never retries: once tokens are on the wire, replaying the request
would duplicate them.

**Cost, sessions and limits (Step 1.10):** rates live in exactly one place,
`frontend/src/config/deepseek-pricing.ts` — `DEEPSEEK_PRICING` is keyed by `CanonicalModelId` and each
entry carries `inputCacheHit`, `inputCacheMiss`, `output` (USD per 1M tokens) plus the `asOf` date and
`source` URL it was read from, because a stale table silently mis-reports spend. `cost.ts` does only
arithmetic: `estimateCost(usage, model)` splits `prompt_tokens` into the two priced buckets
(`prompt_cache_miss_tokens` is derived when the API omits it), prices completion tokens at the output
rate, rounds to nano-USD, and returns a `CostBreakdown` that is always fully populated — a response
without `usage` prices as zeros rather than `undefined`, so no caller guards `totalUsd`. The client
attaches that record to `DeepSeekResponse` (and therefore to every `DeepSeekCompletion`) and to a
`StreamResult` as soon as the terminal usage chunk arrives; a stream that aborts before it has no
`cost`, since a zero would claim the call was free. `frontend/src/ai/session-tracker.ts` aggregates a
chat session: `record(model, usage)` / `recordResult(result)` append a turn and `totals` returns token
counts per bucket, `costUsd` and a `byModel` map with both models always present. Context ceilings live
in `frontend/src/ai/prompt/model-limits.ts` (`MODEL_LIMITS`: 1 048 576 context / 393 216 max output for
both tiers) with `clampMaxTokens()` / `fitsInContext()` helpers, so prompt assembly asks the table
instead of hard-coding a number that a future tier would invalidate.

**Routing & provider settings (Step 1.11):** `frontend/src/App.tsx` owns the route table —
`/` (`pages/dashboard/DashboardPage.tsx`, the project library since Phase 2), `/project/:projectId`
(`pages/project/ProjectWorkspace.tsx`, the writing surface since Phase 2 — outline left, open scene
right), `/settings/provider` (`components/provider-settings/ProviderSettingsPage.tsx`),
`/dev/provider-test` (`pages/provider-test/ProviderTestPage.tsx`, a dev-only harness) and a `*`
not-found fallback — while
`main.tsx` mounts `BrowserRouter`. Tests render `<App />` inside a `MemoryRouter`, so a route can be
asserted without touching the history API. `react-router-dom@7.18.7` is the only routing dependency
and only its declarative API is used (no data router, no loaders): the target is a single-page editor,
not a server-rendered site, and a client-side loader would put an `await` between the user and the
editor.

**Project library (Phase 2, first reader of the data layer):** `pages/dashboard/DashboardPage.tsx`
is the first surface that reads the manuscript stores, and it sets the pattern the rest will follow.
The list is one `useLiveQuery(() => listAllProjects())` subscription rather than a fetch-on-mount, so
a project created in the dialog — or written by an importer or a second tab — appears without a
refresh and no "stale list after a write" bug exists to chase. Three states are kept distinct:
`undefined` from `useLiveQuery` is *loading*, `[]` from the repository is *empty* ("No projects yet.
Create your first novel!"), and a **rejection** is *broken* — `useLiveQuery` re-throws query errors
during render, so the querier catches them and returns `{ status: 'error', message }`, because a
writer must never be told they have no books when the truth is a blocked IndexedDB
(`DATA_MODEL.md` §6). Cards are React Router `Link`s, not `useNavigate()` handlers: a real `href`
keeps middle-click / open-in-new-tab / copy-link working and keyboard focus comes for free, with the
card's whole area covered by a stretched `::after` so "click the card" needs no `div` handler and no
hand-rolled ARIA. The click also records `setActiveProject(id)` in `store/useAppStore.ts`, which is
what tells the editor which book to open; nothing about that selection is persisted.
`pages/dashboard/NewProjectModal.tsx` writes only through `createProject()` (the repository stamps
the id and the timestamps), keeps the dialog open with the typed title intact if the write fails, and
gets its "blank form on reopen" behaviour from being unmounted while closed rather than from a
state-clearing effect. "Last updated" is rendered inside `<time dateTime={iso}>`, so the
machine-readable instant is pinned by tests while the visible text stays locale- and
timezone-dependent.

**Project workspace (Phase 2):** `pages/project/ProjectWorkspace.tsx` is where a book is actually
opened, and the URL is what opens it — `/project/:projectId` is read with `useParams()` rather than
handed over by a click handler, so a reload, a pasted link and a middle-clicked card all reach the
same screen. One `useLiveQuery` fetches the project row, `listChaptersByProject()` and
`listScenesByProject()` together, so an outline write from anywhere (this page, another tab, an
importer) redraws one consistent snapshot instead of three racing subscriptions; the flat, already
sorted `Scene[]` is bucketed by `chapterId` in the page with a `Map`, which is exactly the shape that
sort was for, so the outline renders chapters and scenes in stored order without a single `sort()`.
The same three states as the library are kept (`undefined` = loading, empty = "no chapters yet",
rejection = `role="alert"` via a `catch` in the querier) plus a fourth the library cannot have: an id
that matches no project renders "Project not found" with a link home, because a card for a book
deleted in another tab must not look like a blank novel. The layout is a `3fr / 7fr` grid (exactly
30% / 70%, `minmax(0, …)` so a long title wraps instead of widening the page) that collapses to one
column under 48rem; `.app-shell:has(.workspace)` widens the shell for this route only, since a
writing surface cannot live in the library's 40rem reading column.

Selection is written from an effect keyed on the route param: `setActiveProject(key)` on arrival, and
`clearActiveContext()` **first** when a different book was open, because the previous chapter/scene
ids point into another tree and a stale scene id would put the wrong title in the editor (the store's
own comment says exactly this). Clicking a scene records the chapter as well as the scene — the store
models a path, and a scene with no chapter is a state the editor cannot use. "+ Chapter" and
"+ Scene" create through `createChapter()` / `createScene()` behind
`pages/project/PromptDialog.tsx`, a one-field dialog rather than `window.prompt()`: `prompt` is
unimplemented in jsdom, blocked in embedded contexts, and cannot show why a save failed, whereas this
dialog refuses a whitespace-only title, keeps the typed text on a rejected write and closes only when
the promise resolves. The scene a writer just created is selected, so the editor opens on it.

**The writing surface (Phase 3):** `components/scene-editor/SceneProseEditor.tsx` is the prose. The
`scenes` row is the record of truth; the component holds a **local copy** of `content` seeded once
on mount and never re-seeded — a live query fires on every autosave write, and copying the row back
into the `<textarea>` would fight the writer for the caret. `hooks/useAutosave.ts` hands the text to
`updateScene(id, { content, wordCount: countWords(next) })` 800 ms after the last keystroke and
flushes on unmount, so switching scenes cannot lose a half-typed sentence; the body is keyed by
scene id, which makes "another scene was opened" a remount (fresh baseline, fresh flush) instead of
an effect racing to reset state. `wordCount` is passed explicitly *and* derived by the repository, so
one counting rule (`countWords`) owns both the number in the outline and the number under the
textarea. The save indicator is a `role="status"` that is empty while there is nothing to say and
drops back to `idle` on every keystroke, so it never claims "Saved ✓" over text that has changed
since the write. A `forwardRef` handle exposes `insertAtCursor(text)`: the caret is read from the
DOM (never from a captured render), the text is spliced with a functional update, and the caret is
restored in a layout effect because a controlled `<textarea>` otherwise jumps to the end after every
re-render.

**The AI column (Phase 3):** `store/useAiStore.ts` is the single owner of a stream — `status`
(`idle | streaming | error`), the two buffers, `usage`, the raw `error` and the live
`abortController`. Two buffers, never one: `reasoningBuffer` and `contentBuffer` are filled by
separate callbacks, and folding them into one string would destroy the distinction the panes need.
Nothing is persisted (`DATA_MODEL.md` §1): a stream belongs to the request that is running, and a
reload starting from `idle` is correct, not a lost draft. `'idle'` doubles as "finished" — the
answer *is* the result, so there is no `'done'` flag — and a failed run keeps its partial buffers,
because text that already arrived is still the writer's. `components/scene-editor/AiActionBar.tsx`
is the only caller of `client.stream()` in the app: it reads the saved provider config once per
mount, defaults the per-request model to `deepseek-flash`, disables Send while a request is open, on
whitespace, or without a key, and renders Abort only while streaming. **Every callback is guarded by
controller identity** (`useAiStore.getState().abortController === controller`), because
`abortStream()` / `setDone()` / `setError()` / `reset()` all drop the controller: a token from a
cancelled stream can therefore never be appended to a new one's buffers. An abort is a decision, not
a failure — the client resolves the partial result and no error surfaces.

Two details of that abort path are worth naming, because both are easy to regress. `abortStream()`
calls `abortController.abort()` **first** and then performs a *partial* write — `status: 'idle'`,
`error: null`, controller dropped — leaving `model`, both buffers and `usage` untouched: stopping a
request must not unsay what the model already said. And the bar's `catch` treats a thrown
`DeepSeekAbortError` (or an already-aborted signal) as a stop rather than a failure, since an abort
can race the first write before any callback has run; a genuine setup failure still reaches
`setError()` and shows the red line.

**The bar also tells the writer two things instead of doing them quietly.** `ai/types.ts` owns one
capability table (`supportsSamplingParams` / `ignoresSamplingParams`) rather than a
`=== 'deepseek-v4-pro'` check sprinkled through the UI: the reasoning tier spends a thinking budget
before it answers and the API ignores `temperature` / `top_p` for it, so choosing it renders a badge
— "Reasoner ignores temperature/top_p." — wired to the dropdown with `aria-describedby`, because a
knob the model cannot hear is worth a sentence next to the knob. And switching models *mid-stream*
asks first (`components/ui/ConfirmDialog.tsx`): the dropdown is controlled, so the pending choice
lives in local state and the running model stays selected until the writer answers; confirming aborts
the run and then applies the choice, cancelling leaves the stream untouched. `ConfirmDialog` is the
third dialog in the app and the shared shell those copies earned — it reuses the existing `.modal`
markup, mounts only while open, cancels on Escape and on a backdrop click, and focuses **Cancel**,
the safe answer for every caller it exists for (a focus trap on all three dialogs is still on the
backlog).

`components/reasoning-panel/ReasoningPanel.tsx` shows the trace as it arrives and hides itself when
there is nothing honest to show: the rule (`reasoning-visibility.ts`, tested without a DOM) is
"`deepseek-v4-pro` always" — its pane exists before the first token, because an empty pane is the
answer to "is it thinking yet?" — and "`deepseek-flash` only when a trace exists and the run is
streaming or finished", since flash reasons only when thinking is switched on. It is collapsible
(local state, not a store field) and follows the newest token **only while the writer is already at
the bottom**, so scrolling up to re-read a sentence is not undone by the next delta.
`components/scene-editor/AiOutputPane.tsx` sets the answer in the same serif as the prose, in black,
and offers the three things a writer does with it: **Copy**, **Insert at cursor** (through the
editor's handle, so the pane never touches the prose's state and autosave keeps working) and **Save
reasoning**, which appends the trace to the open scene's `reasoningLog` through
`updateScene(sceneId, { reasoningLog: [...] })`. `ProjectWorkspace` arranges the three panes in
`.workspace__stage` — prose taking the room, the assistant in a 16–20rem column that stacks under
the prose below 64rem — and renders the column only once a scene is open, because every action in it
needs an open row to land in.

**Styling: no framework, one stylesheet, tokens at the top.** Tailwind is not a dependency and is not
going to become one for a three-pane writing app (`package.json` has no CSS toolchain, and
`.clinerules` keeps the stack deliberately thin), so the UI is plain CSS in `src/index.css` under BEM
class names — the same convention the Phase 1 and Phase 2 screens already follow, which is why the
new panes did not introduce a second styling system. `:root` now declares the palette and the three
families as custom properties (`--paper`, `--surface`, `--ink`, `--ink-muted`, `--line`, `--accent`,
`--warn-*`) so a future dark theme is one block of overrides instead of an edit in 900 lines.
`color-scheme: light` is forced on purpose: the app *is* a light theme, and leaving it `light dark`
let the UA paint the model dropdown and the prompt box dark against a white page. The type split is
the product decision — `--font-prose` (serif) for the prose, an AI answer and the prompt box;
`--font-ui` (sans) for chrome; `--font-trace` (monospace) for the reasoning log, which is machine
data the writer reads rather than prose they keep. Colour carries meaning and nothing else: amber for
the "the model cannot hear this knob" badge, one accent for focus and for Send, red only for errors.

The settings screen is four layers, so no layer can do another's job. `provider-config.types.ts`
holds `ProviderConfigSchema` (Zod) — `apiKey`, `baseUrl`, `model`, `temperature`, `maxTokens` — with
`model` narrowed to `CanonicalModelId`, which makes a legacy alias unrepresentable *and* rejected at
parse time; `validateProviderConfig()` returns per-field messages for the form plus non-blocking
warnings, and a blank key is a warning, not an error, because "not configured yet" is a real state
(the client is what refuses to send). `provider-config.storage.ts` persists exactly one versioned
`localStorage` record (`dws.provider-config.v1`); it never throws — blocked storage, quota errors, a
hand-edited record and non-JSON all degrade to `DEFAULT_PROVIDER_CONFIG` after `ProviderConfigSchema`
rejects them — and it returns the sanitized value (trimmed, `maxTokens` clamped by `clampMaxTokens()`)
so the UI shows what was really written. `useProviderConfig.ts` keeps the draft, the persisted snapshot
and the last save attempt apart, so `isDirty` is exact, typing clears only that field's error, and
nothing is written until `save()` / `clearApiKey()`. `ProviderSettingsForm.tsx` is controlled and
storage-blind; its model `<select>` is generated from `PROVIDER_MODEL_OPTIONS` (derived from
`CANONICAL_MODEL_IDS`), so there is no literal `deepseek-chat` in the UI to regress to, and the form is
`noValidate` so the app's own `aria-invalid` + `role="alert"` messages appear instead of a native
tooltip.

Two secrets rules hold everywhere. The key is masked behind `type="password"` until the user reveals
it, and it must never be logged: `redactApiKey()` / `describeProviderConfig()` in
`provider-config.types.ts` are the only sanctioned shapes for a key in debug output (`••••1a2b`),
with `maskApiKey()` (`sk-…1a2b`) as the display form the dev harness uses, and a
test spies on the whole `console` to prove the settings screen writes nothing. `TestConnectionButton`
is the one real request the UI makes before Phase 2: `complete()` with a
`Respond with exactly: OK` prompt, `maxTokens: 4`, `temperature: 0` and `retry: false` — a probe
measures one attempt, and the retry layer would turn a dead endpoint into "connected after 7 s" — then
reports latency, the answering model and `cost.totalUsd` (so the estimate in `cost.ts` can be checked
against a real bill). Failures render the typed error's `name` + `message`, which never contain the key.

**Persistence & the data model (Step 1.12):** `frontend/src/data/db.ts` declares the one IndexedDB
database — `dws`, `DATABASE_VERSION = 2` (`projectAiSettings` from v1 plus the four Phase 2 manuscript
stores, see `DATA_MODEL.md` §3) — through a
`createDwsDatabase(name)` factory: production imports the single `db` instance, every data test builds
its own isolated one, which is why the table is a typed `Dexie & { … }` alias rather than a
subclass. `frontend/src/data/project-ai-settings.ts` owns the record contract and its accessors.
`ProjectAiSettingsSchema` (Zod) narrows `model` to `CanonicalModelId`, `temperature` to 0–2,
`maxTokens` to an integer ≥ 1 and `updatedAt` to epoch milliseconds;
`getProjectAiSettings()` resolves to `null` for an unknown **and** for an invalid row, so the UI falls
back to the global config instead of throwing; `saveProjectAiSettings()` upserts on `projectId`
(`put()` on a non-auto primary key — re-saving a project updates one row rather than appending a
second), clamps `maxTokens` through `clampMaxTokens()` and stamps `updatedAt` itself, so callers
cannot fake a timestamp; `clearProjectAiSettings()` and `listProjectAiSettings()` complete the
surface. Only three fields are project-scoped — `pickProjectAiOverrides()` copies exactly `model`,
`temperature` and `maxTokens` — because the API key and the base URL stay global: a credential
belongs to the browser profile, not to a story, and one endpoint per install means a proxy cannot be
swapped per project. Precedence is **project row → global config → defaults**, and a missing row
means "inherit". `ProviderSettingsForm` takes an optional `projectId` and, when it is present, writes
the project row only **after** the global config has saved (a project may never reference settings
that were rejected) and reports that second write on its own status line, so a failed project write
cannot be mistaken for a failed config save. `DATA_MODEL.md` is the human-readable mirror of this
schema — code and document change together.

**The dev harness (Step 1.13):** `/dev/provider-test` (`pages/provider-test/ProviderTestPage.tsx`
plus `harness.ts`) is the raw lab: config check with the key masked to `sk-…last4`
(`maskApiKey()`), a non-streaming `complete()` showing `content` / `reasoning_content` / `usage` /
cost, a streaming run whose two panes update live as the deltas arrive (reasoning in grey monospace,
the answer in serif), an Abort control that reports `aborted` with the partial text intact, three
error simulations (401, 429, abort), the `SessionUsageTracker.summary()` line and a page-local
`deepseek-flash` ⇄ `deepseek-v4-pro` switch. Two rules keep it honest. **It is dev-only by
construction:** the exported component redirects to `/` when `import.meta.env.DEV` is false, and
that guard is hook-free so no harness state is ever created in a production bundle. **Simulations
swap the transport, not the client:** `createSimulatedFetch()` answers with a DeepSeek-shaped error
body (plus `Retry-After` for 429) and the *real* client maps it, so the class, `retryable` and
`retryAfterMs` a tester sees are the production ones — `harness.test.ts` asserts exactly that
through `createHarnessClient()`. Simulated calls are never recorded in the tracker (they spent
nothing), and the page writes nothing: no settings change, no IndexedDB row. `PHASE_1_MANUAL_QA.md`
holds the seven-row acceptance checklist for a real-key run.

Implication for this map: nothing in `settings/`, `project_window/`, `workshop/`, `muse/`,
`compendium/`, `exporter/` or `util/` gets deleted in Phase 1. Anything the React app needs must be
ported (§7) while the PyQt app keeps working from the same JSON stores.

---

## 7. Reusable logic vs. UI-only code

Classified by whether the module imports `PyQt5` (verified by grep across all 113 tracked `.py`
files) and, for the Qt-importing ones, by whether Qt is incidental or structural.

### 7.1 Bucket A — framework-agnostic logic (no `PyQt5` import): port to TypeScript almost 1:1

| File | Reusable content |
| --- | --- |
| `settings/settings_manager.py` | Settings load/save/migrate, `llm_configs` CRUD, defaults, export/import. |
| `settings/llm_api_aggregator.py` | Provider registry, endpoint/key/model resolution, retry/timeout, streaming loop. |
| `settings/autosave_manager.py` | Scene identifier/path building, latest-autosave discovery, cleanup policy. |
| `muse/prompt_handler.py` | Prompt assembly (template + user input + scene + context) and dispatch. |
| `muse/prompt_utils.py` | Prompt store load/save + backup rotation, default prompts. |
| `compendium/compendium_manager.py` | Compendium records + event bus (the story-bible data model). |
| `project_window/project_settings_manager.py` | Per-project settings read/write. |
| `exporter/heading_formatter.py` | Heading tree, numbering utilities, format definitions. |
| `exporter/export_settings_manager.py` | Export style persistence. |
| `workshop/workshop_model.py` | Chat/workshop domain model. |
| `workshop/chat_session.py` | `BaseChatSession`, `WritingCoachSession`, `RolePlaySession` rules. |
| `workshop/conversation_manager.py` | Conversation storage/CRUD. |
| `workshop/conversation_history_manager.py` | Token estimation, summarisation, pruning policy. |
| `workshop/embedding_manager.py` | Embedding + FAISS index build/query. |
| `workshop/project_context_provider.py` | Turns project content into prompt context. |
| `util/base_text_analysis.py`, `util/text_analysis.py` | Text-analysis core (English). |
| `util/analyzers/text_analysis.py` | Shared multi-language analyzer base. |
| `util/tts_manager.py` | TTS abstraction (no Qt) — the only `util/` module that is fully portable. |

### 7.2 Bucket B — logic worth reusing, but Qt is woven in (extract, don't import)

| File | Mixed content | Porting note |
| --- | --- | --- |
| `project_window/project_model.py` | Project hierarchy + change signals. | The data shape and signal semantics are the contract; the `QObject` plumbing is not. |
| `project_window/project_structure_manager.py` | Act/chapter/scene mutations. | Pure dict/JSON edits wrapped around a `window` object — lift the mutation logic out. |
| `workshop/workshop_controller.py` | Domain orchestration + Qt signals. | Signal names map cleanly to React events/store actions. |
| `workshop/rag_utils.py`, `rag_pdf.py`, `rag_smart_qa.py`, `rag_manual_processing.py` | Retrieval algorithms + progress dialogs. | Algorithms are reusable; the progress UI is not. |
| `util/statistics.py` | Statistics computation + HTML report rendering + window. | The HTML template is the reusable part. |
| `settings/backup_manager.py` | Backup logic + `BackupDialog`. | Backup/versioning logic is reusable. |
| `settings/selection_manager.py`, `settings/translation_manager.py` | App-wide services backed by Qt types. | Behaviour is portable; implementations are Qt-specific. |
| `util/color_manager.py` | Theme colour helpers over `QColor`. | Trivial to re-express in CSS variables. |
| `util/analyzers/text_analysis_*.py` (22 files) | Per-language analysis data/logic with a stray `PyQt5` import. | Essentially data tables — safe to port. |
| `util/text_analysis_{de,es,fr,pl}.py`, `util/text_analysis_gui.py` | Language wrappers + one window. | Only the wrappers are logic. |
| `project_window/summary_model.py`, `summary_controller.py`, `summary_service.py` | Chapter/act summary orchestration, tiktoken budgeting, `SummaryMode` + dataclasses, `QObject` signal layer. | The orchestration and token budgeting port directly; `pyqtSignal`/`QMessageBox` do not. |
| `project_window/tree_manager.py` | Structure load/save, uuid generation, tree-item helpers. | File/JSON logic is reusable; `QTreeWidgetItem` handling is not. |
| `workshop/audio_utils.py` | Media helpers + Qt playback. | Media helpers port to Web Audio. |

### 7.3 Bucket C — UI-only (re-implement in React; do not port literally)

`workbench.py` · `project_window/project_window.py`, `activity_bar.py`, `bottom_stack.py`,
`embedded_prompts_panel.py`, `focus_mode.py`, `global_toolbar.py`, `progress_dialog.py`,
`project_tree_widget.py`, `rewrite_feature.py`, `scene_editor.py`, `search_replace_panel.py`,
`token_limit_dialog.py` · `compendium/compendium_panel.py`, `context_panel.py`,
`enhanced_compendium.py`, `ai_compendium_dialog.py`, `pov_combobox.py` · `muse/prompt_panel.py`,
`prompt_preview_dialog.py` · `workshop/workshop_view.py`, `new_chat_dialog.py`,
`rag_visual_explorer.py` · `exporter/export_dialog.py`, `export_pdf.py`, `heading_style_editor.py` ·
`settings/settings_dialog.py`, `provider_dialog.py`, `provider_info_dialog.py`,
`llm_settings_dialog.py`, `llm_worker.py`, `theme_manager.py` · `util/find_dialog.py`,
`wikidata_dialog.py`, `web_llm.py`, `whisper_app.py`, `ia_*.py`.

**Net across the 113 tracked modules:** 19 are Qt-free logic (port almost verbatim) · 44 mix real
logic with Qt types (lift the logic out) · 43 are UI-only (rebuild in React) · 7 are package
`__init__.py` files.

---

## Appendix A — how every claim here was verified

```bash
# 1. tree (respecting the exclusions)
find . -maxdepth 3 \( -name node_modules -o -name venv -o -name __pycache__ -o -name .git \) -prune -o -type d -print | sort

# 2. "no JS/TS/CSS frontend, only generated HTML"
find . -maxdepth 4 \( -name venv -o -name __pycache__ -o -name .git \) -prune -o -type f \
  \( -name '*.js' -o -name '*.mjs' -o -name '*.jsx' -o -name '*.ts' -o -name '*.tsx' -o -name '*.css' -o -name '*.html' \) -print
#   → 3 .html files only (test.html, Projects/BaselineTest/*.html, Projects/Deepy/*.html)

# 3. "no IndexedDB, no server"
grep -rn 'indexedDB\|IndexedDB\|idb\|flask\|FastAPI\|http.server\|uvicorn\|websocket' --include='*.py' --include='*.html' .
#   → matches only in AI_CONTEXT.md (the charter), none in code

# 4. UI vs logic split
git ls-files '*.py' | wc -l                                    # 113
grep -rl 'PyQt5' --include='*.py' . | grep -v '/venv/' | wc -l  # 87
for f in $(git ls-files '*.py'); do grep -q PyQt5 $f || echo $f; done   # the 19 + 7 __init__
```

Everything else (line numbers, class/function names, `DEFAULT_SETTINGS`, provider classes, the
`test.html` origin) was read directly from the files cited in each row.

## Appendix B — maintenance notes

* Update §1 whenever a top-level directory or a root script is added; `frontend/` arrived in Phase 1
  and a server entry point is still pending — extend §0's table rather than rewriting it.
* Update §7 only when a module's Qt dependency changes; the bucket of a file is decided by
  `grep -l PyQt5 <file>`, so re-running step 4 above is enough to re-derive it.
* Line numbers in §3 and §4 were correct at `2026-12-07`; treat them as hints, not contracts — class
  and function names are the stable anchors.





