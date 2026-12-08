// Exercised against the **real** `db` (fake-indexeddb in jsdom): the point of this component is
// that the store, the live query, the autosave and the repository agree, which a stub would hide.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { db } from '@/data/db'
import { createChapter } from '@/data/repositories/chapters.repo'
import { createProject } from '@/data/repositories/projects.repo'
import { createScene } from '@/data/repositories/scenes.repo'
import { useAppStore } from '@/store/useAppStore'

import { SceneProseEditor, type SceneProseEditorHandle } from '../SceneProseEditor'

/** The 800 ms debounce plus a slow machine's IndexedDB, with room to spare. */
const AUTOSAVE_TIMEOUT = 4000

/** A book with one chapter and one scene — the editor opens the scene it is told to. */
async function seedScene(content = 'Rain on tin roofs') {
  const project = await createProject({ title: 'Tidewater' })
  const chapter = await createChapter({ projectId: project.id, title: 'Act one' })
  const scene = await createScene({
    projectId: project.id,
    chapterId: chapter.id,
    title: 'The alley',
    content,
  })

  return { project, chapter, scene }
}

/**
 * Mounts the editor with a handle and waits for the textarea the live query unlocks.
 *
 * The cast is deliberate: `HTMLTextAreaElement.value` and `.selectionStart` are what these
 * tests are about, and `getByRole` hands back an `HTMLElement`.
 */
async function renderEditor() {
  const handle = createRef<SceneProseEditorHandle>()
  render(<SceneProseEditor ref={handle} />)

  const textarea = await screen.findByRole('textbox', { name: /prose for/i })
  return { handle, textarea: textarea as HTMLTextAreaElement }
}

/** The stored row — what actually reached IndexedDB, as opposed to what is on screen. */
function stored(id: string) {
  return db.scenes.get(id)
}

beforeEach(async () => {
  await db.projects.clear()
  await db.chapters.clear()
  await db.scenes.clear()
  useAppStore.getState().clearActiveContext()
})

afterEach(async () => {
  // Unmount before clearing: a body's unmount flush must not race the table clear.
  cleanup()
  await db.projects.clear()
  await db.chapters.clear()
  await db.scenes.clear()
  useAppStore.getState().clearActiveContext()
})

