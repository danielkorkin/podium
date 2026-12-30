import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { type ComponentProps, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Combobox, ComboboxOption } from './combobox'

afterEach(cleanup)

const NAMES: Record<string, string> = { a: 'Checkout', b: 'Glossary', c: 'Glossary, printed' }

function Host({
  onPick = () => {},
  ...props
}: { onPick?: (id: string) => void } & Partial<ComponentProps<typeof Combobox>>) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [value, setValue] = useState('')
  return (
    <Combobox
      label="Choose a task"
      searchLabel="Search tasks"
      items={Object.keys(NAMES).filter((id) =>
        NAMES[id]?.toLowerCase().includes(query.toLowerCase()),
      )}
      value={value}
      onValueChange={(id) => {
        setValue(id)
        onPick(id)
      }}
      renderItem={(id) => <ComboboxOption detail={`T-${id}`}>{NAMES[id]}</ComboboxOption>}
      query={query}
      onQueryChange={setQuery}
      open={open}
      onOpenChange={setOpen}
      empty="No tasks yet."
      noMatch={(typed) => `No task matches “${typed}”.`}
      {...props}
    />
  )
}

const openIt = () => userEvent.click(screen.getByText('Choose a task'))

describe('Combobox', () => {
  it('finds one by typing and picks it with the keyboard', async () => {
    const onPick = vi.fn()
    render(<Host onPick={onPick} />)
    await openIt()
    await userEvent.type(await screen.findByLabelText('Search tasks'), 'gloss')
    expect(screen.getAllByRole('option')).toHaveLength(2)
    await userEvent.keyboard('{ArrowDown}{Enter}')
    expect(onPick).toHaveBeenCalledWith('c')
    expect(screen.queryByRole('option')).toBeNull()
  })

  it('says when nothing matches, and when there is nothing at all', async () => {
    const view = render(<Host />)
    await openIt()
    await userEvent.type(await screen.findByLabelText('Search tasks'), 'zzz')
    expect(screen.getByText('No task matches “zzz”.')).toBeTruthy()
    view.unmount()
    render(<Host items={[]} />)
    await openIt()
    expect(await screen.findByText('No tasks yet.')).toBeTruthy()
  })

  it('shows loading or an error instead of claiming there is nothing', async () => {
    const view = render(<Host items={[]} pending />)
    await openIt()
    expect(await screen.findByText('Searching…')).toBeTruthy()
    expect(screen.queryByText('No tasks yet.')).toBeNull()
    view.unmount()
    render(<Host error="Couldn’t search every task." />)
    await openIt()
    expect((await screen.findByRole('alert')).textContent).toContain('Couldn’t search every task.')
    expect(screen.getAllByRole('option')).toHaveLength(3)
  })
})
