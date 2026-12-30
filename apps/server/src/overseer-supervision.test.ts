/**
 * AN OVERSEER THAT HANGS, AND ONE THAT IS TOLD OF CHANGED WORDS (POD-247), on real rows: the
 * `away.watch` job run by hand, time moved by hand, the overseer's state reported as its machine
 * reports it.
 */
import { type AgentRuntimeState, SESSION_INTERRUPT_KIND, type SessionId } from '@podium/model'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LOOK_EVERY_MS, OVERSEER_STARTS } from './modules/away/away-mode'
import { overseerHoldsPushes } from './modules/away/oversight'
import { PLAN_GOES_ON_MS, RESCUE_TAKES_MS, SILENT_AFTER_MS } from './modules/away/supervise'
import { awayStatus } from './modules/overseer/reads'
import { sessionStopPartition } from './modules/sessions/interrupt-request'
import { awayFixture, disposeAwayFixtures, permission, state } from './test-support/away-fixture'
import { reportToServer } from './test-support/machine-reports'

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  await disposeAwayFixtures()
})

const HOUR = 60 * 60_000
const START = Date.now()
const iso = (ms: number) => new Date(START + ms).toISOString()

/** Away with an overseer that works; `at` looks at a moment counted from the start. */
async function supervised() {
  const f = await awayFixture()
  const mine = await f.session()
  await f.away(true)
  await f.look()
  const overseer = await f.overseer()
  const is = async (
    phase: AgentRuntimeState['phase'],
    ms = 0,
    more: Partial<AgentRuntimeState> = {},
    sessionId: SessionId = overseer,
  ) =>
    await reportToServer(f.reg, f.machineId, 'sessionAgentState', {
      sessionId,
      state: { ...state(phase, iso(ms)), ...more },
    })
  await is('working')
  /** Do something at a moment: the clock alone is moved, timers stay real. */
  const during = async <T>(ms: number, act: () => Promise<T>): Promise<T> => {
    vi.useFakeTimers({ toFake: ['Date'], now: START + ms })
    try {
      return await act()
    } finally {
      vi.useRealTimers()
    }
  }
  const at = async (ms: number) => {
    const ran = await during(ms, f.look)
    if (ran?.error) throw ran.error
  }
  return {
    ...f,
    mine,
    overseer,
    is,
    during,
    at,
    /** The run's session now, once it runs. */
    current: async () => await f.overseer(),
    says: async (text: string) => await f.submitAsPerson('overseer.write', { text }),
    holds: async () => await overseerHoldsPushes(f.store, f.me),
    presence: async () => (await awayStatus(f.store, f.me)).overseer,
    trouble: async () => (await f.known()).run?.trouble,
    /** The log's lines that no Overseer works. */
    lines: async () =>
      (await f.log()).map((entry) => entry.body).filter((body) => body.includes('No Overseer')),
    /** Every such notice there ever was is one push; these are the open ones. */
    notices: async () =>
      (await f.store.notices.listOpen(f.me, { limit: 50 })).filter(
        (one) => one.title === 'No Overseer works now',
      ),
    interrupts: async (id: SessionId = overseer) =>
      await f.store.machineCommands.openAllOfKindInPartition(
        sessionStopPartition(id),
        SESSION_INTERRUPT_KIND,
      ),
    desired: async (id: SessionId = overseer) =>
      (await f.store.sessions.getSession(id))?.lifecycle?.desired,
  }
}

