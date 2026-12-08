/**
 * `/project/:projectId` — the writing surface: chapter outline on the left, the open scene and the
 * AI column on the right.
 *
 * ## The three panes
 *
 * `<SceneProseEditor>` in the main area is the page: the prose, its autosave and its word count.
 * The right-hand column holds the assistant — the reasoning pane, the answer and the action bar
 * that asks for one, in that order, so the prompt sits where a chat's input sits. Everything in
 * that column reads the same `useAiStore`, which is what makes the trace and the answer stream in
 * step without any of them passing text to another.
 *
 * The assistant column only exists once a scene is open. Every action in it lands somewhere —
 * "Insert at cursor" needs a caret, "Save reasoning" needs a row — and a panel of buttons that
 * can only report "no scene" is worse than no panel.
 *
 * ## Three reads, one subscription
 *
 * A single `useLiveQuery` fetches the project row, its chapters and its scenes, so a write
 * from any surface — this page, another tab, the importer — redraws the whole outline from
 * one consistent snapshot instead of three racing subscriptions. Grouping scenes under
 * their chapters happens here rather than in the repository: `listScenesByProject()` returns
 * a flat `Scene[]` already sorted by `(chapterId, order, id)`, which is exactly the shape a
 * `Map` insert wants, and `listChaptersByProject()` arrives sorted too, so rendering the
 * chapters in order needs no sort at all.
 *
 * The querier also converts rejections into data (`status: 'error'`), for the same reason
 * the dashboard does: `useLiveQuery` re-throws during render, and a thrown error unmounts
 * the tree instead of telling the writer what happened. Missing is its own state — a card
 * for a project deleted in another tab must not look like an empty book.
 *
 * ## Selection
 *
 * The URL is the source of truth for *which book* is open, so the store is written from an
 * effect keyed on the route param. Moving to a different book clears the previous
 * chapter/scene first (`clearActiveContext()`): those ids point into another tree, and a
 * stale scene id would put the wrong scene's title in the editor. Clicking a scene records
 * both the scene and its chapter — the store models a path, and a scene with no chapter is
 * a state the editor cannot use.
 */
import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'

import { ReasoningPanel } from '@/components/reasoning-panel/ReasoningPanel'
import { AiActionBar } from '@/components/scene-editor/AiActionBar'
import { AiOutputPane } from '@/components/scene-editor/AiOutputPane'
import {
  SceneProseEditor,
  type SceneProseEditorHandle,
} from '@/components/scene-editor/SceneProseEditor'
import { createChapter, listChaptersByProject } from '@/data/repositories/chapters.repo'
import { getProject } from '@/data/repositories/projects.repo'
import { createScene, listScenesByProject } from '@/data/repositories/scenes.repo'
import type { Chapter, Project, Scene } from '@/data/types'
import { selectActiveSceneId, useAppStore } from '@/store/useAppStore'

import { PromptDialog } from './PromptDialog'

/** One snapshot of everything the outline needs. */
type OutlineState =
  | {
      status: 'ready'
      project: Project
      chapters: Chapter[]
      scenesByChapter: Map<string, Scene[]>
    }
  /** The id in the URL matches no stored project — deleted, or a hand-typed link. */
  | { status: 'missing' }
  /** The database refused the read; the message is shown, not thrown. */
  | { status: 'error'; message: string }

/** What a "+" button asked for, held until the dialog resolves. */
type PromptRequest =
  | { kind: 'chapter' }
  | { kind: 'scene'; chapterId: string; chapterTitle: string }

/** Buckets the flat, pre-sorted scene list by chapter, preserving both orders. */
function groupByChapter(scenes: Scene[]): Map<string, Scene[]> {
  const byChapter = new Map<string, Scene[]>()

  for (const scene of scenes) {
    const bucket = byChapter.get(scene.chapterId)
    if (bucket === undefined) byChapter.set(scene.chapterId, [scene])
    else bucket.push(scene)
  }

  return byChapter
}

