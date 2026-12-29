import type { AgentSwitchChoice } from '@podium/client-core/spawn-agent'
import type { SessionModel } from '@podium/client-graph/models'
import { asSessionId } from '@podium/model/browser'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { observable, runInAction } from 'mobx'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { modelCatalogFixture } from '@/test-support/model-catalog-mock'

/**
 * GOING ON WITH ANOTHER AGENT OR MODEL, FROM THE COMPOSER (POD-127): a pick arms the next message
 * and changes nothing by itself, and the text is given up only once the switch was made.
 */
const commands = vi.hoisted(() => ({
  switchAgent: vi.fn(),
  cancelEffect: vi.fn(async () => {}),
  configure: vi.fn(),
}))
vi.mock('@podium/client-core/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@podium/client-core/react')>()),
  useCommands: () => ({ sessions: commands }),
}))
vi.mock('@/lib/use-harness-descriptors', () => ({
  useHarnessDescriptors: () => ({ served: undefined, status: 'unavailable' }),
}))
vi.mock('@/app/store-worklist-pool', () => ({
  useWorklistPool: () => ({
    tables: { effect: new Map() },
    model: () => undefined,
    sessionObject: () => ({}),
  }),
}))

const { SessionSwitchControls } = await import('./SessionSwitchControls')
const { useAgentSwitch } = await import('./use-agent-switch')

const sessionId = asSessionId('s1')
const session = (over: Record<string, unknown> = {}): SessionModel =>
  ({
    sessionId,
    agentKind: 'claude-code',
    status: 'live',
    configureFields: [],
    observedModel: 'claude-opus-5-5',
    ...over,
  }) as unknown as SessionModel

beforeEach(() => {
  modelCatalogFixture.current = {
    'claude-code': [
      { value: 'claude-opus-5-5', label: 'Opus 5.5', efforts: ['low', 'high'] },
      { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5', efforts: ['low', 'high'] },
    ],
  }
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const codexOn = (installed: boolean) => ({
  name: 'Studio',
  availability: { daemon: true, server: false, supervisor: false, epoch: 'e' },
  online: true,
  serviceAssignment: { server: false, agentExecution: true },
  inventory: { agents: [{ kind: 'codex', installed, login: { state: 'in' } }] },
})

describe('the composer menus', () => {
  const change = (armed: AgentSwitchChoice | null = null, busy = false) => ({
    armed,
    busy,
    arm: vi.fn(),
    notice: undefined,
    act: vi.fn(),
    send: vi.fn(),
  })

  it('arms another model where the running agent cannot change its own', async () => {
    const armed = change()
    render(<SessionSwitchControls session={session()} change={armed} />)
    fireEvent.click(screen.getByLabelText('Model'))
    fireEvent.click(await screen.findByText('Sonnet 5.5'))
    expect(armed.arm).toHaveBeenCalledWith({
      agentKind: 'claude-code',
      model: 'claude-sonnet-5-5',
    })
    expect(commands.configure).not.toHaveBeenCalled()
  })

  it('arms an agent of the same machine, and lists only those it has', async () => {
    const armed = change()
    render(
      <SessionSwitchControls session={session({ homeMachine: codexOn(true) })} change={armed} />,
    )
    fireEvent.click(screen.getByLabelText('Agent'))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Codex/ }))
    expect(armed.arm).toHaveBeenCalledWith({ agentKind: 'codex' })
    expect(screen.queryByRole('menuitem', { name: /Grok/ })).toBeNull()
  })

  it('shows the armed agent, and takes no pick while the switch is on its way', () => {
    render(
      <SessionSwitchControls session={session()} change={change({ agentKind: 'codex' }, true)} />,
    )
    const agent = screen.getByLabelText('Agent')
    expect(agent.textContent).toContain('Codex')
    expect(agent.hasAttribute('disabled')).toBe(true)
  })
})

describe('sending to the armed choice', () => {
  const effects = observable.map<string, Record<string, unknown>>({}, { deep: false })
  const navigateToSession = vi.fn()
  const conversation = {
    pool: { tables: { effect: effects }, model: (_: string, id: string) => effects.get(id) },
    runtime: { ui: { navigateToSession } },
  } as never
  const mount = (active = true) =>
    renderHook(() =>
      useAgentSwitch({ conversation, session: session(), sessionId, active, turnActive: false }),
    )
  const end = (record: Record<string, unknown>) =>
    act(async () => runInAction(() => effects.set('eff_1', { id: 'eff_1', ...record })))

  beforeEach(() => {
    effects.clear()
    commands.switchAgent.mockResolvedValue('eff_1')
  })

  it('opens the session it goes on in, and only then gives the text up', async () => {
    const { result } = mount()
    act(() => result.current.arm({ agentKind: 'codex' }))
    expect(result.current.notice?.title).toBe('Next message goes to Codex')
    expect(commands.switchAgent).not.toHaveBeenCalled()

    let made: boolean | undefined
    await act(async () => {
      void result.current.send({ text: 'go on' }).then((value) => {
        made = value
      })
    })
    expect(result.current.busy).toBe(true)
    expect(made).toBeUndefined()
    expect(commands.switchAgent).toHaveBeenCalledWith(
      sessionId,
      { agentKind: 'codex' },
      expect.objectContaining({ text: 'go on', messageId: expect.stringMatching(/^msg_/) }),
    )
    await end({ status: 'succeeded', inFlight: false, result: { sessionId: 's2' } })
    expect(made).toBe(true)
    expect(navigateToSession).toHaveBeenCalledWith('s2')
    expect(result.current.armed).toBeNull()
  })

  it('does not take the screen when the chat is no longer on it', async () => {
    const { result } = mount(false)
    act(() => result.current.arm({ agentKind: 'codex' }))
    await act(async () => void result.current.send({ text: 'go on' }))
    await end({ status: 'succeeded', inFlight: false, result: { sessionId: 's2' } })
    expect(navigateToSession).not.toHaveBeenCalled()
  })

  it.each([
    ['failed', { status: 'failed', inFlight: false, error: { message: 'Codex is signed out.' } }],
    ['cancelled', { status: 'cancelled', inFlight: false }],
  ])('keeps the pick and the text when it %s', async (status, record) => {
    const { result } = mount()
    act(() => result.current.arm({ agentKind: 'codex' }))
    let made: boolean | undefined
    await act(async () => {
      void result.current.send({ text: 'go on' }).then((value) => {
        made = value
      })
    })
    await end(record)
    expect(made).toBe(false)
    expect(result.current.busy).toBe(false)
    expect(result.current.armed).toEqual({ agentKind: 'codex' })
    expect(result.current.notice?.kind).toBe(status === 'failed' ? 'failed' : 'armed')
  })

  it('says why when the server refused it at once', async () => {
    commands.switchAgent.mockRejectedValue(new Error('This conversation is archived.'))
    const { result } = mount()
    act(() => result.current.arm({ agentKind: 'codex' }))
    await act(async () => void (await result.current.send({ text: 'go on' })))
    expect(result.current.notice?.detail).toContain('This conversation is archived')
  })
})