describe('a prompt of the overseer’s own', () => {
  it('is allowed once or refused, never held, and what cannot be read is refused', async () => {
    const f = await supervised()
    await f.prefer('away.policy.questions', 'hold')
    await f.ask(f.overseer, 'ixn_ls', permission('ls'))
    await f.ask(f.overseer, 'ixn_blind', {
      kind: 'permission',
      payload: { v: 1, toolName: 'Bash', canAlwaysAllow: true },
    })
    await f.ask(f.overseer, 'ixn_plan', {
      kind: 'plan-approval',
      payload: { v: 1, plan: 'Rewrite it', autoAcceptOffered: false },
    })
    await f.at(1_000)
    const given = Object.fromEntries(
      (await f.answers(f.overseer)).map((effect) => {
        const { interactionId, answer } = effect.input as {
          interactionId: string
          answer: { decision: string }
        }
        return [interactionId, answer.decision]
      }),
    )
    expect(given).toEqual({ ixn_ls: 'allow-once', ixn_blind: 'deny', ixn_plan: 'reject' })
    expect(await f.store.overseer.openItems((await f.run())!)).toEqual([])
  })

  it('that Podium cannot answer is interrupted once, then its overseer is replaced', async () => {
    const f = await supervised()
    // As the live test met it: a permission dialog of Claude's own terminal.
    await f.ask(f.overseer, 'ixn_dialog', permission('ls'), 'keystroke-emulated')
    await f.is('needs_user')
    expect(await f.holds()).toBe(true)
    await f.at(1_000)
    expect(await f.interrupts()).toHaveLength(1)
    expect((await f.mail(f.overseer)).at(-1)?.body).toContain('You could not go on')
    expect(await f.store.overseer.openItems((await f.run())!)).toEqual([])
    expect(await f.answers(f.overseer)).toEqual([])
    // Nobody looks after the agents: their pushes come again at once.
    expect(await f.holds()).toBe(false)
    expect(await f.presence()).toBe('stuck')
    expect(await f.lines()).toHaveLength(1)
    expect((await f.lines())[0]).toContain('Bash: ls')
    expect(await f.notices()).toEqual([])

    // It did not help: the person hears, once.
    for (const look of [1, 2, 3]) await f.at(1_000 + look * LOOK_EVERY_MS)
    expect(await f.notices()).toHaveLength(1)
    const [notice] = await f.notices()
    expect(await f.run()).toMatchObject({ starts: 1, sessionId: f.overseer })
    expect(
      (await f.mail(f.overseer)).filter((m) => m.body.includes('could not go on')),
    ).toHaveLength(1)

    await f.at(1_000 + RESCUE_TAKES_MS)
    const run = (await f.run())!
    expect(run.starts).toBe(2)
    expect(run.sessionId).not.toBe(f.overseer)
    expect(await f.desired()).toBe('stopped')
    expect((await f.launchInput(run.sessionId!)).initialPrompt).toContain('You replace an overseer')
    expect(await f.lines()).toHaveLength(1)
    // What the former one asked is closed, and what it still asks is nobody's to answer.
    expect((await f.store.interactions.get('ixn_dialog'))?.status).toBe('expired')
    await f.ask(f.overseer, 'ixn_late', permission('git push'), 'keystroke-emulated')
    expect((await f.notices()).map((one) => one.id)).toEqual([notice!.id])

    // The new one works: the notice goes.
    await f.is('working', 0, {}, await f.current())
    await f.at(RESCUE_TAKES_MS + 2 * LOOK_EVERY_MS)
    expect(await f.notices()).toEqual([])
    expect(await f.holds()).toBe(true)
    expect(await f.store.overseer.openItems(run)).toEqual([])
  })
})

