/**
 * The AI output pane (Phase 3) — the answer, and the three things a writer does with it.
 *
 * ## Reading
 *
 * The answer is set in the same serif as the prose, in black, at a generous line height: it is
 * meant to be *read as writing*, and a monospace box in the corner would make every sentence look
 * like debug output. `white-space: pre-wrap` keeps the model's paragraph breaks without asking it
 * for Markdown.
 *
 * ## The three actions
 *
 *  - **Copy** — the whole buffer to the clipboard, for pasting anywhere;
 *  - **Insert at cursor** — the whole buffer into the open scene through the editor's
 *    `SceneProseEditorHandle`, at the caret, which is the only reason this pane is given a ref at
 *    all: the pane never touches the prose itself, so autosave, the word count and the caret
 *    restore all keep working exactly as they do for typed text;
 *  - **Save reasoning** — the trace, appended to the open scene's `reasoningLog`
 *    (`updateScene(sceneId, { reasoningLog: [...] })`). This is the one action that writes to the
 *    database, and it is why the pane reads `activeSceneId` from `useAppStore`.
 *
 * Nothing here clears the buffers: they belong to `useAiStore` and to the request that produced
 * them, and a pane that emptied them after one insert would throw away the writer's ability to
 * paste the same answer twice.
 *
 * ## Feedback
 *
 * One `role="status"` line, and it only ever describes what just happened (`Copied to the
 * clipboard.`, `Reasoning saved with this scene.`). It is reserved-height so the buttons under the
 * answer cannot jump. Streaming itself is announced by `AiActionBar`, which owns the live request;
 * saying it here too would double every announcement.
 */
import { useState, type RefObject } from 'react'

import { getScene, normalizeReasoningLog, updateScene } from '@/data/repositories/scenes.repo'
import { selectActiveSceneId, useAppStore } from '@/store/useAppStore'
import { selectAiStatus, useAiStore, type AiStatus } from '@/store/useAiStore'

import type { SceneProseEditorHandle } from './SceneProseEditor'

export interface AiOutputPaneProps {
  /**
   * The open prose editor. `undefined` (the pane used on its own) disables "Insert at cursor".
   *
   * A ref, not the handle itself: the editor remounts on every scene change, so the pane has to
   * read `current` at click time rather than capture a handle that may already be gone.
   */
  editorRef?: RefObject<SceneProseEditorHandle>
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

/** One label per state, so a run that is still open does not read like an empty one. */
function placeholder(status: AiStatus): string {
  if (status === 'streaming') return 'Waiting for the first token…'
  if (status === 'error') return 'That request failed. The answer appears here when one succeeds.'
  return 'The answer appears here.'
}

export function AiOutputPane({ editorRef }: AiOutputPaneProps = {}) {
  const status = useAiStore(selectAiStatus)
  const content = useAiStore((state) => state.contentBuffer)
  const reasoningBuffer = useAiStore((state) => state.reasoningBuffer)
  const sceneId = useAppStore(selectActiveSceneId)

  /** What just happened, shown under the buttons. Cleared by the next action, never by a timer. */
  const [feedback, setFeedback] = useState('')

  const hasContent = content !== ''
  // `editorRef.current` is deliberately *not* part of this: a ref is not reactive, so gating on it
  // would leave the button disabled on the first render and never re-enable it. The click handler
  // reports "no editor" instead.
  const canInsert = hasContent && editorRef !== undefined
  const canSaveReasoning = reasoningBuffer.trim() !== '' && sceneId !== null

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(content)
      setFeedback('Copied to the clipboard.')
    } catch {
      // No clipboard API (an insecure origin) or a denied permission — both are the same thing
      // to the writer: the text is still on screen to select by hand.
      setFeedback('The browser refused to copy — select the text and copy it by hand.')
    }
  }

  function insert(): void {
    const handle = editorRef?.current
    if (handle === undefined || handle === null) {
      setFeedback('Open a scene before inserting.')
      return
    }

    handle.insertAtCursor(content)
    setFeedback('Inserted at the cursor.')
  }

  async function saveReasoning(): Promise<void> {
    if (sceneId === null || reasoningBuffer.trim() === '') return

    try {
      // Read-modify-write inside the handler rather than from a subscription: the log is only
      // needed at the moment of saving, and a live query here would re-render the pane on every
      // keystroke-driven autosave of the prose.
      const scene = await getScene(sceneId)
      if (scene === null) {
        setFeedback('That scene is not in this browser any more.')
        return
      }

      await updateScene(sceneId, {
        reasoningLog: [...normalizeReasoningLog(scene.reasoningLog), reasoningBuffer],
      })
      setFeedback('Reasoning saved with this scene.')
    } catch (cause) {
      setFeedback(`The reasoning could not be saved: ${errorMessage(cause)}`)
    }
  }

  return (
    <section className="ai-output" aria-label="AI output">
      {hasContent ? (
        <div className="ai-output__text">{content}</div>
      ) : (
        <p className="ai-output__empty">{placeholder(status)}</p>
      )}

      <div className="ai-output__actions" role="group" aria-label="AI output actions">
        <button type="button" onClick={() => void copy()} disabled={!hasContent}>
          Copy
        </button>
        <button type="button" onClick={insert} disabled={!canInsert}>
          Insert at cursor
        </button>
        <button type="button" onClick={() => void saveReasoning()} disabled={!canSaveReasoning}>
          Save reasoning
        </button>
      </div>

      <p className="ai-output__status" role="status">
        {feedback}
      </p>
    </section>
  )
}
