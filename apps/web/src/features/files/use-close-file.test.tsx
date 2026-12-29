import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '@/lib/hooks/use-confirm'
import { useCloseFile } from './use-close-file'

function Close({ dirty, onClose }: { dirty: boolean; onClose: () => void }) {
  return (
    <button type="button" onClick={useCloseFile(dirty, onClose)}>
      Close file
    </button>
  )
}
const draw = (dirty: boolean) => {
  const onClose = vi.fn()
  render(
    <ConfirmProvider>
      <Close dirty={dirty} onClose={onClose} />
    </ConfirmProvider>,
  )
  fireEvent.click(screen.getByText('Close file'))
  return onClose
}
afterEach(cleanup)

it('closes a saved file at once', () => {
  expect(draw(false)).toHaveBeenCalledTimes(1)
})

it('asks before losing edits, and closes only on yes', async () => {
  const onClose = draw(true)
  fireEvent.click(await screen.findByRole('button', { name: 'Keep editing' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Keep editing' })).toBeNull())
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Close file'))
  fireEvent.click(await screen.findByRole('button', { name: 'Close without saving' }))
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
})
