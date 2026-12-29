import type { AgentProfileRow } from '@podium/client-graph/use-workflows'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StepsEditor } from './StepsEditor'

afterEach(cleanup)

const step = (id: string, extra: object = {}) => ({
  id,
  title: id.toUpperCase(),
  instructions: '',
  completionGuidance: '',
  ...extra,
})
const profile = (id: string, name: string) => ({ id, name }) as AgentProfileRow

function editor(steps: unknown, profiles: AgentProfileRow[] = []) {
  const first = typeof steps === 'string' ? steps : JSON.stringify(steps, null, 2)
  let text = first
  const submit = vi.fn((event: { preventDefault(): void }) => event.preventDefault())
  function Host() {
    const [value, setValue] = useState(first)
    text = value
    return (
      <form onSubmit={submit}>
        <StepsEditor value={value} onChange={setValue} profiles={profiles} />
        <button type="submit">Send</button>
      </form>
    )
  }
  render(<Host />)
  return {
    submit,
    first,
    text: () => text,
    steps: () => JSON.parse(text) as Array<Record<string, unknown>>,
  }
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const open = (title: string) =>
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^\\d ?${title}`) }))
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value } })

describe('steps as a list', () => {
  it('builds a step from nothing, with an id nobody has to write', () => {
    const view = editor([])
    click('Add step')
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Title' }))
    expect(screen.getByText('Step 1 needs a title.')).toBeTruthy()
    type('Title', 'Fix it')
    type('What to do', 'Make the test pass.')
    type('Done when', 'The test is green.')
    expect(screen.queryByText('Step 1 needs a title.')).toBeNull()
    expect(view.steps()).toEqual([
      {
        id: 'step-1',
        title: 'Fix it',
        instructions: 'Make the test pass.',
        completionGuidance: 'The test is green.',
      },
    ])
  })

  it('never gives a new step an id that is taken', () => {
    const view = editor([step('step-2')])
    click('Add step')
    expect(view.steps().map((s) => s.id)).toEqual(['step-2', 'step-3'])
  })

  it('reorders, and keeps the keyboard on the step that moved', () => {
    const view = editor([step('a'), step('b'), step('c')])
    click('Move down: A')
    expect(view.steps().map((s) => s.id)).toEqual(['b', 'a', 'c'])
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move down: A' }))
    click('Move down: A')
    expect(view.steps().map((s) => s.id)).toEqual(['b', 'c', 'a'])
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move up: A' }))
    expect(screen.getByText('A is now step 3 of 3')).toBeTruthy()
    click('Move up: A')
    click('Move up: A')
    // Back where it was is no change at all.
    expect(view.text()).toBe(view.first)
  })

  it('removes a step and gives it back until something else changes', () => {
    const view = editor([step('a', { instructions: 'Long text' }), step('b')])
    click('Remove: A')
    expect(view.steps().map((s) => s.id)).toEqual(['b'])
    click('Undo')
    expect(view.text()).toBe(view.first)
    click('Remove: A')
    open('B')
    type('Title', 'B2')
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('does not send the form when Enter is pressed in a title', () => {
    editor([step('a')])
    open('A')
    expect(
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Title' }), { key: 'Enter' }),
    ).toBe(false)
  })

  it('keeps fields it does not know', () => {
    const view = editor([step('a', { note: 'mine' })])
    open('A')
    type('Title', 'New')
    expect(view.steps()[0]).toMatchObject({ title: 'New', note: 'mine' })
  })
})

describe('a step’s agent profile', () => {
  const profiles = [profile('prf-1', 'build'), profile('prf-2', 'review')]
  const pick = async (name: string) => {
    fireEvent.click(screen.getByRole('combobox', { name: 'Agent profile' }))
    const option = await screen.findByRole('option', { name })
    fireEvent.pointerDown(option)
    fireEvent.click(option)
  }

  it('is picked by name, kept by id, and can be taken off', async () => {
    const view = editor([step('a')], profiles)
    open('A')
    await pick('review')
    expect(view.steps()[0]?.agentProfile).toBe('prf-2')
    await pick('No profile')
    expect(view.text()).toBe(view.first)
  })

  it('reads a profile the JSON named, and says when one is gone', () => {
    editor([step('a', { agentProfile: 'build' }), step('b', { agentProfile: 'old' })], profiles)
    const shown = () => screen.getByRole('combobox', { name: 'Agent profile' }).textContent
    open('A')
    expect(shown()).toContain('build')
    open('B')
    expect(shown()).toContain('old (not found)')
  })
})

describe('steps as JSON', () => {
  const json = () => screen.getByRole('textbox', { name: 'Steps as JSON' }) as HTMLTextAreaElement
  const toList = () => screen.getByRole('button', { name: 'Edit as a list' })

  it('shows the same steps both ways', () => {
    const view = editor([step('a')])
    click('Edit as JSON')
    expect(json().value).toBe(view.first)
    fireEvent.change(json(), { target: { value: JSON.stringify([step('z')]) } })
    fireEvent.click(toList())
    expect(screen.getByRole('button', { name: 'Remove: Z' })).toBeTruthy()
  })

  it('stays open on text the list cannot read, also while it becomes readable', () => {
    editor('[')
    expect(toList().hasAttribute('disabled')).toBe(true)
    fireEvent.change(json(), { target: { value: '[]' } })
    expect(json().value).toBe('[]')
    expect(toList().hasAttribute('disabled')).toBe(false)
  })

  it('refuses two steps with one id, which could never run', () => {
    editor([step('a'), step('a')])
    expect(json()).toBeTruthy()
    expect(screen.getByText(/^Step 2 needs its own “id”/)).toBeTruthy()
  })
})
