/**
 * The reasoning pane's visibility rule (Phase 3).
 *
 * Kept out of `ReasoningPanel.tsx` for two reasons: fast refresh only works in a module that
 * exports nothing but components, and the rule is the part with the interesting cases — it is
 * worth testing on its own, without a DOM.
 *
 * The rule, in words:
 *
 *  - nothing has run (`model === null`) — no pane;
 *  - `deepseek-v4-pro` — always, from before the first token, because the trace is the reason the
 *    tier was chosen and an empty pane is the honest answer to "is it thinking yet?";
 *  - `deepseek-flash` — only when there is a trace to show *and* the run is live or finished
 *    (`'streaming'` / `'idle'`, the store's "done"), because flash emits `reasoning_content` only
 *    when thinking is switched on. A flash trace that arrived during a run that then failed is
 *    hidden: flash traces only exist to accompany an answer, and the action bar already reports
 *    the failure.
 */
import type { CanonicalModelId } from '@/ai/types'
import type { AiStatus } from '@/store/useAiStore'

/** The three store fields the rule reads. */
export interface ReasoningVisibility {
  model: CanonicalModelId | null
  status: AiStatus
  reasoningBuffer: string
}

export function shouldShowReasoning({
  model,
  status,
  reasoningBuffer,
}: ReasoningVisibility): boolean {
  if (model === null) return false

  // The pro tier's whole point is the trace, so the pane is offered before any text arrives.
  if (model === 'deepseek-v4-pro') return true

  if (model !== 'deepseek-flash') return false

  const hasTrace = reasoningBuffer.trim() !== ''
  return hasTrace && (status === 'streaming' || status === 'idle')
}
