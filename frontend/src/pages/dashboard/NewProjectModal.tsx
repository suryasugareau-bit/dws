/**
 * The "New Project" dialog.
 *
 * Deliberately a plain `div`-backed dialog rather than `<dialog>`: `showModal()` is still
 * uneven in test environments (jsdom ships the element without the method), and the two
 * behaviours that actually matter — Escape closes, a backdrop click closes — are three
 * lines each here and testable.
 *
 * Two rules it does not break:
 *
 *  - **It writes through the repository, never the table.** `createProject()` stamps the
 *    id and the timestamps and normalizes a blank blurb; the modal supplies only what the
 *    writer typed, which is the contract in `data/repositories/projects.repo.ts`.
 *  - **A failed save keeps the dialog open** with the text still in it and the reason on
 *    screen. Closing on failure would throw away the title the writer just typed.
 */
import { useEffect, useId, useState, type FormEvent } from 'react'

import { createProject } from '@/data/repositories/projects.repo'
import type { Project } from '@/data/types'

export interface NewProjectModalProps {
  /** Visible and mounted while `true`; renders nothing when `false`. */
  open: boolean
  /** Closes the dialog: Cancel, Escape, a backdrop click, or a completed create. */
  onClose: () => void
  /** The saved record, handed over just before `onClose()` so the caller can select it. */
  onCreated?: (project: Project) => void
}

/** Props for the inner dialog, which only ever exists in the open state. */
interface NewProjectDialogProps {
  onClose: () => void
  onCreated?: (project: Project) => void
}

export function NewProjectModal({ open, onClose, onCreated }: NewProjectModalProps) {
  // Mounted only while open, and that mount *is* the reset: unmounting throws the previous
  // draft away, so a half-typed title from a cancelled attempt cannot become the next
  // book's name — with no "clear the fields" effect and none of its cascading renders.
  if (!open) return null

  return <NewProjectDialog onClose={onClose} onCreated={onCreated} />
}

function NewProjectDialog({ onClose, onCreated }: NewProjectDialogProps) {
  const headingId = useId()
  const titleId = useId()
  const descriptionId = useId()

  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Escape closes, anywhere in the dialog — a keyboard user should not have to find the
  // Cancel button. Bound to the document because focus may sit in either text field.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    // `required` on the input is the browser's guard; this is the one that also holds in
    // jsdom, and it keeps a blank title from becoming "Untitled project" by accident.
    if (title.trim() === '' || isSaving) return

    setIsSaving(true)
    setError(null)

    try {
      const project = await createProject({ title, description })
      onCreated?.(project)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setIsSaving(false)
    }
  }

  return (
    <div
      className="modal-backdrop"
      // A click that starts and ends on the backdrop itself closes; a click inside the
      // panel must not, which is what the target check distinguishes.
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby={headingId}>
        <h2 className="modal__heading" id={headingId}>
          New project
        </h2>

        <form className="modal__form" onSubmit={handleSubmit}>
          <div className="modal__field">
            <label htmlFor={titleId}>Title</label>
            <input
              id={titleId}
              name="title"
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Tidewater"
              autoFocus
              required
              disabled={isSaving}
            />
          </div>

          <div className="modal__field">
            <label htmlFor={descriptionId}>Description</label>
            <textarea
              id={descriptionId}
              name="description"
              rows={3}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="One line about the book — optional."
              disabled={isSaving}
            />
          </div>

          {error !== null && (
            <p className="modal__error" role="alert">
              Could not create the project: {error}
            </p>
          )}

          <div className="modal__actions">
            <button type="button" onClick={onClose} disabled={isSaving}>
              Cancel
            </button>
            <button type="submit" disabled={isSaving}>
              {isSaving ? 'Creating…' : 'Create project'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}
