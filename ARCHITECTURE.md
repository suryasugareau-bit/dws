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
`node_modules/`, `build/`, `dist/`.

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
| — | **None exist.** Zero matches for `indexedDB`, `idb`, or any browser-storage API in the repository. Phase 1 creates `frontend/src/db/` (Dexie schema, version migrations, typed repositories) as the source of truth. |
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
   Phase 1 owns `frontend/src/db/`. Equally off-limits is any change to the **on-disk JSON shapes**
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

**Now (legacy, Phase 0):** the frontend is **Python + PyQt5**, not JavaScript/HTML. 87 of the 113
tracked Python files import `PyQt5`; there are zero `.js` / `.mjs` / `.jsx` / `.ts` / `.tsx` / `.css`
files, no bundler, no `package.json`, and no `frontend/` directory. Dialogs and windows are built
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

* Update §1 whenever a top-level directory or a root script is added; Phase 1 will add `frontend/`
  and a server entry point — extend §0's table rather than rewriting it.
* Update §7 only when a module's Qt dependency changes; the bucket of a file is decided by
  `grep -l PyQt5 <file>`, so re-running step 4 above is enough to re-derive it.
* Line numbers in §3 and §4 were correct at `2026-12-07`; treat them as hints, not contracts — class
  and function names are the stable anchors.





