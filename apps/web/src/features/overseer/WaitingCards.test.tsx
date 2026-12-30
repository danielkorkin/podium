// @vitest-environment happy-dom
import { OverseerScreen } from '@podium/client-graph/overseer-screen'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WaitingCards } from './WaitingCards'

afterEach(cleanup)
const actions = {
  openSession: vi.fn(),
  openTerminal: vi.fn(),
  openIssue: vi.fn(),
  openFile: vi.fn(),
  openSettings: vi.fn(),
}
const entry = (entryId: string, kind: string, more: object = {}) => ({
  id: entryId,
  entryId,
  kind,
  body: `About ${entryId}`,
  createdAt: '2026-11-11T08:00:00Z',
  waits: true,
  ...more,
})

function overseer(entries: object[]): OverseerScreen {
  const model = new OverseerScreen({} as never, 'me')
  Object.defineProperty(model, 'waiting', { value: entries })
  Object.defineProperty(model, 'run', { value: undefined })
  return model
}

describe('what waits for the person (POD-165)', () => {
  it('opens the first blocked item, and answers it with an option or in own words', () => {
    const model = overseer([
      entry('e1', 'blocked', { options: ['Yes', 'No'], issueId: 'i1' }),
      entry('e2', 'held', { options: ['Merge'] }),
    ])
    const answer = vi.spyOn(model, 'answer').mockResolvedValue(true)
    render(<WaitingCards screen={model} actions={actions} />)
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'No' }))
    expect(answer.mock.calls[0]).toMatchObject([{ entryId: 'e1' }, 'No'])
    fireEvent.click(screen.getByRole('button', { name: 'Other answer' }))
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'Later' } })
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }))
    expect(answer.mock.calls[1]).toMatchObject([{ entryId: 'e1' }, 'Later'])
    fireEvent.click(screen.getByRole('button', { name: 'Open task' }))
    expect(actions.openIssue).toHaveBeenCalledWith('i1')
  })

  it('offers only the session for what can be answered only there', () => {
    const model = overseer([
      entry('e1', 'blocked', { onlyInSession: true, issueId: 'i1', sessionId: 's1' }),
    ])
    render(<WaitingCards screen={model} actions={actions} />)
    expect(screen.queryByLabelText('Your answer')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Open task' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open session' }))
    expect(actions.openSession).toHaveBeenCalledWith('s1')
  })

  it('opens the terminal where that is what answers it (POD-269)', () => {
    const model = overseer([entry('e1', 'blocked', { onlyInSession: true, sessionId: 's1' })])
    model.entryInTerminal = () => true
    render(<WaitingCards screen={model} actions={actions} />)
    expect(screen.queryByRole('button', { name: 'Open session' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Answer in terminal' }))
    expect(actions.openTerminal).toHaveBeenCalledWith('s1')
  })

  it.each([
    ['the next card once it is taken', true, 'Held for you'],
    ['the same card when it is refused', false, 'Blocked on you'],
  ])('hands the keyboard to %s', async (_, taken, lands) => {
    const model = overseer([
      entry('e1', 'blocked', { options: ['Yes'] }),
      entry('e2', 'held', { options: ['Merge'] }),
    ])
    vi.spyOn(model, 'answer').mockResolvedValue(taken)
    render(
      <div className="overseer-dock">
        <WaitingCards screen={model} actions={actions} />
      </div>,
    )
    const yes = screen.getByRole('button', { name: 'Yes' })
    yes.focus()
    fireEvent.click(yes)
    await waitFor(() => expect(document.activeElement?.textContent).toContain(lands))
  })

  it('keeps held items closed, and opens the one the page was opened at', () => {
    const model = overseer([entry('e1', 'held'), entry('e2', 'held')])
    render(<WaitingCards screen={model} actions={actions} />)
    expect(screen.queryByLabelText('Your answer')).toBeNull()
    cleanup()
    model.focus('e2')
    render(<WaitingCards screen={model} actions={actions} />)
    expect(screen.getByRole('heading', { name: 'About e2' })).toBeTruthy()
  })
})
