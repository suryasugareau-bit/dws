// Exercised against the **real** `db` (fake-indexeddb in jsdom) for the one action that writes:
// "Save reasoning" has to land in the scene row, and a stub would only prove the stub was called.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { db } from '@/data/db'
import { createChapter } from '@/data/repositories/chapters.repo'
import { createProject } from '@/data/repositories/projects.repo'
import { createScene, getScene } from '@/data/repositories/scenes.repo'
import { useAiStore } from '@/store/useAiStore'
import { useAppStore } from '@/store/useAppStore'

import type { SceneProseEditorHandle } from '../SceneProseEditor'
import { AiOutputPane } from '../AiOutputPane'

/** A book with one open scene — the minimum "Save reasoning" needs. */
async function seedScene(): Promise<{ sceneId: string }> {
  const project = await createProject({ title: 'Tidewater' })
  const chapter = await createChapter({ projectId: project.id, title: 'Act one' })
  const scene = await createScene({
    projectId: project.id,
    chapterId: chapter.id,
    title: 'The alley',
    content: 'Rain on tin roofs',
  })

  useAppStore.getState().setActiveScene(scene.id)

  return { sceneId: scene.id }
}

/** Pushes an answer into the store the way the client's callbacks do. */
function streamAnswer(text: string): void {
  act(() => useAiStore.getState().startStream('deepseek-flash', new AbortController()))
  act(() => useAiStore.getState().appendContent(text))
}

/** Pushes a reasoning trace into the store. */
function streamReasoning(trace: string): void {
  act(() => useAiStore.getState().appendReasoning(trace))
}

/** A stand-in editor: the pane's only use of it is `insertAtCursor`. */
function fakeEditor(): { insertAtCursor: ReturnType<typeof vi.fn> } {
  return { insertAtCursor: vi.fn() }
}

beforeEach(() => {
  useAiStore.getState().reset()
  useAppStore.getState().clearActiveContext()
})

afterEach(async () => {
  // Unmount before resetting the stores: this file's `afterEach` runs ahead of Testing Library's
  // automatic cleanup, and a store update landing in a mounted pane outside `act()` warns.
  cleanup()
  await db.projects.clear()
  await db.chapters.clear()
  await db.scenes.clear()
  useAiStore.getState().reset()
  useAppStore.getState().clearActiveContext()
})


describe('AiOutputPane — the answer', () => {
  it('says where the answer will appear, and that a request is still open', () => {
    render(<AiOutputPane />)
    expect(screen.getByText('The answer appears here.')).toBeInTheDocument()

    act(() => useAiStore.getState().startStream('deepseek-flash', new AbortController()))
    expect(screen.getByText('Waiting for the first token…')).toBeInTheDocument()
  })

  it('renders the streamed text as it arrives, replacing the placeholder', () => {
    render(<AiOutputPane />)

    streamAnswer('Rain')
    expect(screen.getByText('Rain')).toBeInTheDocument()

    act(() => useAiStore.getState().appendContent(' on tin roofs.'))
    expect(screen.getByText('Rain on tin roofs.')).toBeInTheDocument()
    expect(screen.queryByText('The answer appears here.')).toBeNull()
  })

  it('keeps the answer visible when the request fails', () => {
    render(<AiOutputPane />)

    streamAnswer('Half a sentence')
    act(() => useAiStore.getState().setError(new Error('network went away')))

    // Text that already arrived is still the writer's — the same rule the store follows.
    expect(screen.getByText('Half a sentence')).toBeInTheDocument()
  })
})

describe('AiOutputPane — copy', () => {
  it('copies the whole buffer and says so', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    render(<AiOutputPane />)
    expect(screen.getByRole('button', { name: 'Copy' })).toBeDisabled()

    streamAnswer('Rain on tin roofs.')
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Copied to the clipboard.'),
    )
    expect(writeText).toHaveBeenCalledWith('Rain on tin roofs.')
  })

  it('reports a refused clipboard instead of failing silently', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: vi.fn(async () => {
          throw new Error('denied')
        }),
      },
      configurable: true,
    })

    render(<AiOutputPane />)
    streamAnswer('Rain.')
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/refused to copy/i))
  })
})


