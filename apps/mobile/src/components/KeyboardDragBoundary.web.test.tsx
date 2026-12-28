import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createPortal } from 'react-dom'
import { afterEach, expect, it } from 'vitest'
import { DRAG_DISMISS_MODE, KeyboardDragBoundary } from './KeyboardDragBoundary.web'

afterEach(cleanup)

it('closes the keyboard for a finger on the list, never for scrolling, the field or a sheet', () => {
  render(
    <KeyboardDragBoundary>
      <div data-testid="list">
        <input aria-label="Labels" />
        {createPortal(<div data-testid="sheet" />, document.body)}
      </div>
    </KeyboardDragBoundary>,
  )
  const field = screen.getByLabelText('Labels')
  field.focus()

  expect(DRAG_DISMISS_MODE).toBe('none')
  fireEvent.scroll(screen.getByTestId('list'))
  fireEvent.touchMove(field)
  fireEvent.touchMove(screen.getByTestId('sheet'))
  expect(document.activeElement).toBe(field)

  fireEvent.touchMove(screen.getByTestId('list'))
  expect(document.activeElement).not.toBe(field)
})
