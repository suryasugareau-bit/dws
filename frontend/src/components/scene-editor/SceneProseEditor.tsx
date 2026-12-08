/**
 * The prose editor for the open scene (Phase 3) — the surface the writer actually types into.
 *
 * ## Where the text lives
 *
 * The row in `scenes` is the record of truth; this component holds a **local copy** of
 * `content` while the writer types, and hands it to `updateScene()` 800 ms after the last
 * keystroke (`useAutosave`). The copy is seeded once, when the scene opens, and never
 * re-seeded afterwards — a live query fires on every autosave write, and copying the row back
 * into the textarea would fight the cursor for the caret.
 *
 * The body is keyed by scene id by the wrapper, so switching scenes remounts it: fresh local
 * state, fresh autosave baseline. The old body's unmount flushes whatever it had pending, so
 * clicking away from a half-typed sentence does not lose it.
 *
 * ## Which scene is open
 *
 * `activeSceneId` from `useAppStore` — selection, not persistence (`DATA_MODEL.md` §1). The
 * row is then fetched with `useLiveQuery`, so a title renamed in the outline (or in another
 * tab) is reflected without this component subscribing to the whole outline.
 *
 * ## `insertAtCursor`
 *
 * Exposed through a ref so an AI action — "continue from here", "rewrite the selection" — can
 * put text where the writer's caret is instead of at the end of the file. The caret is placed
 * *after* the inserted text, so two insertions in a row append rather than reverse.
 *
 * ## The indicator
 *
 * `Saving…` / `Saved ✓` in a `role="status"` live region, quiet enough to ignore and absent
 * (`idle`) when there is nothing to report. It never says "Saved" over text that has changed
 * since the write, which is why `useAutosave` drops back to `idle` on every keystroke.
 */
import { useLiveQuery } from 'dexie-react-hooks'
import {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import { countWords, getScene, updateScene } from '@/data/repositories/scenes.repo'
import type { Scene } from '@/data/types'
import { useAutosave } from '@/hooks/useAutosave'
import { selectActiveSceneId, useAppStore } from '@/store/useAppStore'

/** What other surfaces can do to the open prose. */
export interface SceneProseEditorHandle {
  /** Inserts `text` at the caret (replacing any selection) and leaves the caret after it. */
  insertAtCursor: (text: string) => void
}

/** One live-query answer: the row, or a reason there is no row to show. */
type SceneRead =
  | { status: 'ready'; scene: Scene }
  /** The id is set but no row matches it — deleted here or in another tab. */
  | { status: 'missing' }
  | { status: 'error'; message: string }

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

/** One number, one noun, no plural bugs (`1 word`, `0 words`). */
function formatWordCount(wordCount: number): string {
  return `${wordCount} ${wordCount === 1 ? 'word' : 'words'}`
}

/** The body's only input: the row it edits. Its id is constant for the body's lifetime. */
interface SceneProseEditorBodyProps {
  scene: Scene
}

/**
 * The editing surface itself: local text, autosave, word count, caret.
 *
 * Split from the data loading below so that "another scene was opened" is expressed as a
 * remount (`key={scene.id}`) rather than as effects racing to reset state — the cleanest way
 * to guarantee that no sentence is carried into the wrong scene.
 */
const SceneProseEditorBody = forwardRef<SceneProseEditorHandle, SceneProseEditorBodyProps>(
  function SceneProseEditorBody({ scene }, ref) {
    // Seeded once, on mount: the row as it was when this scene opened. Autosave owns the text
    // from here, and the live query's later answers must not overwrite what is being typed.
    const [content, setContent] = useState(scene.content)
    const proseRef = useRef<HTMLTextAreaElement>(null)
    /** Caret to restore after a programmatic insert; `null` when there is nothing to restore. */
    const caretRef = useRef<number | null>(null)

    const status = useAutosave(content, (next) =>
      // `wordCount` is passed explicitly *and* would be derived by the repository from
      // `content`; saying it out loud keeps one counting rule (`countWords`) in charge of both
      // the number in the outline and the number under the textarea.
      updateScene(scene.id, { content: next, wordCount: countWords(next) }),
    )

    const insertAtCursor = useCallback(
      (text: string) => {
        const prose = proseRef.current
        // The caret comes from the DOM, which is always current — even if the caller is
        // holding an `insertAtCursor` captured on an earlier render.
        const from = prose === null ? content.length : (prose.selectionStart ?? content.length)
        const to = prose === null ? from : (prose.selectionEnd ?? from)

        caretRef.current = from + text.length
        // Functional update: the text being typed into must not be replaced by a stale copy.
        setContent((previous) => previous.slice(0, from) + text + previous.slice(to))
      },
      [content],
    )

    useImperativeHandle(ref, () => ({ insertAtCursor }), [insertAtCursor])

    // A controlled `<textarea>` puts the caret at the end after it re-renders, so it is put
    // back in a layout effect — before paint, so the jump is never visible.
    useLayoutEffect(() => {
      const caret = caretRef.current
      if (caret === null) return
      caretRef.current = null

      const prose = proseRef.current
      if (prose === null) return

      prose.focus()
      prose.setSelectionRange(caret, caret)
    }, [content])

    const wordCount = countWords(content)
    const label = status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved ✓' : ''

    return (
      <div className="scene-editor">
        <h2 className="scene-editor__title">{scene.title}</h2>

        <textarea
          ref={proseRef}
          className="scene-editor__prose"
          aria-label={`Prose for ${scene.title}`}
          placeholder="Start writing…"
          spellCheck
          value={content}
          onChange={(event) => setContent(event.target.value)}
        />

        {/* The live region stays mounted so a change is announced, and is empty while there is
            nothing to say — which is also what keeps `Saved ✓` off new text. */}
        <div className="scene-editor__meta">
          <span className="scene-editor__words">{formatWordCount(wordCount)}</span>
          <p className="scene-editor__status" role="status">
            {label}
          </p>
        </div>
      </div>
    )
  },
)

/**
 * The open scene's editor.
 *
 * Takes no props: which scene is open comes from `useAppStore`, and the row comes from the
 * database. A caller that wants to insert text holds a `SceneProseEditorHandle` ref.
 */
export const SceneProseEditor = forwardRef<SceneProseEditorHandle>(function SceneProseEditor(
  _props,
  ref,
) {
  const sceneId = useAppStore(selectActiveSceneId)

  const read = useLiveQuery<SceneRead>(async () => {
    if (sceneId === null) return { status: 'missing' }

    try {
      const scene = await getScene(sceneId)
      return scene === null ? { status: 'missing' } : { status: 'ready', scene }
    } catch (cause) {
      // Rejections become data here for the same reason they do in the workspace:
      // `useLiveQuery` re-throws during render, and a thrown error unmounts the tree instead
      // of telling the writer what happened.
      return { status: 'error', message: errorMessage(cause) }
    }
  }, [sceneId])

  if (sceneId === null) {
    return <p className="scene-editor__empty">No scene is open. Choose one from the outline.</p>
  }

  if (read === undefined) {
    return (
      <p className="scene-editor__empty" role="status">
        Opening the scene…
      </p>
    )
  }

  if (read.status === 'error') {
    return (
      <p className="scene-editor__error" role="alert">
        This scene could not be opened: {read.message}
      </p>
    )
  }

  if (read.status === 'missing') {
    return <p className="scene-editor__empty">That scene is not in this browser any more.</p>
  }

  // Keyed by id: another scene is another editor, with its own baseline and its own flush.
  return <SceneProseEditorBody key={read.scene.id} scene={read.scene} ref={ref} />
})