describe('AiOutputPane — insert at cursor', () => {
  it('hands the whole answer to the editor at its caret', () => {
    const editor = fakeEditor()
    render(<AiOutputPane editorRef={{ current: editor as unknown as SceneProseEditorHandle }} />)

    streamAnswer('Rain on tin roofs.')
    fireEvent.click(screen.getByRole('button', { name: 'Insert at cursor' }))

    expect(editor.insertAtCursor).toHaveBeenCalledWith('Rain on tin roofs.')
    expect(screen.getByRole('status')).toHaveTextContent('Inserted at the cursor.')
  })

  it('is disabled with nothing to insert, or with no editor to insert into', () => {
    const editor = fakeEditor()
    const { unmount } = render(
      <AiOutputPane editorRef={{ current: editor as unknown as SceneProseEditorHandle }} />,
    )
    // Nothing arrived yet: there is nothing to put in the prose.
    expect(screen.getByRole('button', { name: 'Insert at cursor' })).toBeDisabled()
    unmount()

    // A pane used on its own never enables the button, because no editor can receive the text.
    streamAnswer('Rain.')
    render(<AiOutputPane />)
    expect(screen.getByRole('button', { name: 'Insert at cursor' })).toBeDisabled()
  })

  it('says so when the editor is not open, rather than throwing', () => {
    // A ref whose editor has unmounted: `current` is null but the prop is still wired.
    render(<AiOutputPane editorRef={{ current: null }} />)

    streamAnswer('Rain.')
    fireEvent.click(screen.getByRole('button', { name: 'Insert at cursor' }))

    expect(screen.getByRole('status')).toHaveTextContent('Open a scene before inserting.')
  })
})

describe('AiOutputPane — save reasoning', () => {
  it('appends the trace to the open scene, keeping the traces saved before it', async () => {
    const { sceneId } = await seedScene()
    render(<AiOutputPane />)
    expect(screen.getByRole('button', { name: 'Save reasoning' })).toBeDisabled()

    streamReasoning('Weigh the light first.')
    fireEvent.click(screen.getByRole('button', { name: 'Save reasoning' }))

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Reasoning saved with this scene.'),
    )
    await expect(getScene(sceneId)).resolves.toMatchObject({
      reasoningLog: ['Weigh the light first.'],
    })

    // A second ask of the same scene starts a new stream — the buffer restarts empty — and the
    // first trace is kept: the log is a history, not a slot.
    act(() => useAiStore.getState().startStream('deepseek-v4-pro', new AbortController()))
    streamReasoning('Try the harbour instead.')
    fireEvent.click(screen.getByRole('button', { name: 'Save reasoning' }))

    await waitFor(async () =>
      expect((await getScene(sceneId))?.reasoningLog).toHaveLength(2),
    )
    await expect(getScene(sceneId)).resolves.toMatchObject({
      reasoningLog: ['Weigh the light first.', 'Try the harbour instead.'],
    })
  })

  it('needs a scene: with nothing open it stays disabled and writes nothing', async () => {
    render(<AiOutputPane />)
    streamReasoning('A thought with nowhere to go.')

    expect(screen.getByRole('button', { name: 'Save reasoning' })).toBeDisabled()
    await expect(db.scenes.count()).resolves.toBe(0)
  })

  it('reports a scene that has gone missing since it was opened', async () => {
    render(<AiOutputPane />)
    // The id points at no row — deleted here or in another tab.
    act(() => useAppStore.getState().setActiveScene('deleted-in-another-tab'))
    streamReasoning('A thought about a deleted scene.')

    fireEvent.click(screen.getByRole('button', { name: 'Save reasoning' }))

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/not in this browser any more/i),
    )
  })
})

