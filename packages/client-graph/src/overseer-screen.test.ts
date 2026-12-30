/** POD-165: the overseer's place on the device fixture (real Replica, loader and pool). */
import { noticeRowId } from '@podium/model'
import { overseerRowId } from '@podium/model/browser'
import { autorun } from 'mobx'
import { afterEach, describe, expect, it } from 'vitest'
import { session } from '../../sync/src/conformance/collection-server'
import { reportAgents } from './live-fixture'
import { nextTimeAt, OverseerScreen, overseerNeeds } from './overseer-screen'
import { type Device, ISSUE, issueValue, openDevice } from './test-support/device.test.fixture'
import { attachNotices, openEmptyDevice } from './test-support/empty-device.test.fixture'
import { DEVICE_USER } from './test-support/screen-budgets.test.fixture'
import { needsYou, noticesBesideNeeds } from './worklist/needs-you'
import { needsYouQuestion, needsYouTitle } from './worklist/needs-you-question'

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

async function opened<D extends Device = Device>(
  run: object,
  open: (options: { world: ReturnType<typeof world> }) => Promise<D> = openDevice as never,
) {
  const device = await open({ world: world(run) })
  disposers.push(() => device.dispose())
  reportAgents(device.pool, undefined, device.facade as never)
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

const askOf = (id: string, sessionId: string, more: object = {}) => ({
  id,
  sessionId,
  kind: 'permission',
  payload: { tool: 'Bash' },
  answerable: 'keystroke-emulated',
  status: 'asked',
  askedAt: at(-10),
  answeredAt: null,
  answeredBy: null,
  answer: null,
  ...more,
})

/** What the server wrote since the last frame reaches the device. */
const deliver = async (device: Device) => {
  await device.replica.receive(device.server.frameSince(device.replica.cursor?.seq ?? 0))
  await device.settle()
}

describe('what only the person can answer, said before leaving', () => {
  it('lists none, one or several prompts of my own agents, and follows an answer', async () => {
    const { screen, device } = await opened({ endedAt: at(-5) }, openEmptyDevice)
    await attachNotices(device)
    disposers.push(autorun(() => void screen.onlyInSession))
    const ids = () => screen.onlyInSession.map((ask) => ask.id)
    await device.untilIdle()
    expect(ids()).toEqual([])

    device.server.put('pendingInteraction', 'p1', askOf('p1', 's-mine'))
    await deliver(device)
    expect(ids()).toEqual(['p1'])
    expect(screen.sessionOf(screen.onlyInSession[0]!).id).toBe('s-mine')

    device.server.put('pendingInteraction', 'p0', askOf('p0', 's-loose', { askedAt: at(-20) }))
    device.server.put(
      'pendingInteraction',
      'typed',
      askOf('typed', 's-loose', { answerable: 'structured' }),
    )
    device.server.put('pendingInteraction', 'role', askOf('role', 'overseer'))
    await deliver(device)
    expect(ids()).toEqual(['p0', 'p1'])

    device.server.put(
      'pendingInteraction',
      'p0',
      askOf('p0', 's-loose', { status: 'answered', answeredAt: at(0) }),
    )
    await deliver(device)
    expect(ids()).toEqual(['p1'])
  })
})

describe('the overseer in the shared needs-you list', () => {
  const listed = async (awayOn: boolean) => {
    const device = await openEmptyDevice({
      world: (server) => {
        world({})(server)
        server.put('userPreferences', DEVICE_USER, {
          userId: DEVICE_USER,
          'away.enabled': awayOn,
        })
        for (const [id, subjectAnchor] of [
          ['blocked', { subjectAnchor: 'e2' }],
          ['none-works', {}],
        ] as const)
          server.put('inboxNotice', noticeRowId(DEVICE_USER as never, id), {
            noticeId: id,
            recipientUserId: DEVICE_USER,
            kind: 'overseer-blocked',
            subjectKind: 'session',
            subjectId: 'overseer',
            title: id,
            createdAt: at(-50),
            ...subjectAnchor,
          })
      },
    })
    disposers.push(() => device.dispose())
    reportAgents(device.pool, undefined, device.facade as never)
    await attachNotices(device)
    const list = needsYou(device.pool)
    disposers.push(autorun(() => void [list.entries, noticesBesideNeeds(device.pool)]))
    await device.settle()
    const overseers = () => list.entries.flatMap((entry) => entry.overseerEntryId ?? [])
    const notices = () =>
      noticesBesideNeeds(device.pool).map((id) => device.pool.model('inboxNotice', id) as never)
    return { device, list, overseers, notices }
  }

  it('lists each blocked item while I am away, in place of the notice about them', async () => {
    const { list, overseers, notices } = await listed(true)
    expect(overseers()).toEqual(['e2'])
    expect(notices().map((one: { title: string }) => one.title)).toEqual(['none-works'])
    const item = list.entries.find((entry) => entry.overseerEntryId === 'e2')
    expect(item).toMatchObject({ issueId: null, sessionId: null, reason: 'answer' })
    expect(list.next({ overseerEntryId: 'e2' })).not.toBe(item)
  })

  it('does not list a prompt that its own agent already stands for', async () => {
    const { device, overseers } = await listed(true)
    device.server.put('pendingInteraction', 'p1', askOf('p1', 's-mine'))
    device.server.put(
      'session',
      's-mine',
      session('s-mine', {
        issueId: 'mine',
        agentState: { state: 'blocked', since: at(-10), need: { kind: 'permission' } },
      }),
    )
    await deliver(device)
    expect(needsYou(device.pool).entries.map((entry) => entry.sessionId)).toEqual(['s-mine'])
    expect(overseers()).toEqual([])
  })

  it('says what answers an item as an agent’s own ask does (POD-269)', async () => {
    const { device, list } = await listed(true)
    const reasonOf = async (more: object) => {
      putEntry(device.server, 'e9', { kind: 'blocked', state: 'open', ...more })
      await deliver(device)
      return list.entries.find((entry) => entry.overseerEntryId === 'e9')?.reason
    }
    expect(await reasonOf({ options: ['Yes', 'No'] })).toBe('decide')
    expect(await reasonOf({ promptId: 'offer:s-gone:2026' })).toBe('decide')
    device.server.put('pendingInteraction', 'p9', askOf('p9', 's-gone'))
    expect(await reasonOf({ promptId: 'p9' })).toBe('approve')
    const item = list.entries.find((entry) => entry.overseerEntryId === 'e9')
    expect(item && needsYouTitle(device.pool, item)).toBe('Overseer')
    expect(item && needsYouQuestion(device.pool, item)).toBe('e9')
  })

  it('never says that the overseer’s own session needs me (POD-269)', async () => {
    const { device } = await listed(true)
    device.server.put(
      'session',
      'overseer',
      session('overseer', {
        role: 'overseer',
        agentState: { state: 'blocked', since: at(-10), need: { kind: 'permission' } },
      }),
    )
    await deliver(device)
    expect(device.pool.sessionObject('overseer').word).not.toBe('needs-you')
  })

  it('has nothing of the overseer’s while I am here', async () => {
    const { overseers, notices } = await listed(false)
    expect(overseers()).toEqual([])
    expect(notices()).toHaveLength(2)
  })
})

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

  it('watches an agent on a closed task only while it works (POD-274)', async () => {
    const { screen, device } = await opened({})
    disposers.push(autorun(() => void screen.agents))
    const listed = async (stage: string, agentState: object) => {
      device.server.put(ISSUE, 'mine', issueValue('mine', { stage }))
      device.server.put('session', 's-mine', session('s-mine', { issueId: 'mine', agentState }))
      await deliver(device)
      return screen.agents.some((agent) => agent.id === 's-mine')
    }
    const idle = { state: 'idle', since: at(-10) }
    expect(await listed('in_progress', idle)).toBe(true)
    expect(await listed('done', idle)).toBe(false)
    expect(await listed('done', { state: 'blocked', since: at(-10) })).toBe(false)
    expect(await listed('done', { state: 'working', since: at(-10) })).toBe(true)
    expect(
      await listed('done', {
        ...idle,
        waitingOn: { agents: 1, commands: 0, timers: 0 },
      }),
    ).toBe(true)
    expect(await listed('review', idle)).toBe(true)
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
