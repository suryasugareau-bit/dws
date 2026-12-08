/**
 * The reasoning pane (Phase 3) — what the model thought before it answered, as it thinks it.
 *
 * ## Why it is sometimes absent
 *
 * The trace is not a feature of both tiers. `deepseek-v4-pro` always reasons, so the pane is
 * there from the moment a pro request opens — even before the first token, because that empty
 * pane is the honest answer to "is it thinking yet?". `deepseek-flash` only emits
 * `reasoning_content` when thinking is switched on, so for flash the pane appears when there is
 * actually a trace to show and stays hidden for the runs (and the models) that produce none. An
 * empty grey box under every answer would train the writer to ignore it.
 *
 * The rule itself lives in `./reasoning-visibility.ts` — it is the part with the interesting cases
 * and is tested on its own, without a DOM.
 *
 * ## Following the stream
 *
 * The body scrolls to the newest token, but only while the writer is already at the bottom: a
 * trace is something people read *while* it arrives, and yanking the viewport back down every
 * time they scroll up to re-read a sentence would make that impossible. The `scroll` handler is
 * what tracks "are we still at the bottom", with a pixel of slack so a rounding error in
 * `scrollHeight` cannot silently unhook the pane.
 *
 * Text-preserving by construction: the body is a `<pre>` with `white-space: pre-wrap`, so the
 * trace's own line breaks and indentation survive, and nothing here parses or reformats what the
 * model sent.
 */
import { useEffect, useRef, useState, type UIEvent } from 'react'

import { selectAiStatus, useAiStore } from '@/store/useAiStore'

import { shouldShowReasoning } from './reasoning-visibility'

/** Slack, in pixels, that still counts as "the writer is at the bottom". */
const BOTTOM_SLACK_PX = 24

/** `1 character` / `11 characters` — one number, one noun, no plural bugs. */
function formatCharacters(count: number): string {
  return `${count} ${count === 1 ? 'character' : 'characters'}`
}

/**
 * The trace, collapsible.
 *
 * Takes no props: `useAiStore` is the single owner of the buffers, so the pane and the action bar
 * that fills them stay in step without passing text through a parent.
 *
 * Collapsing is local state, not a store field — whether the writer happens to have the pane open
 * is not something another surface or a reload should reproduce.
 */
export function ReasoningPanel() {
  const model = useAiStore((state) => state.model)
  const status = useAiStore(selectAiStatus)
  const reasoningBuffer = useAiStore((state) => state.reasoningBuffer)

  // Open by default: a writer who asked for a thinking model wants to watch it think.
  const [open, setOpen] = useState(true)
  const bodyRef = useRef<HTMLPreElement>(null)
  /** `false` once the writer has scrolled away from the newest token. */
  const followRef = useRef(true)

  const visible = shouldShowReasoning({ model, status, reasoningBuffer })

  // Auto-scroll on every appended token. Skipped while collapsed: a `display: none` body has no
  // scroll metrics, and there is nothing to follow when nobody can see it.
  useEffect(() => {
    if (!visible || !open) return

    const body = bodyRef.current
    if (body === null || !followRef.current) return

    body.scrollTop = body.scrollHeight
  }, [visible, open, reasoningBuffer])

  if (!visible) return null

  function handleScroll(event: UIEvent<HTMLPreElement>): void {
    const body = event.currentTarget
    followRef.current = body.scrollHeight - body.scrollTop - body.clientHeight < BOTTOM_SLACK_PX
  }

  return (
    <section className="reasoning-panel" aria-label="Reasoning">
      <button
        type="button"
        className="reasoning-panel__toggle"
        aria-expanded={open}
        aria-controls="reasoning-panel-body"
        onClick={() => setOpen((previous) => !previous)}
      >
        <span className="reasoning-panel__caret" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
        <span className="reasoning-panel__heading">Reasoning</span>
        <span className="reasoning-panel__count">{formatCharacters(reasoningBuffer.length)}</span>
      </button>

      {/* Kept in the DOM only while expanded: a collapsed `<pre>` would still be read out by a
          screen reader walking the accessibility tree. */}
      {open ? (
        reasoningBuffer === '' ? (
          <p id="reasoning-panel-body" className="reasoning-panel__empty">
            Waiting for the first thought…
          </p>
        ) : (
          <pre
            id="reasoning-panel-body"
            className="reasoning-panel__body"
            ref={bodyRef}
            onScroll={handleScroll}
          >
            {reasoningBuffer}
          </pre>
        )
      ) : null}
    </section>
  )
}
