# PHASE_1_MANUAL_QA.md

Manual acceptance run for the Phase 1 DeepSeek harness at `/dev/provider-test`
(`frontend/src/pages/provider-test/ProviderTestPage.tsx`, Step 1.13).

Why manual: Vitest already covers every branch against a stub client
(`ProviderTestPage.test.tsx`, `harness.test.ts`), but only a real key can prove that the wire
format, the SSE framing and the billing figures line up with the live API. Seven rows, one per
harness section — work top to bottom, because each row sets up the next.

| Field | Value |
| --- | --- |
| Route | `http://localhost:5173/dev/provider-test` (`npm run dev` inside `frontend/`) |
| Build | development only — `import.meta.env.DEV` redirects this route to `/` in a production build |
| Key | paste it into `/settings/provider` first; never into a source file (`.clinerules`) |
| Cost of a full pass | well under one cent on `deepseek-flash` |
| Side effects | none: the harness reads the saved config and writes nothing — no settings change, no IndexedDB row |
| Legend | `☐` not run · `[x]` pass · `[!]` fail (attach the row number and the inline error text) |

## Checklist

| # | Section | Do this | Expect | Result |
| --- | --- | --- | --- | --- |
| 1 | Config check | Open the route with a saved key and `deepseek-flash` | `model deepseek-flash (saved)`, the base URL, and `apiKey sk-…<last4>`; the full key never appears (page source included); every run button enabled | ☐ |
| 2 | Non-streaming completion | Click **Run non-streaming** | `content` is one sentence answering `Say hello in one sentence`; `reasoning_content` reads `(empty)` on flash; `usage` totals are non-zero; `cost:` is a fraction of a cent; section 6 gains `1 call · … · deepseek-flash ×1` | ☐ |
| 3 | Streaming | Click **Run stream** | Both panes fill **while** the button still reads `Streaming…`: `reasoning_content` (grey, monospace, left) and `content` (serif, right). Flash may leave the reasoning pane empty — that is correct, not a failure (row 7 populates it). `usage` and `cost` appear at the end; `aborted: false` | ☐ |
| 4 | Abort | Click **Run stream**, then **Abort** once text is arriving | `aborted: true`, `partial preserved: N reasoning chars, M content chars kept`, and both panes still show the text that had arrived; the Abort button disables itself | ☐ |
| 5 | Error simulation | Click **Simulate 401**, then **Simulate 429**, then **Simulate abort** | Inline alerts, never a crash: `DeepSeekAuthError … retryable: false`; `DeepSeekRateLimitError … retryable: true · retryAfterMs: 1000`; `aborted: true · partial: 0 reasoning chars, 0 content chars`. DevTools → Network shows **no** request for any of the three | ☐ |
| 6 | Session summary | Read section 6 after rows 2–4 | One line from `SessionUsageTracker.summary()`: call count matches the completed runs, tokens and cost match the readouts above, and there is one `model ×N` entry per model used. Simulated calls are **not** counted | ☐ |
| 7 | Model switch | Select `deepseek-v4-pro`, then re-run row 2 | Section 1 reads `deepseek-v4-pro (override; saved: deepseek-flash)`; `reasoning_content` is now populated; `/settings/provider` still shows the saved model, unchanged | ☐ |

## Sign-off

| Field | Value |
| --- | --- |
| Date / browser | |
| Model(s) exercised | |
| Total estimated spend | |
| Rows passed | `__ / 7` |
| Notes / failures | |

A failing row is reported with the row number, the browser console output and the inline text.
Nothing here needs a rollback: the harness never persists anything, so a failed pass leaves the
app exactly as it was.
