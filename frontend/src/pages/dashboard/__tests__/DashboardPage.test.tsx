// Exercised against the **real** `db` (fake-indexeddb in jsdom), not an injected database:
// the point of these tests is that `useLiveQuery` + the repository + IndexedDB behave
// together, which a stub would hide. Tables are cleared around every test.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { db } from '@/data/db'
import { createProject } from '@/data/repositories/projects.repo'
import { useAppStore } from '@/store/useAppStore'

import { DashboardPage } from '../DashboardPage'

/**
 * Route stand-in for the workspace, so navigation can be asserted without the editor.
 *
 * Waits for the first `useLiveQuery` answer (the "Opening your library…" status leaves the
 * DOM once it lands) so no React update can arrive after a test's last assertion — that is
 * what produces React's "not wrapped in act(...)" warnings.
 */
async function renderDashboard() {
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/project/:projectId" element={<p>workspace for</p>} />
      </Routes>
    </MemoryRouter>,
  )

  await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
}

beforeEach(async () => {
  await db.projects.clear()
  useAppStore.getState().clearActiveContext()
})

afterEach(async () => {
  // Unmount *before* clearing: this file's `afterEach` runs ahead of Testing Library's
  // automatic cleanup, and a live query firing into a still-mounted page outside `act()`
  // is what React warns about.
  cleanup()
  await db.projects.clear()
  useAppStore.getState().clearActiveContext()
})

describe('DashboardPage — empty library', () => {
  it('invites the first novel when nothing exists', async () => {
    await renderDashboard()

    expect(await screen.findByText('No projects yet. Create your first novel!')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ New Project' })).toBeInTheDocument()
    expect(screen.queryByRole('list')).toBeNull()
  })
})

describe('DashboardPage — the grid', () => {
  it('shows the title, the description and a machine-readable last-updated date', async () => {
    const project = await createProject({ title: 'Tidewater', description: 'A flooded city.' })

    await renderDashboard()

    const card = (await screen.findByRole('heading', { name: 'Tidewater' })).closest('article')
    expect(card).not.toBeNull()
    expect(within(card as HTMLElement).getByText('A flooded city.')).toBeInTheDocument()

    // The visible text is locale-formatted (timezone-dependent, so not asserted); the
    // `dateTime` attribute is the ISO instant and is what a test can pin exactly.
    const time = (card as HTMLElement).querySelector('time')
    expect(time).not.toBeNull()
    expect(time).toHaveAttribute('dateTime', new Date(project.updatedAt).toISOString())
    expect(within(card as HTMLElement).getByText(/Last updated/)).toBeInTheDocument()
  })

  it('keeps a constant card shape when the blurb is empty', async () => {
    await createProject({ title: 'Untold' })

    await renderDashboard()

    expect(await screen.findByText('No description yet.')).toBeInTheDocument()
  })

  it('lists the most recently updated book first', async () => {
    const older = await createProject({ title: 'Older' })
    const newer = await createProject({ title: 'Newer' })
    // Pinned timestamps rather than sleeps: creation can land in the same millisecond.
    await db.projects.update(older.id, { updatedAt: 1_000 })
    await db.projects.update(newer.id, { updatedAt: 2_000 })

    await renderDashboard()

    const headings = await screen.findAllByRole('heading', { level: 3 })
    expect(headings.map((heading) => heading.textContent)).toEqual(['Newer', 'Older'])
  })

  it('marks the project that is already open', async () => {
    const project = await createProject({ title: 'Tidewater' })
    useAppStore.getState().setActiveProject(project.id)

    await renderDashboard()

    const card = (await screen.findByRole('heading', { name: 'Tidewater' })).closest('article')
    expect(card).toHaveClass('project-card--active')
  })
})

describe('DashboardPage — opening a project', () => {
  it('records the project and navigates to its route', async () => {
    const project = await createProject({ title: 'Tidewater' })

    await renderDashboard()

    fireEvent.click(await screen.findByRole('link', { name: 'Tidewater' }))

    expect(await screen.findByText('workspace for')).toBeInTheDocument()
    expect(useAppStore.getState().activeProjectId).toBe(project.id)
  })
})

describe('DashboardPage — creating a project', () => {
  it('opens the dialog from the header button', async () => {
    await renderDashboard()

    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '+ New Project' }))

    const dialog = screen.getByRole('dialog', { name: 'New project' })
    expect(within(dialog).getByLabelText('Title')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Description')).toBeInTheDocument()
  })

  it('saves the project, closes the dialog and shows the new card without a reload', async () => {
    // Starts empty, so a green result also proves `useLiveQuery` re-ran after the write.
    await renderDashboard()
    expect(await screen.findByText('No projects yet. Create your first novel!')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '+ New Project' }))
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Tidewater' } })
    fireEvent.change(screen.getByLabelText('Description'), {
      target: { value: 'A city under water.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }))

    expect(await screen.findByRole('heading', { name: 'Tidewater' })).toBeInTheDocument()
    expect(screen.getByText('A city under water.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()

    const stored = await db.projects.toArray()
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ title: 'Tidewater', description: 'A city under water.' })
  })

  it('writes nothing when the dialog is cancelled', async () => {
    await renderDashboard()

    fireEvent.click(screen.getByRole('button', { name: '+ New Project' }))
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Discarded' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    await expect(db.projects.count()).resolves.toBe(0)
  })

  it('writes nothing when Escape closes the dialog', async () => {
    await renderDashboard()

    fireEvent.click(screen.getByRole('button', { name: '+ New Project' }))
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Discarded' } })
    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByRole('dialog')).toBeNull()
    await expect(db.projects.count()).resolves.toBe(0)
  })

  it('refuses an empty title instead of inventing "Untitled project"', async () => {
    await renderDashboard()

    fireEvent.click(screen.getByRole('button', { name: '+ New Project' }))
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }))

    // Still open, still empty: the writer sees their own mistake rather than a row they
    // did not name.
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await expect(db.projects.count()).resolves.toBe(0)
  })

  it('starts from a blank form each time it is reopened', async () => {
    await renderDashboard()

    fireEvent.click(screen.getByRole('button', { name: '+ New Project' }))
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Half typed' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    fireEvent.click(screen.getByRole('button', { name: '+ New Project' }))

    expect(screen.getByLabelText('Title')).toHaveValue('')
    expect(screen.getByLabelText('Description')).toHaveValue('')
  })
})

describe('DashboardPage — live updates', () => {
  it('picks up a project written by someone else while the page is open', async () => {
    await renderDashboard()
    expect(await screen.findByText('No projects yet. Create your first novel!')).toBeInTheDocument()

    // What an importer, a second tab or a future sync does: write through the repository
    // without touching the dashboard. `useLiveQuery` must notice.
    await createProject({ title: 'Arrived from elsewhere' })

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Arrived from elsewhere' })).toBeInTheDocument()
    })
  })
})
