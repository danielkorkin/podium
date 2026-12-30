/** POD-165: the overseer's place on the device fixture (real Replica, loader and pool). */
import { overseerRowId } from '@podium/model/browser'
import { autorun } from 'mobx'
import { afterEach, describe, expect, it } from 'vitest'
import { session } from '../../sync/src/conformance/collection-server'
import { nextTimeAt, OverseerScreen, overseerNeeds } from './overseer-screen'
import { type Device, ISSUE, issueValue, openDevice } from './test-support/device.test.fixture'
import { DEVICE_USER } from './test-support/screen-budgets.test.fixture'

const disposers: (() => void)[] = []
afterEach(() => {
  for (const dispose of disposers.splice(0).reverse()) dispose()
})

const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString()
type Server = Device['server']
const putRun = (server: Server, runId: string, fields: object, owner = DEVICE_USER) =>
  server.put('overseerRun', overseerRowId(owner, runId), {
    runId,
    ownerUserId: owner,
    startedAt: at(-600),
    starts: 1,
    ...fields,
  })
const putEntry = (server: Server, entryId: string, fields: object, owner = DEVICE_USER) =>
  server.put('overseerEntry', overseerRowId(owner, entryId), {
    entryId,
    runId: 'r2',
    ownerUserId: owner,
    kind: 'noted',
    body: entryId,
    createdAt: at(-60),
    ...fields,
  })

function world(run: object) {
  return (server: Server) => {
    putRun(server, 'r1', { startedAt: at(-6000), endedAt: at(-5000), handover: 'Old.' })
    putRun(server, 'r2', { sessionId: 'overseer', ...run })
    putRun(server, 'theirs', { startedAt: at(-1) }, 'u-other')
    putEntry(server, 'e1', { kind: 'held', state: 'open', createdAt: at(-90) })
    putEntry(server, 'e2', { kind: 'blocked', state: 'open', promptId: 'p1', createdAt: at(-50) })
    putEntry(server, 'e3', { kind: 'blocked', state: 'answered', createdAt: at(-40) })
    putEntry(server, 'e4', { kind: 'decided', createdAt: at(-30) })
    putEntry(server, 'e5', { kind: 'said', createdAt: at(-20) })
    putEntry(server, 'old', { runId: 'r1' })
    server.put(ISSUE, 'mine', issueValue('mine', { stage: 'in_progress' }))
    server.put('issueUserState', `${DEVICE_USER}:issue:mine`, {
      userId: DEVICE_USER,
      entityId: 'mine',
      joinedAt: at(-900),
      joinedVia: 'start',
    })
    server.put(ISSUE, 'other', issueValue('other', { stage: 'in_progress' }))
    server.put('session', 's-mine', session('s-mine', { issueId: 'mine' }))
    server.put('session', 's-other', session('s-other', { issueId: 'other' }))
    server.put('session', 's-loose', session('s-loose'))
    server.put('session', 's-asleep', session('s-asleep', { status: 'hibernated' }))
    server.put('session', 's-ended', session('s-ended', { status: 'exited' }))
    server.put('session', 's-shell', session('s-shell', { agentKind: 'shell' }))
    server.put('session', 'overseer', session('overseer', { role: 'overseer' }))
  }
}

async function opened(run: object) {
  const device = await openDevice({ world: world(run) })
  disposers.push(() => device.dispose())
  const submitted: unknown[] = []
  const preferences: Readonly<Record<string, unknown>>[] = []
  const state = { fail: false }
  const screen = new OverseerScreen(
    {
      pool: device.pool,
      transport: {
        sync: {
          submit: {
            mutate: async (envelope: unknown) => {
              submitted.push(envelope)
              if (state.fail) throw new Error('it does not wait for an answer any more')
              return {
                outcome: 'applied',
                result: { outcome: 'kept' },
                receipt: { feedId: 'f', epoch: 'e', seq: 1 },
                replayed: false,
              }
            },
          },
        },
      } as never,
      setPreferences: async (values) => void preferences.push(values),
    },
    DEVICE_USER,
  )
  const stop = autorun(() => void [screen.entries, screen.state])
  disposers.push(stop)
  await device.settle()
  return { device, screen, submitted, preferences, state, stop }
}

