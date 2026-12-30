// @vitest-environment happy-dom
import { asClientPrincipal } from '@podium/client-core/principal'
import { StoreProvider } from '@podium/client-core/react'
import { asUserId } from '@podium/model/browser'
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { attachWorklistPool } from '@/app/store-worklist-pool'
import { createWorkflowsFixture } from '../../../test/workflows-fixture'
import { TargetName, TargetPicker } from './target-picker'
import { useTargetChoices } from './targets'

afterEach(cleanup)

const RUNNING = 'synthetic-session-1'
const CLOSED = 'synthetic-session-5'
const CLOSED_REF = 'SYN-12-A'

function setup(anyRunning = true) {
  const fixture = createWorkflowsFixture(8, 8, 'targets-test')
  for (let index = 0; index < 8; index++)
    fixture.patch('session', `synthetic-session-${index}`, {
      name: `Session number ${index}`,
      status: anyRunning && index === 1 ? 'live' : 'exited',
    })
  for (const guest of ['synthetic-guest-0', 'synthetic-guest-1'])
    fixture.patch('session', guest, { status: 'exited' })
  // Its reference, as a stored row carries it: SYN is the fixture project's prefix.
  fixture.patch('session', CLOSED, { refRepoId: 'synthetic-repo', refSeq: 12, refLetter: 'A' })
  const fatal = vi.fn()
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <StoreProvider
        principal={asClientPrincipal(asUserId('targets-test'))}
        config={{ httpOrigin: 'http://offline.invalid', wsClientUrl: 'ws://offline.invalid' }}
        api={fixture.api}
        createReplicaFn={() => fixture.newReplica()}
        networkEnabled={false}
        onFatalError={fatal}
        attachRuntime={(runtime) => {
          fixture.bindHub(runtime.services.connection.hub, undefined, runtime.live)
          return attachWorklistPool(runtime, fatal)
        }}
      >
        {children}
      </StoreProvider>
    )
  }
  return { Wrapper, fatal }
}

const choicesFor = (Wrapper: ReturnType<typeof setup>['Wrapper'], initial: string) =>
  renderHook(({ query }) => useTargetChoices('session', query, true), {
    wrapper: Wrapper,
    initialProps: { query: initial },
  })

it('lists the running sessions only', async () => {
  const { Wrapper, fatal } = setup()
  const { result, rerender } = choicesFor(Wrapper, '')
  await waitFor(() => expect(result.current.ids).toEqual([RUNNING]))
  // A closed one is not found by its name: the list does not follow every session.
  rerender({ query: 'number 5' })
  await waitFor(() => expect(result.current).toMatchObject({ ids: [], pending: false }))
  rerender({ query: 'number 1' })
  await waitFor(() => expect(result.current.ids).toEqual([RUNNING]))
  expect(fatal).not.toHaveBeenCalled()
})

it('finds a closed session by its reference, however it is typed', async () => {
  const { Wrapper, fatal } = setup()
  const { result, rerender } = choicesFor(Wrapper, CLOSED_REF)
  await waitFor(() => expect(result.current).toMatchObject({ ids: [CLOSED], pending: false }))
  rerender({ query: ' syn-12-a ' })
  await waitFor(() => expect(result.current.ids).toEqual([CLOSED]))
  rerender({ query: 'SYN-12-B' })
  await waitFor(() => expect(result.current.ids).toEqual([]))
  expect(fatal).not.toHaveBeenCalled()
})

it('keeps the name of a chosen session that has closed', async () => {
  const { Wrapper } = setup()
  render(
    <Wrapper>
      <TargetName kind="session" id={CLOSED} />
    </Wrapper>,
  )
  await screen.findByText('Session number 5')
})

it('says what the list holds and how to reach the others', async () => {
  const { Wrapper } = setup()
  render(
    <Wrapper>
      <TargetPicker kind="session" value="" onChange={vi.fn()} />
    </Wrapper>,
  )
  fireEvent.click(screen.getByRole('combobox', { name: 'Choose a session' }))
  await screen.findByText('Running sessions')
  await screen.findByRole('option', { name: /Session number 1/ })
  fireEvent.change(screen.getByRole('combobox', { name: 'Search sessions' }), {
    target: { value: 'number 5' },
  })
  await screen.findByText(/No running session matches “number 5”. Type a session’s reference/)
  expect(screen.queryByText('Running sessions')).toBeNull()
})

it('says so when no session is running', async () => {
  const { Wrapper } = setup(false)
  render(
    <Wrapper>
      <TargetPicker kind="session" value="" onChange={vi.fn()} />
    </Wrapper>,
  )
  fireEvent.click(screen.getByRole('combobox', { name: 'Choose a session' }))
  await screen.findByText(/No session is running. Type a session’s reference/)
})
