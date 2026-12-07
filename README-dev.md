# README-dev.md — DeepSeek Writing Studio (DWS)

Developer environment guide for DWS, a fork of **Writingway 2** (`a-omukai/Writingway`).
This documents **(a)** the toolchain every contributor needs and **(b)** how to launch the
legacy Writingway 2 application in its original, unmodified form.

> Scope: Phase 0 — Foundation & Environment Setup.
> No source files are modified by this document. The legacy Python/PyQt5 app and the
> `start.sh` / `main.py` launcher are treated as a frozen baseline and are **not** edited here.

---

## 1. Minimum versions

| Tool | Minimum | Verified on this machine (2026-12-07) | Notes |
| --- | --- | --- | --- |
| **Node.js** | 20+ | `v24.23.0` ✅ | Required for the DWS React/TS frontend (Phase 1+). |
| **npm** | 10+ | `11.21.3` ✅ | Ships with Node; no separate install needed. |
| **Python** | 3.10+ | `3.12.7` ✅ (`3.11.15` also installed) | See the 3.11 caveat below — the legacy app needs **3.11.x**. |
| **Git** | 2.40+ | `2.37.1` (Apple Git-137.1) ⚠️ | Below minimum on this machine → `brew install git` (see §3.5). |
| **Google Chrome** | 120+ | `150.0.7871.125` ✅ | Needed for the DWS browser-first frontend, **not** for the legacy PyQt desktop app. |

### ⚠️ Python version caveat (important)

The legacy Writingway 2 code is pinned to **Python 3.11.x**, not merely "3.10+":

- `.python-version` → `3.11.x`
- `pyproject.toml` → `requires-python = ">=3.11,<3.12"`
- `setup_writingway.bat` → hard-fails on any venv that is not `3.11.*`
- `requirements.txt` pins `numpy==1.24.0` and `spacy==3.7.5`, which have **no CPython 3.12 wheels**
  (numpy 1.24 predates 3.12 support and will fail to build from source).

**Conclusion:** `3.10+`/`3.12` is fine for DWS frontend tooling, but to run the legacy desktop
app you must create the venv with **Python 3.11**. Use `python3.11 -m venv venv` (§4.1) instead of
`python3 -m venv venv`.

---

## 2. Repository layout (relevant to launching)

```
dws/
├── main.py                  # Legacy entry point (PyQt5 QApplication → WorkbenchWindow)
├── start.sh                 # macOS/Linux launcher  ← this is what we run on macOS
├── start.bat                # Windows launcher
├── setup_writingway.sh      # macOS/Linux dependency bootstrap (creates/uses ./venv)
├── setup_writingway.bat     # Windows dependency bootstrap (forces Python 3.11)
├── requirements.txt         # Legacy Python dependencies
├── pyproject.toml           # Python 3.11 pin + ruff/mypy/pyright config (dev tools only)
├── scripts/verify-env.sh    # Node 20+ / npm 10+ / Git 2+ / Python 3.10+ preflight check
└── .env                     # DeepSeek credentials — never committed (see .env.example)
```

---

## 3. macOS installation notes

