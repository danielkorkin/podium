// @vitest-environment happy-dom
import { asClientPrincipal } from '@podium/client-core/principal'
import { StoreProvider } from '@podium/client-core/react'
import { asUserId, type SubscriptionWire, subscriptionRowId } from '@podium/model/browser'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachWorklistPool } from '@/app/store-worklist-pool'
import type { Trpc } from '@/app/trpc'
import { createAutomationsFixture } from '../../../test/automations-fixture'
import { TriggersSection } from './TriggersSection'

afterEach(cleanup)

/** A session subscription of the fixture's first session, as the feed carries it. */
const subscription = (index: number, sessionId = 'synthetic-session-0') => ({
  id: `sub_${String(index).padStart(3, '0')}`,
  subscriberKind: 'session' as const,
  subscriberId: sessionId,
  event: 'issue.closed',
  sourceKind: 'issue' as const,
  sourceRef: `iss_src_${index}`,
  deliverNudge: true,
  deliverNotify: false,
  origin: 'custom' as const,
  enabled: index % 2 === 0,
  createdAt: `2026-10-01T00:00:${String(index % 60).padStart(2, '0')}.000Z`,
})

function setup(subs: SubscriptionWire[]) {
  const fixture = createAutomationsFixture()
  for (const sub of subs) {
    const id = subscriptionRowId(sub.subscriberKind, sub.subscriberId, sub.id)
    fixture.records.set(`subscription:${id}`, {
      entity: 'subscription',
      entityId: id,
      value: sub,
      provenance: { seq: 1 },
    } as never)
  }
  const list = vi.fn()
  Object.assign(fixture.api, { issues: { subscriptionList: { query: list } } })
  const fatal = vi.fn()
  const principal = asClientPrincipal(asUserId('triggers-test'))
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <StoreProvider
        principal={principal}
        config={{ httpOrigin: 'http://offline.invalid', wsClientUrl: 'ws://offline.invalid' }}
        api={fixture.api}
        createReplicaFn={() => fixture.newReplica()}
        networkEnabled={false}
        onFatalError={fatal}
        attachRuntime={(runtime) => {
          fixture.bindHub(runtime.services.connection.hub)
          return attachWorklistPool(runtime, fatal)
        }}
      >
        {children}
      </StoreProvider>
    )
  }
  return { fixture, list, fatal, Wrapper }
}

describe('TriggersSection', () => {
  it('lists my subscriptions from the pool, each with its state, and asks for no list (POD-6676)', async () => {
    const { list, fatal, Wrapper } = setup(
      Array.from({ length: 5 }, (_, index) => subscription(index)),
    )
    render(
      <Wrapper>
        <TriggersSection trpc={{} as Trpc} />
      </Wrapper>,
    )
    await waitFor(() => expect(screen.getAllByRole('switch')).toHaveLength(5), { timeout: 5_000 })
    const states = screen
      .getAllByRole('switch')
      .map((toggle) => toggle.getAttribute('aria-checked'))
    expect(states).toEqual(['true', 'false', 'true', 'false', 'true'])
    // Each row names both ends; no id shows.
    expect(screen.queryByText(/synthetic-session-0|iss_src_/)).toBeNull()
    expect(screen.queryByText(/coming soon/i)).toBeNull()
    // The records arrive on the feed: the old paged request is never made.
    expect(list).not.toHaveBeenCalled()
    expect(fatal).not.toHaveBeenCalled()
  })

  it('reads what a monitor watches in words, without its codes (POD-155)', async () => {
    const mine = { sourceKind: 'mine' as const, sourceRef: 'triggers-test' }
    const { fatal, Wrapper } = setup([
      { ...subscription(0), ...mine },
      { ...subscription(1), ...mine, event: 'prompt.opened' },
      { ...subscription(2), ...mine, event: 'issue.stage_changed:done' },
      {
        ...subscription(3),
        event: 'timer.every',
        sourceKind: 'none',
        sourceRef: '',
        filter: { every: '30m' },
      },
    ])
    render(
      <Wrapper>
        <TriggersSection trpc={{} as Trpc} />
      </Wrapper>,
    )
    await waitFor(() => expect(screen.getAllByRole('switch')).toHaveLength(4), { timeout: 5_000 })
    screen.getByText(/^When a task of yours is closed, tell “/)
    screen.getByText(
      /^When this happens to a session of yours: A session asked a question or for a permission, tell “/,
    )
    screen.getByText(
      /^When this happens to a task of yours: A task moved to another stage \(done\), tell “/,
    )
    screen.getByText(/^When this happens: A time span passes, again and again \(30m\), tell “/)
    expect(fatal).not.toHaveBeenCalled()
  })

  it('offers the catalogue’s events, on what each can be watched on, with what it needs', async () => {
    const { Wrapper } = setup([])
    const add = vi.fn(async (_input: unknown) => ({}))
    render(
      <Wrapper>
        <TriggersSection trpc={{ issues: { subscriptionAdd: { mutate: add } } } as never} />
      </Wrapper>,
    )
    const choose = async (button: string | RegExp, search: string, option: RegExp) => {
      fireEvent.click(await screen.findByRole('combobox', { name: button }))
      fireEvent.change(await screen.findByLabelText(search), { target: { value: '' } })
      fireEvent.click((await screen.findAllByRole('option', { name: option }))[0] as HTMLElement)
    }
    fireEvent.click(screen.getByRole('button', { name: 'New trigger' }))
    await choose('When this happens', 'Search events', /Your plan is used up/)
    // A task runs on no plan of its own, so only the person's plans are left.
    expect(screen.getByLabelText('On').textContent).toContain('All my plans')

    await choose('When this happens', 'Search events', /A time span passes/)
    expect(screen.queryByLabelText('On')).toBeNull()
    await choose('Choose a task', 'Search tasks', /1/)
    const create = screen.getByRole('button', { name: 'Create trigger' }) as HTMLButtonElement
    expect(create.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('How often'), { target: { value: '30m' } })
    fireEvent.click(create)
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1))
    expect(add.mock.calls[0]?.[0]).toMatchObject({
      event: 'timer.every',
      source: { kind: 'none', ref: '' },
      subscriber: { kind: 'issue' },
      filter: { every: '30m' },
    })
  })
})