describe('SceneProseEditor — opening a scene', () => {
  it('shows the stored prose, the scene title and its word count', async () => {
    const { scene } = await seedScene()
    useAppStore.getState().setActiveScene(scene.id)

    const { textarea } = await renderEditor()

    expect(textarea.value).toBe('Rain on tin roofs')
    expect(screen.getByRole('heading', { name: 'The alley' })).toBeInTheDocument()
    expect(screen.getByText('4 words')).toBeInTheDocument()
  })

  it('counts words as the writer types, without waiting for a save', async () => {
    const { scene } = await seedScene('Rain on tin roofs')
    useAppStore.getState().setActiveScene(scene.id)

    const { textarea } = await renderEditor()
    fireEvent.change(textarea, { target: { value: 'Rain on tin roofs at night' } })

    expect(screen.getByText('6 words')).toBeInTheDocument()
  })

  it('says a scene is not open rather than showing an empty editor', async () => {
    render(<SceneProseEditor />)

    expect(
      screen.getByText('No scene is open. Choose one from the outline.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('says so when the open scene is no longer in this browser', async () => {
    useAppStore.getState().setActiveScene('deleted-in-another-tab')

    render(<SceneProseEditor />)

    expect(
      await screen.findByText('That scene is not in this browser any more.'),
    ).toBeInTheDocument()
  })

  it('reports a storage failure instead of pretending the scene is empty', async () => {
    const { scene } = await seedScene()
    useAppStore.getState().setActiveScene(scene.id)
    // A closed database is the cheapest stand-in for "storage refused the read".
    db.close()

    render(<SceneProseEditor />)

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be opened/i)

    await db.open()
  })

describe('SceneProseEditor — autosave', () => {
  it('writes the prose and its word count once the writer stops typing', async () => {
    const { scene } = await seedScene()
    useAppStore.getState().setActiveScene(scene.id)

    const { textarea } = await renderEditor()
    fireEvent.change(textarea, { target: { value: 'Rain on tin roofs at night' } })

    // Awaited, not assumed: the write lands 800 ms after the last keystroke.
    await waitFor(
      async () => {
        const row = await stored(scene.id)
        expect(row?.content).toBe('Rain on tin roofs at night')
        expect(row?.wordCount).toBe(6)
      },
      { timeout: AUTOSAVE_TIMEOUT },
    )

    expect(await screen.findByText('Saved ✓')).toBeInTheDocument()
    // The live query re-ran when the row changed; the caret is still in the text the writer
    // typed, not in a copy of the row.
    expect(textarea.value).toBe('Rain on tin roofs at night')
  })

  it('says nothing about saving until there is something to save', async () => {
    const { scene } = await seedScene()
    useAppStore.getState().setActiveScene(scene.id)

    await renderEditor()

    expect(screen.getByRole('status')).toHaveTextContent('')
  })

  it('keeps an edit made within the debounce and writes it on the way out', async () => {
    const { scene } = await seedScene()
    useAppStore.getState().setActiveScene(scene.id)

    const { textarea } = await renderEditor()
    fireEvent.change(textarea, { target: { value: 'Rain on tin roofs, harder' } })
    // Leave before 800 ms have passed: the unmount flush is what saves this.
    cleanup()

    await waitFor(
      async () => expect((await stored(scene.id))?.content).toBe('Rain on tin roofs, harder'),
      { timeout: AUTOSAVE_TIMEOUT },
    )
  })
})

describe('SceneProseEditor — insertAtCursor', () => {
  it('inserts at the caret and leaves the caret after the new text', async () => {
    const { scene } = await seedScene()
    useAppStore.getState().setActiveScene(scene.id)

    const { handle, textarea } = await renderEditor()
    // Between "Rain" and " on": where an AI continuation would go.
    textarea.setSelectionRange(4, 4)

    act(() => handle.current?.insertAtCursor(' hard'))

    expect(textarea.value).toBe('Rain hard on tin roofs')
    expect(textarea.selectionStart).toBe(9)
    expect(textarea.selectionEnd).toBe(9)
  })

  it('replaces the selection when the writer has one', async () => {
    const { scene } = await seedScene()
    useAppStore.getState().setActiveScene(scene.id)

    const { handle, textarea } = await renderEditor()
    textarea.setSelectionRange(0, 4)

    act(() => handle.current?.insertAtCursor('Snow'))

    expect(textarea.value).toBe('Snow on tin roofs')
    expect(textarea.selectionStart).toBe(4)
  })

  it('autosaves text that arrived through the handle, like any other edit', async () => {
    const { scene } = await seedScene()
    useAppStore.getState().setActiveScene(scene.id)

    const { handle, textarea } = await renderEditor()
    textarea.setSelectionRange(textarea.value.length, textarea.value.length)

    act(() => handle.current?.insertAtCursor(' at night'))

    await waitFor(
      async () => expect((await stored(scene.id))?.content).toBe('Rain on tin roofs at night'),
      { timeout: AUTOSAVE_TIMEOUT },
    )
    expect(screen.getByText('6 words')).toBeInTheDocument()
  })
})

describe('SceneProseEditor — switching scenes', () => {
  it('opens the new scene and keeps the edit made in the one it left', async () => {
    const { scene: alley, chapter } = await seedScene()
    const harbour = await createScene({
      projectId: alley.projectId,
      chapterId: chapter.id,
      title: 'Harbour',
      content: 'Harbour lights',
    })
    useAppStore.getState().setActiveScene(alley.id)

    const { textarea } = await renderEditor()
    fireEvent.change(textarea, { target: { value: 'Rain on tin roofs, harder' } })

    act(() => useAppStore.getState().setActiveScene(harbour.id))

    const next = (await screen.findByRole('textbox', {
      name: 'Prose for Harbour',
    })) as HTMLTextAreaElement
    expect(next.value).toBe('Harbour lights')

    // The body that was unmounted flushed its pending edit, so nothing typed was lost.
    await waitFor(
      async () => expect((await stored(alley.id))?.content).toBe('Rain on tin roofs, harder'),
      { timeout: AUTOSAVE_TIMEOUT },
    )
  })
})

})