function formatWordCount(wordCount: number): string {
  return `${wordCount} ${wordCount === 1 ? 'word' : 'words'}`
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

export function ProjectWorkspace() {
  const { projectId } = useParams<{ projectId: string }>()
  // The route requires a non-empty segment, so this already is an id; trimming keeps a
  // hand-typed `/project/%20` from querying for whitespace.
  const key = projectId === undefined ? '' : projectId.trim()

  const outline = useLiveQuery<OutlineState>(async () => {
    try {
      const project = await getProject(key)
      if (project === null) return { status: 'missing' }

      const [chapters, scenes] = await Promise.all([
        listChaptersByProject(key),
        listScenesByProject(key),
      ])

      return { status: 'ready', project, chapters, scenesByChapter: groupByChapter(scenes) }
    } catch (cause) {
      return { status: 'error', message: errorMessage(cause) }
    }
  }, [key])

  const activeSceneId = useAppStore(selectActiveSceneId)
  const setActiveChapter = useAppStore((state) => state.setActiveChapter)
  const setActiveScene = useAppStore((state) => state.setActiveScene)

  const [prompt, setPrompt] = useState<PromptRequest | null>(null)
  // The bridge between the AI column and the prose: "Insert at cursor" goes through this ref, so
  // the pane never has to know how the editor stores or autosaves its text.
  const editorRef = useRef<SceneProseEditorHandle>(null)

  // The URL decides which book is open. `getState()` keeps the effect from subscribing to
  // the whole store; the guard makes a re-render or a double mount a no-op rather than a
  // second clear.
  useEffect(() => {
    if (key === '') return

    const state = useAppStore.getState()
    if (state.activeProjectId === key) return

    // Another book was open: its ids belong to a different tree and must not survive.
    if (state.activeProjectId !== null) state.clearActiveContext()
    state.setActiveProject(key)
  }, [key])

  // A scene id from a previous book simply is not in this outline — treat it as nothing open.
  const activeScene = useMemo(() => {
    if (outline === undefined || outline.status !== 'ready' || activeSceneId === null) return null

    for (const scenes of outline.scenesByChapter.values()) {
      const match = scenes.find((candidate) => candidate.id === activeSceneId)
      if (match !== undefined) return match
    }

    return null
  }, [outline, activeSceneId])

  const closePrompt = useCallback(() => setPrompt(null), [])

  if (outline === undefined) {
    return (
      <main className="workspace workspace--message">
        <p role="status">Opening your book…</p>
      </main>
    )
  }

  if (outline.status === 'error') {
    return (
      <main className="workspace workspace--message">
        <p role="alert" className="workspace__error">
          This book could not be opened: {outline.message}
        </p>
      </main>
    )
  }

  if (outline.status === 'missing') {
    return (
      <main className="workspace workspace--message">
        <h2>Project not found</h2>
        <p>
          That project is not in this browser any more. <Link to="/">Back to your library</Link>
        </p>
      </main>
    )
  }

  const { project, chapters, scenesByChapter } = outline

  /** Opens a scene: the store models a path, so the chapter it lives in is recorded too. */
  function openScene(chapterId: string, sceneId: string) {
    setActiveChapter(chapterId)
    setActiveScene(sceneId)
  }

  /**
   * Runs the pending prompt's write. A rejection escapes to the dialog, which keeps the
   * typed title and shows the reason; on success the new row arrives through the live query
   * and the dialog closes.
   */
  async function handleTitle(title: string) {
    if (prompt === null) return

    if (prompt.kind === 'chapter') {
      const chapter = await createChapter({ projectId: key, title })
      setActiveChapter(chapter.id)
      return
    }

    const scene = await createScene({ projectId: key, chapterId: prompt.chapterId, title })
    // A scene the writer just made is the one they want to write in.
    setActiveChapter(prompt.chapterId)
    setActiveScene(scene.id)
  }

  const scenePrompt = prompt !== null && prompt.kind === 'scene' ? prompt : null
  // Naming the chapter is how the writer tells two similarly named chapters apart.
  const dialogHeading =
    scenePrompt === null ? 'New chapter' : `New scene in ${scenePrompt.chapterTitle}`

  return (
    <main className="workspace">
      <aside className="workspace__sidebar" aria-label="Outline">
        <div className="workspace__book">
          <Link className="workspace__back" to="/">
            ← Library
          </Link>
          <h2 className="workspace__book-title">{project.title}</h2>
        </div>

        <div className="workspace__sidebar-header">
          <h3>Outline</h3>
          <button type="button" onClick={() => setPrompt({ kind: 'chapter' })}>
            + Chapter
          </button>
        </div>

        {chapters.length === 0 ? (
          <p className="outline__empty">No chapters yet. Add your first chapter to start.</p>
        ) : (
          <ol className="outline__chapters">
            {chapters.map((chapter) => {
              const scenes = scenesByChapter.get(chapter.id) ?? []

              return (
                <li key={chapter.id} className="outline__chapter">
                  <div className="outline__chapter-header">
                    <span className="outline__chapter-title">{chapter.title}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setPrompt({
                          kind: 'scene',
                          chapterId: chapter.id,
                          chapterTitle: chapter.title,
                        })
                      }
                      aria-label={`+ Scene in ${chapter.title}`}
                    >
                      + Scene
                    </button>
                  </div>

                  {scenes.length === 0 ? (
                    <p className="outline__empty">No scenes in this chapter yet.</p>
                  ) : (
                    <ul className="outline__scenes">
                      {scenes.map((scene) => {
                        const isActive = scene.id === activeSceneId

                        return (
                          <li
                            key={scene.id}
                            className={
                              isActive
                                ? 'outline__scene-row outline__scene-row--active'
                                : 'outline__scene-row'
                            }
                          >
                            {/* The count sits beside the button, not inside it: "The alley" is
                                the action's name, and a number is not part of a label. */}
                            <button
                              type="button"
                              className="outline__scene"
                              aria-current={isActive ? 'true' : undefined}
                              onClick={() => openScene(chapter.id, scene.id)}
                            >
                              {scene.title}
                            </button>
                            <span className="outline__scene-words">
                              {formatWordCount(scene.wordCount)}
                            </span>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </li>
              )
            })}
          </ol>
        )}
      </aside>

      <section className="workspace__stage">
        <section className="workspace__editor" aria-label="Editor">
          {activeScene === null ? (
            <p className="workspace__editor-empty">
              Select a scene from the outline to start writing.
            </p>
          ) : (
            // Keyed internally by scene id: opening another scene is another editor, with its own
            // autosave baseline.
            <SceneProseEditor ref={editorRef} />
          )}
        </section>

        {/* No scene, no assistant: every action in this column needs an open row to land in. */}
        {activeScene === null ? null : (
          <aside className="workspace__ai" aria-label="AI assistant">
            <ReasoningPanel />
            <AiOutputPane editorRef={editorRef} />
            <AiActionBar />
          </aside>
        )}
      </section>

      <PromptDialog
        open={prompt !== null}
        heading={dialogHeading}
        label={scenePrompt === null ? 'Chapter title' : 'Scene title'}
        placeholder={scenePrompt === null ? 'Act one' : 'The alley at midnight'}
        submitLabel={scenePrompt === null ? 'Create chapter' : 'Create scene'}
        onSubmit={handleTitle}
        onClose={closePrompt}
      />
    </main>
  )
}