describe('an overseer whose turn failed', () => {
  it('is told to go on, and nothing more happens when it does', async () => {
    const f = await supervised()
    await f.is('errored')
    await f.at(1_000)
    expect((await f.mail(f.overseer)).at(-1)?.body).toContain('its last turn failed')
    // An interrupt could only meet the turn that this message starts.
    expect(await f.interrupts()).toEqual([])
    await f.is('working', 5_000)
    await f.at(1_000 + LOOK_EVERY_MS)
    await f.at(1_000 + RESCUE_TAKES_MS)
    expect(await f.run()).toMatchObject({ starts: 1 })
    expect(await f.trouble()).toBeUndefined()
    expect(await f.holds()).toBe(true)
    expect(await f.notices()).toEqual([])
  })

  it('is replaced twice, and then no more: said once, and words are kept', async () => {
    const f = await supervised()
    let ms = 0
    for (let start = 1; start <= OVERSEER_STARTS; start++) {
      expect((await f.run())!.starts).toBe(start)
      const session = await f.current()
      await f.is('errored', ms, {}, session)
      await f.at(ms)
      await f.at(ms + RESCUE_TAKES_MS)
      expect(await f.desired(session)).toBe('stopped')
      ms += RESCUE_TAKES_MS + 1_000
    }
    expect(await f.run()).toMatchObject({ starts: OVERSEER_STARTS })
    expect(await f.presence()).toBe('gone')
    expect(await f.holds()).toBe(false)
    const lines = await f.lines()
    expect(lines.filter((line) => line.includes('none works any more'))).toHaveLength(1)
    const [notice] = await f.notices()
    expect(notice?.body).toContain('none works any more')
    await f.at(ms + HOUR)
    await f.at(ms + 5 * HOUR)
    expect(await f.lines()).toEqual(lines)
    expect((await f.notices()).map((one) => one.id)).toEqual([notice!.id])
    expect(await f.says('Look at the docs')).toMatchObject({ result: { outcome: 'kept' } })
  })
})

describe('an overseer that ended while no machine is connected', () => {
  it('is replaced once one is, costs no start, and the person hears meanwhile', async () => {
    const f = await supervised()
    await f.exits(f.overseer)
    const machines = vi.spyOn(f.reg.services.machines, 'connectedSet')
    machines.mockResolvedValue(new Set())
    await f.at(HOUR)
    await f.at(HOUR + LOOK_EVERY_MS)
    expect(await f.run()).toMatchObject({ starts: 1 })
    expect(await f.lines()).toHaveLength(1)
    expect((await f.notices())[0]?.body).toContain('No machine with a project of yours')
    machines.mockRestore()
    await f.at(HOUR + 2 * LOOK_EVERY_MS)
    expect(await f.run()).toMatchObject({ starts: 2 })
    expect(await f.trouble()).toBeUndefined()
  })
})

describe('a silent overseer', () => {
  it('hangs only when something waits for it and nothing happens', async () => {
    const f = await supervised()
    // Hours of silence with nothing waiting are fine.
    await f.at(3 * HOUR)
    expect(await f.trouble()).toBeUndefined()

    // Then a word comes: its wait counts from there, not from the last activity.
    await f.during(3 * HOUR, async () => await f.says('Look at the docs'))
    await f.at(3 * HOUR + SILENT_AFTER_MS - 1_000)
    expect(await f.trouble()).toBeUndefined()

    // A long turn that shows activity goes on.
    await f.is('working', 3 * HOUR + SILENT_AFTER_MS - 1_000)
    await f.at(3 * HOUR + SILENT_AFTER_MS + 1_000)
    expect(await f.trouble()).toBeUndefined()

    const hung = 3 * HOUR + 2 * SILENT_AFTER_MS
    await f.at(hung)
    expect(await f.trouble()).toMatchObject({ kind: 'stuck', sessionId: f.overseer })
    expect(await f.interrupts()).toHaveLength(1)
    await f.at(hung + RESCUE_TAKES_MS)
    const run = (await f.run())!
    expect(run.starts).toBe(2)
    // The words reach the next one, and nothing is left to wake the one that was stopped.
    expect((await f.launchInput(run.sessionId!)).initialPrompt).toContain('Look at the docs')
    expect(await f.store.messages.listOpenBoundTo([f.overseer])).toEqual([])
  })
})

