// The dialog is stateless, so every test renders it fresh: a callback left over from an earlier
// case could make the next "was it called?" assertion pass for the wrong reason.
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { ConfirmDialog } from '../ConfirmDialog'

/** A dialog with the AI bar's copy, which is what the app actually mounts. */
function renderDialog(overrides: Partial<Parameters<typeof ConfirmDialog>[0]> = {}) {
  const onConfirm = vi.fn()
  const onCancel = vi.fn()

  render(
    <ConfirmDialog
      open
      heading="Switch models?"
      message="Switching models will abort the current response. Continue?"
      confirmLabel="Switch model"
      onConfirm={onConfirm}
      onCancel={onCancel}
      {...overrides}
    />,
  )

  return { onConfirm, onCancel }
}

describe('ConfirmDialog', () => {
  it('names itself with the heading and describes itself with the question', () => {
    renderDialog()

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveAccessibleName('Switch models?')
    expect(dialog).toHaveAccessibleDescription('Switching models will abort the current response. Continue?')
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    // The question is visible text, not only an accessible description.
    expect(screen.getByText('Switching models will abort the current response. Continue?')).toBeInTheDocument()
  })

  it('renders nothing at all when closed', () => {
    renderDialog({ open: false })

    // Not merely hidden: an unmounted dialog cannot hold focus or be tabbed into.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('reports which button was pressed', () => {
    const { onConfirm, onCancel } = renderDialog()

    fireEvent.click(screen.getByRole('button', { name: 'Switch model' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onCancel).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('focuses Cancel, because the focused button wins Enter', () => {
    renderDialog()

    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
  })

  it('takes a custom cancel label', () => {
    renderDialog({ cancelLabel: 'Keep writing' })

    expect(screen.getByRole('button', { name: 'Keep writing' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
  })

  it('cancels on Escape', () => {
    const { onConfirm, onCancel } = renderDialog()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('cancels on a backdrop click but not on a click inside the dialog', () => {
    const { onCancel } = renderDialog()

    fireEvent.click(screen.getByRole('dialog'))
    expect(onCancel).not.toHaveBeenCalled()

    // The backdrop is the dialog's parent: a click that lands on it is a dismissal.
    const backdrop = screen.getByRole('dialog').parentElement
    expect(backdrop).not.toBeNull()
    fireEvent.click(backdrop as HTMLElement)
    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})
