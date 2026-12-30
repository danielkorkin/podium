// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import type { JSX } from 'react'
import { afterEach, expect, it } from 'vitest'
import { AppSheet } from '@/app/AppSheet'
import { useReturnFocus } from './use-return-focus'

afterEach(cleanup)

function Palette(): JSX.Element {
  useReturnFocus()
  return (
    <div role="dialog">
      {/* biome-ignore lint/a11y/noAutofocus: the palette's field does this, and it is the case under test */}
      <input aria-label="Search" autoFocus />
    </div>
  )
}

function Screen({ open }: { open: 'none' | 'palette' | 'sheet' }): JSX.Element {
  return (
    <>
      <button type="button">Task</button>
      <button type="button">Other</button>
      {open === 'palette' && <Palette />}
      {open === 'sheet' && (
        <AppSheet label="Settings" title="Settings" onClose={() => {}}>
          <input aria-label="Name" />
        </AppSheet>
      )}
    </>
  )
}

const task = () => screen.getByRole('button', { name: 'Task' })

it('gives focus back to where it was, though a field inside took it on opening', () => {
  const view = render(<Screen open="none" />)
  task().focus()
  view.rerender(<Screen open="palette" />)
  expect(document.activeElement).toBe(screen.getByLabelText('Search'))
  view.rerender(<Screen open="none" />)
  expect(document.activeElement).toBe(task())
})

it('a sheet opened from the palette goes back to where the palette was opened', () => {
  const view = render(<Screen open="none" />)
  task().focus()
  view.rerender(<Screen open="palette" />)
  view.rerender(<Screen open="sheet" />)
  expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Settings' }))
  view.rerender(<Screen open="none" />)
  expect(document.activeElement).toBe(task())
})

it('leaves focus where a command put it', () => {
  const view = render(<Screen open="none" />)
  task().focus()
  view.rerender(<Screen open="palette" />)
  const other = screen.getByRole('button', { name: 'Other' })
  other.focus()
  view.rerender(<Screen open="none" />)
  expect(document.activeElement).toBe(other)
})
