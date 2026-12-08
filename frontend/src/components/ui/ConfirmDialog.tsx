/**
 * A yes/no dialog: one sentence, two buttons.
 *
 * The third dialog in DWS, so the shared shell is worth extracting now (the note in
 * `pages/project/PromptDialog.tsx` says as much). It reuses the `.modal-backdrop` / `.modal`
 * CSS that the New Project dialog and the title prompt already ship, and the same rules:
 * mounted only while open — so there is no "reset the fields" effect to get wrong — Escape
 * and a backdrop click both cancel, and a click *inside* the dialog does not.
 *
 * **Cancel is the focused button.** Every caller so far puts a destructive or
 * hard-to-undo action behind Confirm (aborting a stream, deleting a row), and the
 * keyboard-safe default for those is "no".
 *
 * The caller owns the effect: this component answers "did they confirm?" and nothing else,
 * so it can never half-perform an action or need a loading state it does not understand.
 */
import { useEffect, useId } from 'react'

export interface ConfirmDialogProps {
  open: boolean
  /** Heading and accessible name: "Switch models?". */
  heading: string
  /** The question itself, in the writer's terms — shown under the heading. */
  message: string
  confirmLabel: string
  /** Defaults to `Cancel`. */
  cancelLabel?: string
  /** `Confirm` was chosen. Close the dialog yourself (usually `setOpen(false)`). */
  onConfirm: () => void
  /** `Cancel`, Escape, or a backdrop click. */
  onCancel: () => void
}

type ConfirmDialogBodyProps = Omit<ConfirmDialogProps, 'open'>

export function ConfirmDialog({ open, ...body }: ConfirmDialogProps) {
  if (!open) return null

  return <ConfirmDialogBody {...body} />
}

function ConfirmDialogBody({
  heading,
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  onConfirm,
  onCancel,
}: ConfirmDialogBodyProps) {
  const headingId = useId()
  const messageId = useId()

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onCancel()
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onCancel])

  return (
    <div
      className="modal-backdrop"
      onClick={(event) => {
        // Only the backdrop itself: a click that bubbled up from the dialog is not a dismissal.
        if (event.target === event.currentTarget) onCancel()
      }}
    >
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={messageId}
      >
        <h2 className="modal__heading" id={headingId}>
          {heading}
        </h2>

        <p className="modal__message" id={messageId}>
          {message}
        </p>

        <div className="modal__actions">
          {/* Focused: the safe answer for every caller this exists for. */}
          <button type="button" onClick={onCancel} autoFocus>
            {cancelLabel}
          </button>
          <button type="button" className="modal__confirm" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </section>
    </div>
  )
}
