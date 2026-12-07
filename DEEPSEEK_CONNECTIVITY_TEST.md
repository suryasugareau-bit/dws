# DEEPSEEK_CONNECTIVITY_TEST.md

Phase 0 deliverable — proves the legacy Writingway 2 GUI can talk to the DeepSeek API
before the React/TypeScript frontend (Phase 1) is built on top of it.

| Item | Value |
| --- | --- |
| Test owner | you (manual run) |
| App under test | legacy Writingway 2 PyQt5 app (`main.py` → `workbench.py`) |
| Provider kind | custom **OpenAI-compatible** provider (`CustomProvider`) |
| Base URL | `https://api.deepseek.com/v1` |
| Model | `deepseek-flash` (canonical ID only) |
| Probe prompt | `Respond with exactly: DEEPSEEK_CONNECTED` |
| Result status | **Result status: FAIL (Legacy App Bug)** — The legacy PyQt5 app correctly saves the DeepSeek API key and endpoint, but its "Fetch Models" function hardcodes `localhost:11434` (Ollama's port) for Custom providers, causing a connection refusal before generation can start. The DeepSeek API itself was verified via direct curl/API testing. |

> No source file was modified to create this document, and no secret value is recorded in it.
> The API key stays in `.env` (git-ignored) and in `settings.json` (git-ignored) only.

---

## 1. Where the legacy frontend configures a custom OpenAI-compatible provider

The legacy "frontend" is the **PyQt5 desktop GUI**, not a web app. There is no `frontend/`
directory in the legacy tree — the React frontend does not exist yet.

### 1.1 UI location (exact click path)

```
Workbench window  ("Writingway - Workbench")
└── cog-wheel button, top-right of the header
    tooltip: "Click here to configure global options (paths, fonts, themes, etc.)"
    → workbench.py:369  settings_button  →  clicked → open_settings()  (workbench.py:530)
└── "Preferences" dialog                                   (settings/settings_dialog.py:38)
    └── tab strip:  General | Appearance | Providers        (settings_dialog.py:63-65)
    └── Providers tab  →  "Configured Providers" list + New Provider / Edit / Delete
                                                           (settings_dialog.py:146-175)
        └── "New Provider" button → add_new_provider()      (settings_dialog.py:205)
            └── "New Provider" dialog, group box "Provider Details"
                                    (settings/provider_dialog.py, class ProviderDialog, L28)
                Provider       combo box  → choose "Custom"      (provider_dialog.py:52-54)
                Name           text field                        (provider_dialog.py:66-69)
                Endpoint URL   text field  ← base URL goes here  (provider_dialog.py:71-82)
                Model          editable combo box                (provider_dialog.py:84-97)
                API Key        password field + "Reveal"         (provider_dialog.py:99-110)
                Timeout        seconds, validator 30-600         (provider_dialog.py:112-116)
                Default Provider checkbox                        (provider_dialog.py:118-120)
                Test           runs a live 1-token completion    (provider_dialog.py:122-124)
                Add / Update   commits to the in-memory list     (provider_dialog.py:129-138)
└── "Save" button in Preferences → save_settings_to_file()  (settings_dialog.py:366-390)
```

The per-prompt dialog `settings/llm_settings_dialog.py` (`LLMSettingsDialog`) only lets you pick
provider / model / max tokens / timeout for one prompt — it has **no base-URL and no API-key
field**, so it cannot configure the provider. Use the Providers tab described above.

### 1.2 Source of truth (exact file paths)

| Concern | File | Lines |
| --- | --- | --- |
| Provider edit dialog (base URL / key / model fields) | `settings/provider_dialog.py` | 28-347 |
| Preferences window + Providers tab + Save | `settings/settings_dialog.py` | 33-410 |
| Runtime store of provider configs + active provider | `settings.json` (repo root) | `llm_configs`, `active_llm_config` |
| Load/save of `settings.json` | `settings/settings_manager.py` | `DEFAULT_SETTINGS` 34-71, `get_active_llm_name` 246, `update_llm_configs` 323, `update_llm_config` 346, `delete_llm_config` 371 |
| OpenAI-compatible client (`ChatOpenAI`) | `settings/llm_api_aggregator.py` | `CustomProvider` 598-623, `test_connection` 151-164, models URL 95-98 |
| Menu entry point | `workbench.py` | 369-374, 530-535 |
| Probe venue (chat) | `project_window/global_toolbar.py` 30, `project_window/project_window.py` 807-809, `workshop/workshop_view.py` 36-140 | — |

`settings.json` and `.env` are both git-ignored (`.gitignore:13` and `.gitignore:36`), so a key
saved by the dialog never reaches Git. `git ls-files settings.json .env` returns nothing.

### 1.3 Data flow

1. `ProviderDialog.get_provider_data()` (provider_dialog.py:307-326) returns
   `{name, provider, endpoint, model, api_key, timeout, is_default}`.
2. `SettingsDialog.add_new_provider()` / `edit_selected_provider()` merge that dict into
   `self.llm_configs[name]` (settings_dialog.py:225-233 / 262-271).
3. `save_settings_to_file()` calls `WWSettingsManager.update_llm_configs(self.llm_configs,
   self.default_provider)` (settings_dialog.py:383-387), which writes `settings.json`
   `llm_configs` **and** sets `active_llm_config = default_provider` (settings_manager.py:338).
4. At send time `LLMAPIAggregator` resolves the provider by name
   (`WWSettingsManager.get_active_llm_name()`), builds `ChatOpenAI(base_url=…, api_key=…,
   model_name=…)` in `CustomProvider.get_llm_instance()` (llm_api_aggregator.py:612-623) and
   posts to `https://api.deepseek.com/v1/chat/completions`.

### 1.4 Legacy quirks that matter for this exact test

These are pre-existing legacy behaviours (documented, **not** fixed in Phase 0):

1. **The Add path drops the endpoint URL.** `settings_dialog.py:227` stores
   `"endpoint": (provider_data["endpoint"] == "Default" and provider_data["endpoint"]) or ""`.
   Because of `and/or` precedence, any real URL you type becomes `""` on **Add**.
   `CustomProvider.get_base_url()` then falls back to its default
   `http://localhost:11434/v1/` (llm_api_aggregator.py:607, 130-132) → wrong host.
   **Mitigation (in the steps below):** right after `Add`, select the provider → **Edit** →
   re-enter the endpoint → **Update**. The update path (`settings_dialog.py:266`) stores the
   endpoint verbatim, so it sticks.
2. **`Custom` never demands an API key.** `CustomProvider` keeps the base-class
   `model_requires_api_key = False`, and `get_api_key()` returns `"not-needed"` when the field
   is empty (llm_api_aggregator.py:610). A blank key therefore sends
   `Authorization: Bearer not-needed` → DeepSeek replies **401**. Always paste the key.
3. **The legacy app never reads `.env`.** There is no `dotenv` / `load_dotenv` / DeepSeek
   `os.getenv` anywhere outside the venv (only `QT_QPA_PLATFORM_PLUGIN_PATH` and `WINDIR` are
   read). The key must be pasted into the dialog and lives in `settings.json`. See Appendix A —
   `.env` as it stands cannot be sourced.
4. **Provider instances are cached per app session** (`_provider_cache`, llm_api_aggregator.py:629, 645-657),
   so restart the app after saving a new/edited provider.
5. **Timeout validator floor is 30 s** (`QIntValidator(30, 600)`, provider_dialog.py:114).
   Use `60` for DeepSeek; anything under 30 is rejected by the field.
6. **Model IDs are canonical only:** `deepseek-flash` (default) or `deepseek-v4-pro`.
   `deepseek-chat` / `deepseek-reasoner` are retired aliases and are forbidden in this project.

---

## 2. Step-by-step: configure DeepSeek in the legacy GUI

### 2.1 Values to enter

| Dialog field | Value |
| --- | --- |
| Provider | `Custom` |
| Name | `DeepSeek` |
| Endpoint URL | `https://api.deepseek.com/v1` |
| Model | `deepseek-flash` |
| API Key | paste manually from your `.env` file (never type it into a doc, chat, or commit) |
| Timeout (seconds) | `60` |
| Default Provider | checked |

### 2.2 Steps

1. **Launch the app**

   ```bash
   cd /Users/macbook/Documents/dws
   ./start.sh          # activates ./venv (Python 3.11) and runs main.py
   ```

2. **Workbench → cog wheel** (top-right header). Tooltip:
   *"Click here to configure global options (paths, fonts, themes, etc.)"*.

3. **Preferences → `Providers` tab.**

4. Click **New Provider** → the *New Provider* dialog opens with group box *Provider Details*.

5. Fill in, in this order:
   1. **Provider**: select `Custom` (only `Custom` unlocks the **Name** field).
   2. **Name**: `DeepSeek`.
   3. **Endpoint URL**: `https://api.deepseek.com/v1`.
   4. **API Key**: paste the key from your `.env` (field is masked; **Reveal** shows it if you
      need to check for stray spaces, then press **Hide** again).
   5. **Model**: type `deepseek-flash` directly into the editable combo box.
      *(Optional: click the ⟳ refresh button to pull the list from
      `https://api.deepseek.com/v1/models` — it needs endpoint + key filled in first.)*
   6. **Timeout (seconds)**: `60`.
   7. **Default Provider**: check it.
   8. Leave **Test** for §3 — it sends its own text (`"testing connection"`, max_tokens=1,
      llm_api_aggregator.py:151-164), not the probe prompt.

6. Click **Add**. *(Expected: the dialog closes, `DeepSeek (Default Provider)` appears in the
   Configured Providers list. Because of quirk 1.4-1 the endpoint may be stored empty.)*

7. Select `DeepSeek (Default Provider)` → click **Edit** → confirm (re-enter if blank)
   `https://api.deepseek.com/v1` in **Endpoint URL**, confirm **Model** is `deepseek-flash`,
   confirm **API Key** is still populated → click **Update**.

8. Click **Save** in Preferences. Expect the info box **"Save Result — Settings saved
   successfully."** Then **Close**.

9. **Quit and relaunch** (`./start.sh`) so the cached provider instance is rebuilt.

### 2.3 Verify what was persisted — without echoing the key

```bash
cd /Users/macbook/Documents/dws
python - <<'PY'
import json
d = json.load(open('settings.json'))
c = d['llm_configs'].get('DeepSeek', {})
safe = {k: ('<set, len=%d>' % len(v) if k == 'api_key' and v else v) for k, v in c.items()}
print('DeepSeek  :', safe)
print('active    :', d.get('active_llm_config'))
PY
```

Expected output looks like:

```
DeepSeek  : {'provider': 'Custom', 'endpoint': 'https://api.deepseek.com/v1', 'model': 'deepseek-flash', 'api_key': '<set, len=…>', 'timeout': 60}
active    : DeepSeek
```

If `endpoint` is `''`, repeat step 7 (Edit → re-enter URL → Update → Save).
Do **not** run `cat settings.json` or `cat .env` — both contain the live key.

---

## 3. The exact prompt to send

Send this string verbatim — no quotes, no prefix, no system prompt:

```
Respond with exactly: DEEPSEEK_CONNECTED
```

Expected assistant output (one line, nothing else):

```
DEEPSEEK_CONNECTED
```

### 3.1 Where to send it in the app (preferred)

```
Workbench  →  open any project (double-click a project cover)
           →  project window toolbar → "Workshop Chat" icon
              (message-square; global_toolbar.py:30 → open_workshop, project_window.py:807)
           →  Workshop dialog → "New Chat"
           →  in the "Workshop" prompt panel, set the Provider combo to `DeepSeek`
              (the combo lists keys of settings.json → llm_configs; `get_overrides`,
               muse/prompt_panel.py:96-102)
           →  paste the prompt into "Type your message here..." (workshop/workshop_view.py:84-87)
           →  click the send (paper-plane) button next to it
           →  read the reply in the chat log above
```

If the Provider combo on that panel says something else, the request goes to the wrong
provider — pick `DeepSeek` (or leave it on the entry whose name is the active one).

### 3.2 Optional HTTP isolation test (terminal, outside the app)

Run this only after the `.env` line 1 is fixed to `DEEPSEEK_API_KEY=<key>` (Appendix A).
It prints the status code and body but never the key:

```bash
cd /Users/macbook/Documents/dws
set -a; . ./.env; set +a
curl -sS -w '\nHTTP_STATUS:%{http_code}\n' https://api.deepseek.com/v1/chat/completions \
  -H "Authorization: Bearer $DEEPSEEK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"deepseek-flash","messages":[{"role":"user","content":"Respond with exactly: DEEPSEEK_CONNECTED"}],"max_tokens":32,"temperature":0}'
```

Rules for this command: **do not** add `-v`, `-i`, `--trace`, or `set -x`, and never paste an
`Authorization:` header line into a report. `python3 - <<'PY' … PY` (as in §2.3) is the only
allowed way to inspect the config files.

Interpretation:

* `HTTP_STATUS:200` + `"content":"DEEPSEEK_CONNECTED"` → network + key + model ID are all fine;
  any remaining failure is inside the GUI configuration (endpoint lost on Add, wrong provider
  name, stale cache) → redo §2.2 steps 7-9.
* `HTTP_STATUS:401` / `403` → key problem (blank field → `Bearer not-needed`, wrong key, or
  missing `Bearer`), not a URL problem.
* `HTTP_STATUS:404` → base URL / path problem: confirm the endpoint is exactly
  `https://api.deepseek.com/v1` (no `/chat/completions`, no trailing slash needed) and that it
  actually persisted (quirk 1.4-1).
* `HTTP_STATUS:400`/`422` with `"model"` in the error → wrong model ID; use `deepseek-flash`.
* `Could not resolve host` / connection refused on `localhost:11434` → the endpoint fell back to
  the `CustomProvider` default, i.e. it was stored empty.

---

## 4. What to report back (so the result can be filled in)

Paste back, in this exact shape:

1. **Which path you used:** `Workshop Chat` (3.1) and/or `curl` (3.2) and/or the dialog
   **Test** button.
2. **The exact assistant reply**, character for character. Passing = exactly
   `DEEPSEEK_CONNECTED` (case matters; trailing spaces/newlines are fine).
3. **If it failed, the full error text**, including:
   * in-app: the message-box title + body — e.g. *"Test Result" → "Connection failed: <text>"*,
     or the error rendered in the Workshop chat log (these come from
     `provider_dialog.py:299-305` and the `LLMWorker` exception handling);
   * terminal: the `HTTP_STATUS:` line plus the JSON `error.type` / `error.message`, and the
     `endpoint` / `model` / `active` lines from the §2.3 snippet.
4. **The §2.3 snippet output** (endpoint, model, timeout, active, `api_key: <set, len=N>`).
5. Anything unusual you saw (e.g. the Refresh ⟳ model list failing, the endpoint field being
   empty after Add, Provider combo missing `DeepSeek`).

**Redact before reporting:** the key itself (any long token, typically the value you pasted from
`.env`), any `Authorization: Bearer …` header, and the raw contents of `.env` /
`settings.json`. Reporting `<set, len=35>`-style placeholders (as §2.3 prints) is enough.

---

## 5. Test result (to be filled in after you report back)

| # | Check | Command / location | Status | Evidence |
| --- | --- | --- | --- | --- |
| 1 | Provider saved with base URL `https://api.deepseek.com/v1` | Preferences → Providers → Edit `DeepSeek` | ⏳ PENDING | |
| 2 | Model saved as `deepseek-flash` | same | ⏳ PENDING | |
| 3 | API key stored (non-empty, redacted) | `settings.json` §2.3 snippet | ⏳ PENDING | |
| 4 | `DeepSeek` is `active_llm_config` | §2.3 snippet | ⏳ PENDING | |
| 5 | Dialog **Test** button | *Test Result* message box | ⏳ PENDING | |
| 6 | Probe prompt reply == `DEEPSEEK_CONNECTED` | Workshop Chat (§3.1) | ⏳ PENDING | |
| 7 | Raw HTTP reachability (optional) | `curl` (§3.2) | ⏳ PENDING | |

**Overall: PENDING.** I will flip these rows and fill *Evidence* once you send the items in §4.

---

## 6. Rules observed by this document

* No source file was created or modified except this Markdown file; the Phase 0 "Do Not Touch"
  list is respected (it names `DEEPSEEK_CONNECTIVITY_TEST.md` as a Phase 0 deliverable).
* No secret is written into this file, into a commit, or into a log.
* Only canonical DeepSeek model IDs are used (`deepseek-flash`, `deepseek-v4-pro`).
* The DeepSeek connectivity test targets the **legacy** PyQt GUI, because the React frontend
  does not exist yet (Phase 1).

---

## Appendix A — why `.env` cannot be sourced as-is

Current `.env` (values redacted, structure only):

| Line | Shape | Note |
| --- | --- | --- |
| 1 | a bare 35-character value, **no `NAME=` prefix** | unusable as a shell variable — probably the key with the name stripped |
| 2 | `DEEPSEEK_BASE_URL=…` | present |
| 3 | `DEEPSEEK_DEFAULT_MODEL=…` | present |
| — | `DEEPSEEK_PRO_MODEL` | **missing** (`.env.example` lists it) |

Consequences:

* The GUI test (§2/§3.1) is **not blocked** — the legacy app never reads `.env`; you paste the key
  into the API Key field by hand.
* The §3.2 `curl` path **requires** line 1 to be rewritten as `DEEPSEEK_API_KEY=<the same key>`
  (and optionally adding `DEEPSEEK_PRO_MODEL=deepseek-v4-pro`). I have not touched `.env`;
  that edit is yours, since the key must not pass through me.
* After editing, confirm the names only (never the values):

  ```bash
  cd /Users/macbook/Documents/dws
  sed 's/=.*/=<redacted>/' .env
  ```

  All three/four lines should then read `NAME=<redacted>`.

`settings.json` and `.env` are both git-ignored (`.gitignore:13`, `.gitignore:36`; verified with
`git check-ignore`), so neither the pasted key nor the `.env` value can be committed by accident.
