/**
 * A one-field dialog: "give me a title".
 *
 * The requirement says "prompts for title", and this is that prompt — a real dialog rather
 * than `window.prompt()` for three reasons: `window.prompt` is unimplemented in jsdom (so
 * it cannot be tested), it is blocked in a sandboxed/embedded context, and it cannot show
 * the writer *why* a save failed. This keeps the New Project dialog's behaviour: Escape and
 * a backdrop click both cancel, a blank value is refused, and a rejected save leaves the
 * text on screen with the reason under it.
 *
 * It collects **only a string**. Creating a chapter and creating a scene are different
 * writes against different repositories, so the caller owns the submission; this component
 * just awaits it and reports the failure. (The backdrop/Escape lines are duplicated from
 * `pages/dashboard/NewProjectModal.tsx` on purpose — a shared shell is worth extracting when
 * a third dialog needs it, not before.)
 */
import { useEffect, useId, useState, type FormEvent } from 'react'

export interface PromptDialogProps {
  open: boolean
  /** Dialog heading and accessible name: "New chapter", "New scene". */
  heading: string
  /** Field label. */
  label: string
  placeholder?: string
  submitLabel: string
  /** Resolved promise closes the dialog; a rejection is shown and the dialog stays open. */
  onSubmit: (value: string) => Promise<void> | void
  onClose: () => void
}

/** Props for the inner dialog, which only ever exists in the open state. */
type PromptDialogBodyProps = Omit<PromptDialogProps, 'open'>

export function PromptDialog({ open, ...body }: PromptDialogProps) {
  // Mounted only while open, so the field is blank every time without a reset effect.
  if (!open) return null

  return <PromptDialogBody {...body} />
}

function PromptDialogBody({ heading, label, placeholder, submitLabel, onSubmit, onClose }: PromptDialogBodyProps) {
  const headingId = useId()
  const fieldId = useId()

  const [value, setValue] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const trimmed = value.trim()
    // A title that is only whitespace is not a title; the repositories would substitute a
    // placeholder, and the writer would get a row they did not name.
    if (trimmed === '' || isSaving) return

    setIsSaving(true)
    setError(null)

    try {
      await onSubmit(trimmed)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setIsSaving(false)
    }
  }

  return (
    <div
      className="modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby={headingId}>
        <h2 className="modal__heading" id={headingId}>
          {heading}
        </h2>

        <form className="modal__form" onSubmit={handleSubmit}>
          <div className="modal__field">
            <label htmlFor={fieldId}>{label}</label>
            <input
              id={fieldId}
              name="title"
              type="text"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              placeholder={placeholder}
              autoFocus
              required
              disabled={isSaving}
            />
          </div>

          {error !== null && (
            <p className="modal__error" role="alert">
              Could not save: {error}
            </p>
          )}

          <div className="modal__actions">
            <button type="button" onClick={onClose} disabled={isSaving}>
              Cancel
            </button>
            <button type="submit" disabled={isSaving}>
              {isSaving ? 'Saving…' : submitLabel}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}
