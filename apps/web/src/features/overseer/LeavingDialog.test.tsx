// @vitest-environment happy-dom
import { LeavingDraft, OverseerScreen } from '@podium/client-graph/overseer-screen'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { observable, runInAction } from 'mobx'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LeavingDialog } from './LeavingDialog'

afterEach(cleanup)
const ask = (id: string, kind = 'permission') => ({ id, kind, sessionId: `s-${id}` })

function leaving(asks: object[]) {
  const model = new OverseerScreen({ pool: { tables: {} } } as never, 'me')
  const held = observable.box(asks, { deep: false })
  Object.defineProperty(model, 'onlyInSession', { get: () => held.get() })
  model.sessionOf = ((one: { sessionId: string }) => ({
    id: one.sessionId,
    name: `Agent ${one.sessionId}`,
    agentKind: 'claude-code',
    cwd: '/work',
  })) as never
  const cancel = vi.spyOn(model, 'cancelLeaving').mockImplementation(() => {})
  const leave = vi.spyOn(model, 'leave').mockResolvedValue(undefined as never)
  const onSession = vi.fn()
  const draft = new LeavingDraft({
    plans: 'accept',
    questions: 'accept',
    permissions: 'accept',
    hardToUndo: 'hold',
  } as never)
  render(<LeavingDialog screen={model} draft={draft} onSettings={vi.fn()} onSession={onSession} />)
  return { held, cancel, leave, onSession }
}
const LINE = /can only be answered/

describe('leaving says what only the person can answer (POD-250)', () => {
  it('says nothing when there is none', () => {
    leaving([])
    expect(screen.queryByText(LINE)).toBeNull()
  })

  it('says one, and opens its session in place of leaving', () => {
    const { cancel, onSession } = leaving([ask('a')])
    screen.getByText('1 prompt can only be answered in its own session')
    fireEvent.click(screen.getByRole('button', { name: /Agent s-a/ }))
    expect(cancel).toHaveBeenCalled()
    expect(onSession).toHaveBeenCalledWith('s-a')
  })

  it('counts several, follows one that is answered meanwhile, and never blocks leaving', () => {
    const { held, leave } = leaving([ask('a'), ask('b')])
    screen.getByText('2 prompts can only be answered in their own session')
    act(() => runInAction(() => held.set([ask('b')])))
    screen.getByText('1 prompt can only be answered in its own session')
    expect(screen.queryByText(/Agent s-a/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Leave/ }))
    expect(leave).toHaveBeenCalled()
  })
})
