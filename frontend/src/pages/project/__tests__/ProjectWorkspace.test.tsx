// Exercised against the **real** `db` (fake-indexeddb in jsdom): the point is that the live
// query, the repositories and the store agree, which a stub would hide. Tables are cleared
// around every test.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { db } from '@/data/db'
import { createChapter } from '@/data/repositories/chapters.repo'
import { createProject } from '@/data/repositories/projects.repo'
import { createScene } from '@/data/repositories/scenes.repo'
import { useAppStore } from '@/store/useAppStore'

import { ProjectWorkspace } from '../ProjectWorkspace'

/**
 * Mounts the workspace on its own route and waits for the first `useLiveQuery` answer, so no
 * React update can land after a test's last assertion (that is what produces `act()`
 * warnings).
 */
async function renderWorkspace(projectId: string) {
  render(
    <MemoryRouter initialEntries={[`/project/${projectId}`]}>
      <Routes>
        <Route path="/project/:projectId" element={<ProjectWorkspace />} />
        <Route path="/" element={<p>Your library</p>} />
      </Routes>
    </MemoryRouter>,
  )

  await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
}

/** A two-chapter book: `Act one` → `The alley` (4 words), `Act two` → `Harbour`. */
async function seedBook() {
  const project = await createProject({ title: 'Tidewater' })
  const actOne = await createChapter({ projectId: project.id, title: 'Act one' })
  const alley = await createScene({
    projectId: project.id,
    chapterId: actOne.id,
    title: 'The alley',
    content: 'Rain on tin roofs',
  })
  const actTwo = await createChapter({ projectId: project.id, title: 'Act two' })
  const harbour = await createScene({
    projectId: project.id,
    chapterId: actTwo.id,
    title: 'Harbour',
  })

  return { project, actOne, alley, actTwo, harbour }
}

/** The outline pane, by its accessible name. */
function sidebar() {
  return screen.getByRole('complementary', { name: 'Outline' })
}

/** The `<li>` that holds one chapter — header, "+ Scene" and its scenes. */
function chapterItem(title: string) {
  const heading = within(sidebar()).getByText(title)
  const item = heading.closest('li')
  if (item === null) throw new Error(`No list item for chapter ${title}`)
  return item
}

beforeEach(async () => {
  await db.projects.clear()
  await db.chapters.clear()
  await db.scenes.clear()
  useAppStore.getState().clearActiveContext()
})

afterEach(async () => {
  // Unmount before clearing: this file's `afterEach` runs ahead of Testing Library's
  // automatic cleanup, and a live query firing into a mounted page outside `act()` warns.
  cleanup()
  await db.projects.clear()
  await db.chapters.clear()
  await db.scenes.clear()
  useAppStore.getState().clearActiveContext()
})

