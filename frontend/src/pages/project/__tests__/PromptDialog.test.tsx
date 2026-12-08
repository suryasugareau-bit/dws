// The prompt dialog's own contract, independent of the outline that hosts it: when it
// renders, what it hands to the caller, and what it refuses to hand over.
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { PromptDialog } from '../PromptDialog'

/** The dialog, by its accessible name. */
function dialog() {
  return screen.getByRole('dialog')
}

/** `fireEvent.submit` bypasses the browser's `required` check and hits the guard itself. */
function submitForm() {
  const form = dialog().querySelector('form')
  if (form === null) throw new Error('dialog has no form')
  fireEvent.submit(form)
}

describe('PromptDialog', () => {
  it('renders nothing while closed', () => {
    render(
      <PromptDialog
        open={false}
        heading="New chapter"
        label="Chapter title"
        submitLabel="Create chapter"
        onSubmit={vi.fn()}
        onClose={vi.fn()}
      />,
    )

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByLabelText('Chapter title')).toBeNull()
  })

  it('hands over the trimmed title, then closes', async () => {
    const onSubmit = vi.fn()
    const onClose = vi.fn()

    render(
      <PromptDialog
        open
        heading="New chapter"
        label="Chapter title"
        submitLabel="Create chapter"
        onSubmit={onSubmit}
        onClose={onClose}
      />,
    )

    fireEvent.change(screen.getByLabelText('Chapter title'), {
      target: { value: '  Act three  ' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Create chapter' }))

    await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(onSubmit).toHaveBeenCalledWith('Act three')
  })

  it('refuses a title that is only whitespace', () => {
    const onSubmit = vi.fn()
    const onClose = vi.fn()

    render(
      <PromptDialog
        open
        heading="New scene"
        label="Scene title"
        submitLabel="Create scene"
        onSubmit={onSubmit}
        onClose={onClose}
      />,
    )

    fireEvent.change(screen.getByLabelText('Scene title'), { target: { value: '   ' } })
    submitForm()

    expect(onSubmit).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('keeps the typed title and shows the reason when the save fails', async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error('storage is full'))
    const onClose = vi.fn()

    render(
      <PromptDialog
        open
        heading="New chapter"
        label="Chapter title"
        submitLabel="Create chapter"
        onSubmit={onSubmit}
        onClose={onClose}
      />,
    )

    fireEvent.change(screen.getByLabelText('Chapter title'), { target: { value: 'Not lost' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create chapter' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not save: storage is full',
    )
    expect(screen.getByLabelText('Chapter title')).toHaveValue('Not lost')
    expect(screen.getByRole('button', { name: 'Create chapter' })).toBeEnabled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('cancels on Escape, on Cancel and on a backdrop click', () => {
    const onSubmit = vi.fn()
    const onClose = vi.fn()

    const { rerender } = render(
      <PromptDialog
        open
        heading="New chapter"
        label="Chapter title"
        submitLabel="Create chapter"
        onSubmit={onSubmit}
        onClose={onClose}
      />,
    )

    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    // The backdrop is the dialog's parent; a click on it (not on the panel) closes.
    fireEvent.click(dialog().parentElement as HTMLElement)

    expect(onClose).toHaveBeenCalledTimes(3)
    expect(onSubmit).not.toHaveBeenCalled()

    // And a click inside the panel is not a dismissal.
    rerender(
      <PromptDialog
        open
        heading="New chapter"
        label="Chapter title"
        submitLabel="Create chapter"
        onSubmit={onSubmit}
        onClose={onClose}
      />,
    )
    fireEvent.click(dialog())
    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it('starts empty again after being reopened', () => {
    const props = {
      heading: 'New chapter',
      label: 'Chapter title',
      submitLabel: 'Create chapter',
      onSubmit: vi.fn(),
      onClose: vi.fn(),
    }

    const { rerender } = render(<PromptDialog open {...props} />)
    fireEvent.change(screen.getByLabelText('Chapter title'), { target: { value: 'Left over' } })

    rerender(<PromptDialog open={false} {...props} />)
    rerender(<PromptDialog open {...props} />)

    expect(screen.getByLabelText('Chapter title')).toHaveValue('')
  })
})
