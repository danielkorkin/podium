import type { AgentRuntimeState } from '@podium/model/browser'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentErrorActions, agentErrorWays, LimitOfferShownContext } from './agent-error-actions'

const mocks = vi.hoisted(() => ({ retry: vi.fn(), choices: [] as { disabled?: string }[] }))
vi.mock('@podium/client-graph/session-credential-facts', async (original) => ({
  ...(await original<object>()),
  sessionCredentialChoices: () => mocks.choices,
}))
vi.mock('@podium/client-core/react', async (original) => ({
  ...(await original<object>()),
  useRequestClient: () => ({ sessions: { continue: { mutate: mocks.retry } } }),
}))
vi.mock('@/features/credentials/session/use-session-credentials', () => ({
  useSessionCredentials: () => ({ views: [], custodianOf: () => undefined, reload: () => {} }),
  useHarnessAccepts: () => () => [],
}))
vi.mock('@/features/credentials/session/SessionCredentialChip', () => ({
  useSwitchCredential: () => vi.fn(),
  SwitchCredentialMenu: ({ trigger }: { trigger: React.ReactElement }) => trigger,
}))

const errored = (error?: { class: string; retryable: boolean }): AgentRuntimeState =>
  ({ phase: 'errored', since: '2026-08-05T12:00:00Z', error }) as unknown as AgentRuntimeState
const session = (state: AgentRuntimeState) =>
  ({
    sessionId: 's1',
    agentKind: 'claude-code',
    machineId: 'm1',
    status: 'live',
    agentState: state,
  }) as never

afterEach(() => {
  cleanup()
  mocks.retry.mockReset()
  mocks.choices = []
})

describe('the ways on from a stopped agent', () => {
  it('follows what stopped it', () => {
    const ways = (cls: string, retryable: boolean) =>
      agentErrorWays(errored({ class: cls, retryable }), 'live')
    expect(ways('server_error', true)).toEqual({ retry: true, switchAccount: false })
    expect(ways('rate_limit', true)).toEqual({ retry: true, switchAccount: true })
    expect(ways('billing_error', false)).toEqual({ retry: false, switchAccount: true })
  })

  it('offers nothing for an agent that is not stopped, or whose process is gone', () => {
    const none = { retry: false, switchAccount: false }
    expect(agentErrorWays({ phase: 'working' } as never, 'live')).toEqual(none)
    expect(agentErrorWays(errored(), 'exited')).toEqual(none)
  })

  it('tries the stopped turn again, and says when that was refused', async () => {
    mocks.choices = [{}]
    mocks.retry.mockResolvedValue({ ok: false, reason: 'The agent has moved on.' })
    render(
      <AgentErrorActions session={session(errored({ class: 'rate_limit', retryable: true }))} />,
    )
    expect(screen.getByTestId('agent-error-switch').textContent).toBe('Switch account')
    await act(async () => {
      fireEvent.click(screen.getByTestId('agent-error-retry'))
    })
    expect(mocks.retry).toHaveBeenCalledExactlyOnceWith({ sessionId: 's1' })
    expect(screen.getByRole('alert').textContent).toBe('The agent has moved on.')
  })

  it('offers no switch when the account that failed is the only one that works', () => {
    mocks.choices = [{ disabled: 'Needs attention' }]
    render(
      <AgentErrorActions session={session(errored({ class: 'rate_limit', retryable: true }))} />,
    )
    expect(screen.getByTestId('agent-error-retry')).toBeTruthy()
    expect(screen.queryByTestId('agent-error-switch')).toBeNull()
  })

  it('points at the used-up plan notice while that one is on screen', () => {
    render(
      <LimitOfferShownContext value={true}>
        <AgentErrorActions session={session(errored({ class: 'usage_limit', retryable: false }))} />
      </LimitOfferShownContext>,
    )
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText(/notice at the top of this session/)).toBeTruthy()
  })
})
