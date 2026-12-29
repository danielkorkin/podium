import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DecisionBlock } from './DecisionBlock'
import { ListGroup, ListRow } from './List'
import { type NeedsYouItem, NeedsYouPanel } from './NeedsYou'
import { squareLines } from './TaskSquare'

afterEach(cleanup)

const items = (count: number): NeedsYouItem[] =>
  Array.from({ length: count }, (_, i) => ({
    key: String(i),
    id: `AUR-${i}`,
    task: `Task ${i}`,
    question: `Question ${i}?`,
    reason: 'answer',
    waited: `${50 - i} min`,
  }))

it('draws nothing when nothing needs the person', () => {
  const view = render(<NeedsYouPanel items={[]} onOpen={() => {}} />)
  expect(view.container.textContent).toBe('')
})

it('shows three questions, then all, and opens the one pressed', () => {
  const open = vi.fn()
  render(<NeedsYouPanel items={items(5)} onOpen={open} />)
  expect(screen.queryByText('Question 3?')).toBeNull()
  fireEvent.click(screen.getByText('Show all 5'))
  // Read as one sentence: why, how long, what, and where.
  fireEvent.click(
    screen.getByRole('button', {
      name: 'Needs you: answer · 47 min. Question 3? Task 3, AUR-3',
    }),
  )
  expect(open.mock.calls[0]?.[0]).toMatchObject({ key: '3' })
  fireEvent.click(screen.getByText('Show fewer'))
  expect(screen.queryByText('Question 3?')).toBeNull()
})

it('has no Show all for three', () => {
  render(<NeedsYouPanel items={items(3)} onOpen={() => {}} />)
  expect(screen.queryByText(/Show all/)).toBeNull()
})

it('says what an answer does, and takes no answer while disabled', () => {
  const choose = vi.fn()
  const block = (disabled: boolean) => (
    <DecisionBlock
      reason="answer"
      question="Keep the edit?"
      options={[{ key: 'keep', label: 'Keep it', consequence: 'The note comes back.', main: true }]}
      onChoose={choose}
      disabled={disabled}
    />
  )
  const view = render(block(true))
  const name = /^Keep it\. .*The note comes back\.$/
  fireEvent.click(screen.getByRole('button', { name }))
  expect(choose).not.toHaveBeenCalled()
  view.rerender(block(false))
  fireEvent.click(screen.getByRole('button', { name }))
  expect(choose).toHaveBeenCalledTimes(1)
})

it('makes a row a button only when it does something', () => {
  render(
    <ListGroup title="Agents">
      <ListRow title="Version" value="1.2" />
      <ListRow title="Credentials" onPress={() => {}} />
    </ListGroup>,
  )
  expect(screen.getAllByRole('button')).toHaveLength(1)
  expect(screen.getByRole('button').getAttribute('aria-label')).toContain('Credentials')
})

it.each([
  ['AUR-14', 'AUR', '14'],
  ['pod_7', 'POD', '7'],
  ['#1204', '#', '1204'],
])('splits %s over two lines', (id, prefix, number) => {
  expect(squareLines(id)).toEqual({ prefix, number })
})
