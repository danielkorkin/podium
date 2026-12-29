import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ContextMenu, type ContextMenuAnchor, contextMenuAnchor } from './context-menu'
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from './dropdown-menu'
import { IconButton } from './icon-button'
import { ListRow } from './list-row'
import { SegmentedControl } from './segmented'
import { ErrorState, InlineError, Notice } from './states'

afterEach(cleanup)

function MenuHost({ onPick }: { onPick: (what: string) => void }) {
  const [anchor, setAnchor] = useState<ContextMenuAnchor | null>(null)
  return (
    <>
      <button
        type="button"
        onContextMenu={(event) => {
          event.preventDefault()
          setAnchor(contextMenuAnchor(event))
        }}
      >
        Row
      </button>
      {anchor && (
        <ContextMenu anchor={anchor} onClose={() => setAnchor(null)} label="Row actions">
          <DropdownMenuItem onClick={() => onPick('rename')}>Rename</DropdownMenuItem>
          <DropdownMenuItem
            disabled
            description="The agent is mid-turn"
            onClick={() => onPick('hand off')}
          >
            Hand off
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Snooze</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem onClick={() => onPick('hour')}>For 1 hour</DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </ContextMenu>
      )}
    </>
  )
}

async function openMenu(onPick = vi.fn()) {
  const user = userEvent.setup()
  render(<MenuHost onPick={onPick} />)
  const row = screen.getByRole('button', { name: 'Row' })
  row.focus()
  fireEvent.contextMenu(row, { clientX: 40, clientY: 30 })
  const menu = await screen.findByRole('menu', { name: 'Row actions' })
  await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true))
  return { user, row, menu, onPick }
}

describe('ContextMenu', () => {
  it('is worked by keyboard and gives focus back on Escape', async () => {
    const { user, row } = await openMenu()
    await user.keyboard('{ArrowDown}')
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Rename' })),
    )
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(row))
  })

  it('runs a row once and closes', async () => {
    const { user, onPick } = await openMenu()
    await user.keyboard('{ArrowDown}{Enter}')
    expect(onPick.mock.calls).toEqual([['rename']])
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  })

  it('shows why a row is unavailable and does not run it', async () => {
    const { user, onPick } = await openMenu()
    const row = screen.getByRole('menuitem', { name: /Hand off/ })
    expect(row.getAttribute('aria-disabled')).toBe('true')
    expect(row.textContent).toContain('The agent is mid-turn')
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    expect(onPick).not.toHaveBeenCalled()
  })

  it('keeps the menu open under its submenu', async () => {
    const { user, onPick } = await openMenu()
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowRight}')
    const inner = await screen.findByRole('menuitem', { name: 'For 1 hour' })
    expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(inner))
    await user.keyboard('{Enter}')
    expect(onPick.mock.calls).toEqual([['hour']])
  })

  it('closes when the page behind it scrolls', async () => {
    await openMenu()
    fireEvent.scroll(document)
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  })

  it('hangs from the element when the keyboard gives no position', () => {
    const onAnchor = vi.fn()
    render(
      <button type="button" onContextMenu={(event) => onAnchor(contextMenuAnchor(event))}>
        Row
      </button>,
    )
    const row = screen.getByRole('button')
    row.getBoundingClientRect = () => new DOMRect(100, 50, 80, 24)
    fireEvent.contextMenu(row, { clientX: 0, clientY: 0 })
    expect(onAnchor).toHaveBeenCalledWith({ x: 108, y: 74 })
  })
})

describe('IconButton', () => {
  it('has a name, announces its shortcut and hints on keyboard focus', async () => {
    const user = userEvent.setup()
    render(
      <IconButton label="Search" shortcut="esc">
        <svg />
      </IconButton>,
    )
    const button = screen.getByRole('button', { name: 'Search' })
    expect(button.getAttribute('aria-keyshortcuts')).toBe('Escape')
    expect(button.hasAttribute('title')).toBe(false)
    await user.tab()
    await waitFor(() =>
      expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toBe(
        'SearchEsc',
      ),
    )
  })
})

describe('SegmentedControl', () => {
  it('always keeps one choice', async () => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()
    render(
      <SegmentedControl
        label="View"
        value="board"
        onValueChange={onValueChange}
        options={[
          { value: 'board', label: 'Board' },
          { value: 'list', label: 'List' },
        ]}
      />,
    )
    const board = screen.getByRole('button', { name: 'Board' })
    expect(board.getAttribute('aria-pressed')).toBe('true')
    await user.click(board)
    expect(onValueChange).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'List' }))
    expect(onValueChange.mock.calls).toEqual([['list']])
  })
})

describe('ListRow', () => {
  it('keeps its actions apart from opening the row', async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    const onPin = vi.fn()
    render(
      <ListRow
        title="Fix checkout"
        onClick={onOpen}
        actions={
          <IconButton label="Pin" onClick={onPin}>
            <svg />
          </IconButton>
        }
      />,
    )
    await user.click(screen.getByRole('button', { name: 'Pin' }))
    expect(onPin).toHaveBeenCalledTimes(1)
    expect(onOpen).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: /Fix checkout/ }))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })
})

describe('Error and notice states', () => {
  it('offers a retry that cannot be pressed twice', async () => {
    const user = userEvent.setup()
    const onRetry = vi.fn()
    const { rerender } = render(<InlineError onRetry={onRetry}>Couldn't save.</InlineError>)
    expect(screen.getByRole('alert').textContent).toContain("Couldn't save.")
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    rerender(
      <InlineError retrying onRetry={onRetry}>
        Couldn't save.
      </InlineError>,
    )
    expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true)
  })

  it('interrupts only for an error', () => {
    render(
      <>
        <Notice tone="offline" title="You're offline" />
        <ErrorState title="Couldn't load" />
      </>,
    )
    expect(screen.getByRole('status').textContent).toContain("You're offline")
    expect(screen.getByRole('alert').textContent).toContain("Couldn't load")
  })
})
