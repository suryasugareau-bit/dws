// The dialog's own contract, independent of the dashboard that hosts it: when it renders,
// what it hands back, and in which order. The page tests cover the writing itself.
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { db } from '@/data/db'
import type { Project } from '@/data/types'

import { NewProjectModal } from '../NewProjectModal'

beforeEach(async () => {
  await db.projects.clear()
})

afterEach(async () => {
  await db.projects.clear()
})

describe('NewProjectModal', () => {
  it('renders nothing while closed', () => {
    render(<NewProjectModal open={false} onClose={vi.fn()} />)

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByLabelText('Title')).toBeNull()
  })

  it('reports the saved record, then closes', async () => {
    const calls: string[] = []
    const created: Project[] = []

    render(
      <NewProjectModal
        open
        onClose={() => calls.push('close')}
        onCreated={(project) => {
          calls.push('created')
          created.push(project)
        }}
      />,
    )

    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Tidewater' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }))

    // `onCreated` first, so a caller can select the project before the dialog disappears.
    await vi.waitFor(() => expect(calls).toEqual(['created', 'close']))
    expect(created[0]).toMatchObject({ title: 'Tidewater', description: '' })
    // The record handed over is the stored one: the repository, not the form, made the id.
    expect(created[0].id).toMatch(/^[0-9a-f-]{36}$/i)
    await expect(db.projects.get(created[0].id)).resolves.toMatchObject({ title: 'Tidewater' })
  })

  it('needs no onCreated callback to save', async () => {
    render(<NewProjectModal open onClose={vi.fn()} />)

    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Quiet' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }))

    await vi.waitFor(async () => expect(await db.projects.count()).toBe(1))
  })

  it('keeps the typed title when the save fails', async () => {
    // A closed database is the cheapest stand-in for "storage refused the write"; the modal
    // must not pretend the project exists, and must not eat what the writer typed.
    db.close()

    render(<NewProjectModal open onClose={vi.fn()} />)

    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Not lost' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not create the project/)
    expect(screen.getByLabelText('Title')).toHaveValue('Not lost')
    expect(screen.getByRole('button', { name: 'Create project' })).toBeEnabled()

    await db.open()
  })
})