describe('ProjectWorkspace — opening a book', () => {
  it('records the project from the URL as the open one', async () => {
    const { project } = await seedBook()

    await renderWorkspace(project.id)

    expect(useAppStore.getState().activeProjectId).toBe(project.id)
    expect(within(sidebar()).getByRole('heading', { name: 'Tidewater' })).toBeInTheDocument()
  })

  it('drops a selection left over from another book', async () => {
    const { project } = await seedBook()
    // As if `/project/other` had been open: ids that belong to a different tree.
    useAppStore.getState().setActiveProject('another-book')
    useAppStore.getState().setActiveChapter('another-chapter')
    useAppStore.getState().setActiveScene('another-scene')

    await renderWorkspace(project.id)

    const state = useAppStore.getState()
    expect(state.activeProjectId).toBe(project.id)
    expect(state.activeChapterId).toBeNull()
    expect(state.activeSceneId).toBeNull()
  })

  it('says the project is gone, with a way back, when the id matches nothing', async () => {
    await renderWorkspace('deleted-in-another-tab')

    expect(await screen.findByRole('heading', { name: 'Project not found' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to your library' })).toHaveAttribute('href', '/')
  })

  it('reports a storage failure instead of pretending the book is empty', async () => {
    const { project } = await seedBook()
    // A closed database is the cheapest stand-in for "storage refused the read".
    db.close()

    await renderWorkspace(project.id)

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be opened/i)
    expect(screen.queryByText(/No chapters yet/)).toBeNull()

    await db.open()
  })
})

describe('ProjectWorkspace — the outline', () => {
  it('files each scene under its own chapter, with the count from the stored row', async () => {
    const { project } = await seedBook()

    await renderWorkspace(project.id)

    const actOne = chapterItem('Act one')
    // One word count per scene, read from `wordCount` — no content is loaded to show it.
    expect(within(actOne).getByRole('button', { name: 'The alley' })).toBeInTheDocument()
    expect(within(actOne).getByText('4 words')).toBeInTheDocument()
    expect(within(actOne).queryByRole('button', { name: 'Harbour' })).toBeNull()

    const actTwo = chapterItem('Act two')
    expect(within(actTwo).getByRole('button', { name: 'Harbour' })).toBeInTheDocument()
    expect(within(actTwo).getByText('0 words')).toBeInTheDocument()
  })

  it('lists chapters in the order the repository stores them', async () => {
    const { project } = await seedBook()
    await createChapter({ projectId: project.id, title: 'Act three' })

    await renderWorkspace(project.id)

    const titles = within(sidebar())
      .getAllByText(/^Act (one|two|three)$/)
      .map((node) => node.textContent)
    expect(titles).toEqual(['Act one', 'Act two', 'Act three'])
  })

  it('lists a chapter’s scenes in stored order', async () => {
    const { project, actOne } = await seedBook()
    // Appended, so `order` is 1: the outline must follow the column, not the title.
    await createScene({ projectId: project.id, chapterId: actOne.id, title: 'Epilogue' })

    await renderWorkspace(project.id)

    const scenes = within(chapterItem('Act one')).getAllByRole('button', {
      name: /^(The alley|Epilogue)$/,
    })
    expect(scenes.map((button) => button.textContent)).toEqual(['The alley', 'Epilogue'])
  })

  it('invites the first chapter when the book has none', async () => {
    const project = await createProject({ title: 'Blank book' })

    await renderWorkspace(project.id)

    expect(screen.getByText('No chapters yet. Add your first chapter to start.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ Chapter' })).toBeInTheDocument()
  })

  it('says a chapter is empty rather than hiding it', async () => {
    const project = await createProject({ title: 'Fresh' })
    await createChapter({ projectId: project.id, title: 'Act one' })

    await renderWorkspace(project.id)

    expect(within(chapterItem('Act one')).getByText('No scenes in this chapter yet.')).toBeInTheDocument()
  })
})

describe('ProjectWorkspace — opening a scene', () => {
  it('asks for a scene before anything is open', async () => {
    const { project } = await seedBook()

    await renderWorkspace(project.id)

    expect(screen.getByText('Select a scene from the outline to start writing.')).toBeInTheDocument()
    expect(screen.queryByText(/^Editor for:/)).toBeNull()
  })

  it('opens the clicked scene in the store, the editor and the outline', async () => {
    const { project, actOne, alley } = await seedBook()

    await renderWorkspace(project.id)
    fireEvent.click(within(sidebar()).getByRole('button', { name: 'The alley' }))

    expect(useAppStore.getState().activeSceneId).toBe(alley.id)
    // The store models a path, so the scene's chapter is recorded with it.
    expect(useAppStore.getState().activeChapterId).toBe(actOne.id)
    expect(screen.getByText('Editor for: The alley')).toBeInTheDocument()
    expect(within(sidebar()).getByRole('button', { name: 'The alley' })).toHaveAttribute(
      'aria-current',
      'true',
    )
  })

  it('moves the current marker when another scene is opened', async () => {
    const { project, harbour } = await seedBook()

    await renderWorkspace(project.id)
    fireEvent.click(within(sidebar()).getByRole('button', { name: 'The alley' }))
    fireEvent.click(within(sidebar()).getByRole('button', { name: 'Harbour' }))

    expect(useAppStore.getState().activeSceneId).toBe(harbour.id)
    expect(screen.getByText('Editor for: Harbour')).toBeInTheDocument()
    expect(within(sidebar()).getByRole('button', { name: 'The alley' })).not.toHaveAttribute(
      'aria-current',
    )
  })
})

describe('ProjectWorkspace — adding to the outline', () => {
  it('creates a chapter from the sidebar prompt and shows it', async () => {
    const { project } = await seedBook()

    await renderWorkspace(project.id)
    fireEvent.click(screen.getByRole('button', { name: '+ Chapter' }))

    expect(screen.getByRole('dialog', { name: 'New chapter' })).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Chapter title'), { target: { value: 'Act three' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create chapter' }))

    // The dialog closes, then the new chapter arrives through the live query, at the end.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() =>
      expect(
        within(sidebar())
          .getAllByText(/^Act (one|two|three)$/)
          .map((node) => node.textContent),
      ).toEqual(['Act one', 'Act two', 'Act three']),
    )
    await expect(db.chapters.count()).resolves.toBe(3)
  })

  it('creates a scene under the chapter that asked, and opens it', async () => {
    const { project, actOne } = await seedBook()

    await renderWorkspace(project.id)
    fireEvent.click(within(sidebar()).getByRole('button', { name: '+ Scene in Act two' }))

    // The chapter is in the heading, so two similarly named chapters stay distinguishable.
    expect(screen.getByRole('dialog', { name: 'New scene in Act two' })).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Scene title'), { target: { value: 'Low tide' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create scene' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // Awaited, not assumed: the row lands when the live query re-runs.
    const created = await within(sidebar()).findByRole('button', { name: 'Low tide' })
    expect(chapterItem('Act two')).toContainElement(created)
    expect(created).toHaveAttribute('aria-current', 'true')
    // A scene the writer just made is the one they are writing in.
    expect(await screen.findByText('Editor for: Low tide')).toBeInTheDocument()

    const activeChapterId = useAppStore.getState().activeChapterId
    expect(activeChapterId).not.toBe(actOne.id)
    await expect(db.scenes.where('chapterId').equals(activeChapterId as string).count()).resolves.toBe(2)
  })

  it('writes nothing when the prompt is dismissed', async () => {
    const { project } = await seedBook()

    await renderWorkspace(project.id)
    fireEvent.click(screen.getByRole('button', { name: '+ Chapter' }))
    fireEvent.change(screen.getByLabelText('Chapter title'), { target: { value: 'Never mind' } })
    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText('Never mind')).toBeNull()
    await expect(db.chapters.count()).resolves.toBe(2)
  })
})