describe('the overseer screen', () => {
  it('shows the newest run of the person: what waits, blocked first, and its log by kind', async () => {
    const { screen, device } = await opened({ endedAt: at(-5), handover: 'Done.' })
    expect(screen.runs.map((run) => run.runId)).toEqual(['r2', 'r1'])
    expect(screen.state).toBe('back')
    expect(screen.waiting.map((entry) => entry.entryId)).toEqual(['e2', 'e1'])
    expect(screen.entries).toHaveLength(5)
    expect(screen.latest?.entryId).toBe('e5')
    screen.setFilter('decided')
    expect(screen.log.map((entry) => entry.entryId)).toEqual(['e4'])
    screen.setFilter('all')
    screen.chooseRun('r1')
    await device.settle()
    expect(screen.log.map((entry) => entry.entryId)).toEqual(['old'])
  })

  it('opens one waiting item: the first blocked, the chosen one, or the one it was opened at', async () => {
    const { screen } = await opened({})
    expect(screen.openItemId).toBe('e2')
    screen.toggleItem('e2')
    expect(screen.openItemId).toBeNull()
    screen.toggleItem('e1')
    expect(screen.openItemId).toBe('e1')
    screen.focus('e2')
    expect(screen.openItemId).toBe('e2')
    expect(screen.focusedSettled).toBeUndefined()
    screen.focus('e3')
    expect(screen.focusedSettled?.entryId).toBe('e3')
  })

  it('watches my running agents: none parked or ended, no overseer, no shell, and none on a task that is not mine', async () => {
    const { screen, device } = await opened({})
    disposers.push(autorun(() => void screen.agents))
    await device.settle()
    expect(screen.agents.map((agent) => agent.id)).toEqual(['s-loose', 's-mine'])
  })

  it('is over the welcome when the return was long ago', async () => {
    const { screen } = await opened({ endedAt: at(-13 * 60) })
    expect(screen.state).toBe('present')
  })

  it('lists for the person only what is blocked, and no prompt twice', async () => {
    const { device } = await opened({})
    const ids = (listed: string[]) =>
      overseerNeeds(device.pool, DEVICE_USER, new Set(listed)).map((entry) => entry.entryId)
    expect(ids([])).toEqual(['e2'])
    expect(ids(['p1'])).toEqual([])
  })

  it('turns away mode on and names this time’s choices in one edit', async () => {
    const { screen, preferences } = await opened({ endedAt: at(-5) })
    screen.startLeaving()
    screen.leaving!.choose('plans', 'hold')
    screen.leaving!.choose('offers', 'hold')
    screen.leaving!.choose('offers', 'accept')
    screen.leaving!.setInstructions(' Ship nothing. ')
    await screen.leave()
    expect(preferences).toEqual([
      {
        'away.enabled': true,
        'away.thisTime.policy': { plans: 'hold' },
        'away.thisTime.instructions': 'Ship nothing.',
        'away.thisTime.until': '',
      },
    ])
    expect(screen.leaving).toBeNull()
  })

  it('leaves without the end of the last time: the chosen one, or none', async () => {
    const { screen, preferences } = await opened({ endedAt: at(-1) })
    screen.startLeaving()
    screen.leaving?.setUntil('18:00')
    await screen.leave()
    screen.startLeaving()
    await screen.leave()
    const [first, second] = preferences.map((values) => values['away.thisTime.until'] as string)
    expect(Date.parse(first ?? '')).toBeGreaterThan(Date.now())
    expect(second).toBe('')
  })

  it('answers an item and writes without touching away mode, and says why it could not', async () => {
    const { screen, submitted, preferences, state } = await opened({})
    const item = screen.waiting[0]!
    expect(await screen.answer(item, 'Yes')).toBe(true)
    screen.setMessage('Look at billing first.')
    await screen.write()
    expect(screen.message).toBe('')
    expect(screen.messageKept).toBe(true)
    expect(submitted.map((e) => (e as { command: string }).command)).toEqual([
      'overseer.answerItem',
      'overseer.write',
    ])
    state.fail = true
    expect(await screen.answer(item, 'Yes')).toBe(false)
    expect(screen.problem).toMatchObject({
      about: 'e2',
      message: expect.stringContaining('any more'),
    })
    expect(preferences).toEqual([])
  })

  it('takes the next time the clock shows it', () => {
    const noon = new Date(2026, 0, 5, 12, 0).getTime()
    expect(nextTimeAt('18:00', noon)).toBe(new Date(2026, 0, 5, 18, 0).toISOString())
    expect(nextTimeAt('08:00', noon)).toBe(new Date(2026, 0, 6, 8, 0).toISOString())
    expect(nextTimeAt('', noon)).toBeUndefined()
  })
})
