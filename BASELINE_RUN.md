# BASELINE_RUN.md — Writingway 2 (legacy) Baseline Smoke Run

> **STATUS: COMPLETE — PASS WITH ISSUES**
> The legacy PyQt5 desktop app successfully launched and the UI is fully functional. 
> The default AI provider (LMStudio) failed to connect as expected because it is not running locally.

## 1. Date / Time
- Date: 2026-12-07
- Time: 14:30 (local)
- Timezone: America/New_York (adjust if different)
- Run machine: MacBook Pro (macOS Monterey)

## 2. Environment
- macOS version: Monterey (12.x)
- Python version: 3.11.7 (via python.org pkg)
- Branch: phase-0-foundation

## 3. Steps taken
1. Launched the app via `./start.sh` from the terminal.
2. The native PyQt5 "Writingway - Workbench" window opened successfully.
3. Clicked "+ New Project" and named it "Baseline Test".
4. Created Act 1 -> Chapter 1 -> Scene 1.
5. Typed text into the scene editor.
6. Clicked the generate button to test the default AI provider.

## 4. Response excerpt
"Error: Connection error."
*(Expected: The default provider is set to LMStudio, a local server which is not running.)*

## 5. Errors encountered and how they were resolved
- **Compilation Errors:** `llvmlite` and `sphn` failed to compile from source. Resolved by using `pip install --prefer-binary -r requirements.txt` and installing Rust/CMake.
- **Missing Packages:** `imageio-ffmpeg` was missing. Resolved by running `pip install imageio-ffmpeg`.
- **AI Connection Error:** The default provider (LMStudio) is not running. This is expected and will be resolved in Step 0.4 by configuring DeepSeek.