Three installation routes are supported. Any mix is fine — pick the one you are comfortable with,
but keep **one** owner per tool (don't mix a Homebrew Node with a stale system Node on `PATH`).

### 3.1 Homebrew (recommended)

```bash
# Install Homebrew if missing (Intel/Rosetta prefix: /usr/local — Apple Silicon: /opt/homebrew)
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"

# Then, for the DWS frontend toolchain
brew install node git
brew install --cask google-chrome

# Native library needed by the legacy app's pyaudio dependency
brew install portaudio
```

This machine: Homebrew `7.0.19` at `/usr/local/bin/brew`.

### 3.2 Node via fnm (version manager — zero impact on legacy Python app)

```bash
brew install fnm
# add to ~/.zshrc
eval "$(fnm env --use-on-cd)"

# then, in a new shell
fnm install 20        # minimum supported line
fnm install 24        # version verified for this project
fnm use 24
node --version
```

`nvm` / `volta` work equally well; only requirement is an **active Node >= 20** when running
DWS frontend commands.

### 3.3 Python via python.org installer

Download the **macOS 64-bit universal2 installer for Python 3.11.x** from
<https://www.python.org/downloads/macos/> and run it. It installs
`/Library/Frameworks/Python.framework/Versions/3.11/bin/python3.11`, which is what the launcher
in §4 should use for the legacy venv.

If you only need Python for DWS frontend tooling, the already-installed `3.12.7` is sufficient.

> Do **not** use `sudo pip …` and do **not** install legacy requirements into the system/global
> Python. Always use the project's own `venv` (§4.1).

### 3.4 Verify the toolchain

```bash
cd /path/to/dws
./scripts/verify-env.sh          # checks Node 20+, npm 10+, Git 2+, Python 3.10+
```

Exit code `0` = all good; `FAIL:` lines name the offending tool.

### 3.5 Git on this machine is below the minimum

This machine currently reports `git version 2.37.1 (Apple Git-137.1)` from Xcode Command Line
Tools, which is older than the required **2.40+**. Upgrade with Homebrew and confirm the Homebrew
copy wins on `PATH`:

```bash
brew install git
which -a git            # Homebrew path (/usr/local/bin/git or /opt/homebrew/bin/git) must come first
git --version           # expect 2.40+ (2.5x)
```

---

## 4. Starting Writingway 2 (original form)

Writingway 2 is a **PyQt5 desktop application** — `main.py` builds a `QApplication` and shows
`WorkbenchWindow`. There is **no web server, no port, and no browser involved** in the legacy
launcher: `start.sh` activates `venv`, exports `KMP_DUPLICATE_LIB_OK=TRUE`, and runs
`python main.py`.

### 4.1 One-time setup (required once per clone)

`venv/` is git-ignored and does not exist in a fresh clone, so `start.sh` fails until the
environment has been bootstrapped. Create the venv with **Python 3.11** (see §1 caveat) and then
run the upstream setup script, which reuses the existing venv:

```bash
cd /path/to/dws
brew install portaudio                 # prerequisite for the pyaudio wheel build
python3.11 -m venv venv                # 3.11 — NOT 3.12 (numpy==1.24.0 / spacy==3.7.5 pins)
./setup_writingway.sh                  # pip upgrade, requirements.txt, spaCy model, BeautifulSoup4
```

`setup_writingway.sh` ends with a `read -p "Press Enter to continue..."` prompt; press Enter.
To run it unattended: `printf '\n' | ./setup_writingway.sh`.

### 4.2 The exact command to start Writingway 2

From the repository root, in a GUI-capable Terminal session:

```bash
./start.sh
```

That is the complete launch command for macOS — `start.sh` already has the executable bit set
(`-rwxr-xr-x`) and a `#!/bin/bash` shebang.

**What it does, line for line (`start.sh`):**

```bash
source venv/bin/activate        # activate the project venv
export KMP_DUPLICATE_LIB_OK=TRUE # allow duplicate OpenMP runtimes (faiss / torch)
python main.py                  # start the PyQt5 app
```

Equivalent explicit forms, if you prefer not to use the script:

```bash
# A) same three steps by hand
source venv/bin/activate
export KMP_DUPLICATE_LIB_OK=TRUE
python main.py

# B) one-liner, no shell activation needed
KMP_DUPLICATE_LIB_OK=TRUE venv/bin/python main.py
```

Notes:

- The command **must** be run from the repository root — `start.sh` uses the relative paths
  `venv/bin/activate` and `main.py`.
- The upstream `README.md` suggests `source start.sh`. That also launches the app, but it runs the
  venv activation and `main.py` **inside your current shell**, which leaves the venv active and
  the `KMP_DUPLICATE_LIB_OK` variable exported after exit. Prefer `./start.sh`.
- Press `Ctrl+C` in the terminal, or close the window, to stop it.
- Windows equivalent for reference (not used on macOS): double-click `start.bat`, or
  `cmd /c start.bat` — it calls `venv\Scripts\activate` then `python main.py`.

### 4.3 Expected first-run output

A terminal log similar to the following, plus the Workbench window appearing:

```
Activating virtual environment...
Running main.py...
```

If `PyQt5` or `pyttsx3` is missing, `main.py` shows a "Missing Dependencies" dialog (Tkinter) and
exits with code 1 — see §5.2.

---

## 5. Troubleshooting (macOS)

### 5.1 Homebrew not found / wrong tool wins on PATH

Typical symptom: `zsh: command not found: brew`, or `brew` works but `node`/`git`/`python3.11`
resolve to the old system binaries.

```bash
# Apple Silicon → /opt/homebrew;  Intel / Rosetta → /usr/local
eval "$(brew shellenv)"                 # temporary, current shell only

# Permanent: append to ~/.zprofile (Apple Silicon shown; swap prefix for Intel)
echo 'eval "$(/opt/homebrew/bin/brew shellenv)"' >> ~/.zprofile
source ~/.zprofile
```

Checks:

```bash
which -a brew node git python3 python3.11
brew --prefix                            # /usr/local on this machine
brew doctor
```

- If `which -a` lists `/usr/bin/git` **before** the Homebrew path, your shell profile order is wrong
  (or `brew` has not been added to `PATH` at all) — fix with the `shellenv` line above.
- Duplicate/dangling Node installs (`/usr/local/bin/node` vs an old `nvm` shim) cause silent
  version mismatches: `rm`-ing the stale shim or re-running `fnm use 24` resolves it. Confirm with
  `node --version` in a **fresh** terminal.
- `verify-env.sh` only compares major versions, so `git 2.37` passes the `2+` check even though the
  documented minimum is 2.40 — check `git --version` manually (§3.5).

### 5.2 pip / Python module problems

Legacy requirements (`requirements.txt`) are heavy and partly pinned to old versions. Order of
checks:

```bash
# 1) Are you actually in the venv? (prompt should show "(venv)")
source venv/bin/activate
which python pip          # must point inside /path/to/dws/venv/bin

# 2) Install/repair the full set
python -m pip install --upgrade pip setuptools wheel
pip install -r requirements.txt
python -m spacy download en_core_web_sm
python -m pip install beautifulsoup4
```

Common failures and fixes:

| Symptom | Cause | Fix |
| --- | --- | --- |
| `ModuleNotFoundError: No module named 'whisper'` at launch | `main.py` imports `whisper` **unconditionally** before Qt starts | `pip install openai-whisper` (or run `./setup_writingway.sh`) |
| "Missing Dependencies: PyQt5, pyttsx3" dialog at launch | venv incomplete, or wrong interpreter started the app | `pip install PyQt5 PyQtChart PyQtWebEngine pyttsx3`, then relaunch via `./start.sh` |
| `pip: command not found` / `pip3` vs `pip` | shell not in venv, or system Python used | always run `python -m pip …` **after** `source venv/bin/activate` |
| `pyaudio` build error: `portaudio.h not found` | portaudio missing | `brew install portaudio`; if still failing on Apple Silicon: `export LDFLAGS="-L/opt/homebrew/lib" CPPFLAGS="-I/opt/homebrew/include"` (Intel: `/usr/local`) then `pip install pyaudio` |
| `numpy==1.24.0` fails to build / `spacy==3.7.5` no wheel | venv was created with **Python 3.12** | delete and recreate: `rm -rf venv && python3.11 -m venv venv`, rerun `./setup_writingway.sh` |
| `spacy` model error `[E050] Can't find model 'en_core_web_sm'` | spaCy model step skipped | `python -m spacy download en_core_web_sm` |
| `OSError: … libomp.dylib` / duplicate OpenMP crash | `KMP_DUPLICATE_LIB_OK` unset (launched via bare `python main.py`) | use `./start.sh`, or export `KMP_DUPLICATE_LIB_OK=TRUE` |
| `qt.qpa.plugin: Could not load the Qt platform plugin "cocoa"` | running over SSH / no GUI session | launch from Terminal.app in a logged-in macOS GUI session |
| Anything else | stale build artefacts | `rm -rf venv __pycache__ && ./setup_writingway.sh` |

`KMP_DUPLICATE_LIB_OK=TRUE` is a *workaround*, not a fix: it suppresses the OpenMP double-load
abort triggered by faiss/torch; setting it via `start.sh` keeps it scoped to the app run.

### 5.3 Chrome not installed / wrong version

Chrome is required by the **DWS browser-first frontend** (Phase 1+), not by the legacy PyQt app.

```bash
# Install via Homebrew
brew install --cask google-chrome

# Or download the universal .dmg from https://www.google.com/chrome/

# Verify the installed version (needs 120+; this machine has 150)
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --version
```

- `brew` cask installs fail with "already exists" → an older Chrome lives in `/Applications`:
  remove it first (`mv "/Applications/Google Chrome.app" ~/.Trash/`) and re-run the cask install.
- `--version` prints nothing / "app is damaged" → quarantine flag: `xattr -dr com.apple.quarantine
  "/Applications/Google Chrome.app"`.
- Chrome DevTools-driven checks (Playwright) expect a recent stable channel; keep Chrome and the
  Playwright browser build in sync rather than pointing Playwright at a hand-copied binary.
- The "Allow Google Chrome to be opened" gatekeeper prompt on first launch is expected — approve it.

---

## 6. Ground rules for contributors (from `.clinerules`)

- Legacy Writingway source outside `frontend/` is **not** modified; this file and `scripts/` are
  documentation/tooling only.
- API keys live in `.env` only (see `.env.example`) — never in source files or commits.
- Model IDs: `deepseek-flash` (default) and `deepseek-v4-pro`. The legacy aliases
  `deepseek-chat` / `deepseek-reasoner` are **forbidden**.
- No Tauri / Electron / desktop packaging dependency may be introduced.
- `npm run typecheck` must pass before any frontend step is declared complete. Legacy Python checks
  come from `pyproject.toml`: `ruff check .`, `ruff format --check .`, `mypy .`, `pyright`
  (installed via `pip install .[dev]`).
- New DWS frontend logic is tested with Vitest (unit) and Playwright (e2e) with MSW for API mocking.
  Note that the legacy `pyproject.toml` declares **no** pytest configuration — do not assume a
  Python test runner exists in this repo.