describe('an overseer whose plan is used up', () => {
  const RESET = 3 * HOUR
  const limit = (since: number) =>
    ['errored', since, { error: { class: 'usage_limit', retryable: false } }] as const

  it('waits for the reset without a new start, and is told to go on then', async () => {
    const f = await supervised()
    vi.spyOn(f.reg.services.afterLimit, 'offer').mockImplementation(
      async () => ({ resetsAt: iso(RESET) }) as never,
    )
    const offer = f.reg.services.afterLimit
    await f.is(...limit(0))
    await f.ask(f.mine, 'ixn_push', permission('git push'))
    for (const ms of [1_000, 20_000, HOUR, RESET, RESET + PLAN_GOES_ON_MS - 1_000]) await f.at(ms)
    // Asked once: a reading no longer names a reset that is past.
    expect(offer.offer).toHaveBeenCalledTimes(1)
    expect(await f.run()).toMatchObject({ starts: 1, sessionId: f.overseer })
    expect(await f.presence()).toBe('waiting for its plan')
    expect(await f.holds()).toBe(false)
    expect(await f.mail(f.overseer)).toEqual([])
    expect(await f.lines()).toHaveLength(1)
    expect((await f.lines())[0]).toContain('its plan is used up until')
    expect(await f.notices()).toHaveLength(1)
    // What it would have decided waits for the person.
    const kept = await f.store.overseer.openItems((await f.run())!)
    expect(kept.map((item) => item.promptId)).toEqual(['ixn_push'])

    await f.at(RESET + PLAN_GOES_ON_MS)
    expect((await f.mail(f.overseer)).at(-1)?.body).toContain('its plan has reset')
    await f.is('working', RESET + PLAN_GOES_ON_MS + 5_000)
    await f.at(RESET + PLAN_GOES_ON_MS + LOOK_EVERY_MS)
    expect(await f.run()).toMatchObject({ starts: 1 })
    expect(await f.holds()).toBe(true)
    expect(await f.notices()).toEqual([])
  })
})

describe('what the person changes while away', () => {
  const told = async (f: Awaited<ReturnType<typeof supervised>>) =>
    (await f.mail(f.overseer)).filter((m) => m.body.includes('REPLACES'))

  it('reaches the running overseer at the next look, in full and once', async () => {
    const f = await supervised()
    await f.at(1_000)
    expect(await told(f)).toEqual([])
    const until = new Date(START + 5 * HOUR).toISOString()
    await f.prefer('away.thisTime.instructions', 'The release waits for me.')
    await f.prefer('away.instructions', 'Never touch billing.')
    await f.prefer('away.thisTime.policy', { offers: 'hold' })
    await f.prefer('away.thisTime.until', until)
    await f.at(LOOK_EVERY_MS)
    await f.at(2 * LOOK_EVERY_MS)
    const [message, ...others] = await told(f)
    expect(others).toEqual([])
    for (const part of ['The release waits for me.', 'Never touch billing.', until])
      expect(message!.body).toContain(part)
    expect(message!.body).toContain('offers: waits for the person')
    // It wakes, and cuts nothing off.
    expect(message).toMatchObject({ urgency: 'next-turn', lifecycle: 'wake' })
    expect(await f.interrupts()).toEqual([])

    // Taken away again is a change too.
    await f.prefer('away.thisTime.instructions', '')
    await f.at(3 * LOOK_EVERY_MS)
    expect((await told(f)).at(-1)!.body).not.toContain('The release waits for me.')
    expect(await told(f)).toHaveLength(2)
  })

  it('reaches it when they left again before a look saw them back', async () => {
    const f = await supervised()
    await f.away(false)
    await f.prefer('away.thisTime.instructions', 'Only the docs now.')
    await f.away(true)
    await f.at(LOOK_EVERY_MS)
    expect(await f.run()).toMatchObject({ starts: 1, sessionId: f.overseer })
    expect((await told(f)).map((m) => m.body.includes('Only the docs now.'))).toEqual([true])
  })

  it('counts at once for who decides, before the overseer hears of it', async () => {
    const f = await supervised()
    await f.ask(f.mine, 'ixn_push', permission('git push'))
    await f.at(1_000)
    await f.prefer('away.thisTime.policy', { hardToUndo: 'hold' })
    const reply = await f.submit(f.overseer, 'overseer.answer', { id: 'ixn_push', options: [1] })
    expect(JSON.stringify(reply)).toContain('it waits for the person')
    expect(await f.answers(f.mine)).toEqual([])
  })
})
