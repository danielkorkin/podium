/**
 * WHAT `podium away` AND `podium overseer` SHOW (POD-164), on real rows, and a time away that ends by
 * itself: its rights, its handover and its log.
 */
import { asUserId, OVERSEER_ANSWER_IN_SESSION } from '@podium/model'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AWAY_UNTIL_PREFERENCE } from './modules/away/actor'
import { HANDOVER_TAKES_MS } from './modules/away/away-mode'
import { OVERSEER_RUN_OVER } from './modules/away/overseer-rules'
import { TIME_IS_UP_BODY } from './modules/away/overseer-text'
import { answerEffectId } from './modules/away/prompts'
import {
  awayStatus,
  type OverseenAgent,
  type OverseerPrompts,
  type OverseerStatus,
  overseerAgents,
  overseerPrompts,
  overseerStatus,
  personLog,
} from './modules/overseer/reads'
import { awayFixture, disposeAwayFixtures, permission, state } from './test-support/away-fixture'
import { reportToServer } from './test-support/machine-reports'
import { addMember } from './test-support/member-machine-fixture'
import { storeSql } from './test-support/store-sql'

const OTHER = asUserId('mem_other')
afterEach(async () => {
  vi.restoreAllMocks()
  await disposeAwayFixtures()
})

async function overseen() {
  const f = await awayFixture()
  const mine = await f.session('idle', true)
  await f.away(true)
  await f.look()
  const overseer = await f.overseer()
  const ports = { store: f.store, services: f.reg.services }
  const read = async <T>(proc: string, input: unknown = {}) => {
    const reply = await f.relay(overseer, 'overseer', proc, input)
    if (!reply.ok) throw new Error(reply.error)
    return reply.result as T
  }
  return { ...f, mine, overseer, ports, read }
}

describe('what the overseer sees', () => {
  it('lists its person’s agents by what they need, and nobody else’s', async () => {
    const f = await overseen()
    await addMember(f.store, OTHER, 'member')
    const working = await f.session('working')
    await reportToServer(f.reg, f.machineId, 'sessionAgentState', {
      sessionId: working,
      state: state('working', new Date().toISOString()),
    })
    const done = await f.session('idle')
    const agents = await f.read<OverseenAgent[]>('agents')
    expect(agents.map((one) => [one.sessionId, one.state])).toEqual([
      [f.mine, 'stuck'],
      [done, 'idle'],
      [working, 'working'],
    ])
    expect(agents[0]).toMatchObject({ issueStage: 'in_progress', why: 'it is idle' })
    expect(agents[0]!.issueRef).toBeTruthy()
    expect(
      (await f.read<OverseenAgent[]>('agents', { state: 'idle' })).map((one) => one.sessionId),
    ).toEqual([done])
    expect(await overseerAgents(f.ports, OTHER)).toEqual([])

    const later = Date.now() + 21 * 60_000
    const silent = await overseerAgents(f.ports, f.me, { state: 'stuck' }, later)
    expect(silent.find((one) => one.sessionId === working)?.why).toMatch(/silent for 2\d min/)
  })

  it('lists an agent on a closed task only while it works (POD-274)', async () => {
    const f = await overseen()
    const issueId = (await f.store.sessions.getSession(f.mine))!.issueId!
    const listed = async () =>
      (await f.read<OverseenAgent[]>('agents')).map((one) => [one.sessionId, one.state])
    expect(await listed()).toEqual([[f.mine, 'stuck']])
    // Closing stops the sessions; this one was started again since.
    await f.commit(
      async () =>
        await storeSql(f.store).run(sql`UPDATE issues SET stage = 'done' WHERE id = ${issueId}`),
    )
    expect((await f.store.sessions.getSession(f.mine))!.status).toBe('live')
    expect(await listed()).toEqual([])
    expect((await f.read<OverseerStatus>('status')).agents).toEqual({
      stuck: 0,
      idle: 0,
      working: 0,
    })
    await reportToServer(f.reg, f.machineId, 'sessionAgentState', {
      sessionId: f.mine,
      state: state('working', new Date().toISOString()),
    })
    expect(await listed()).toEqual([[f.mine, 'working']])
  })

  it('shows what it decides as it was told of it, and what is held', async () => {
    const f = await overseen()
    await f.ask(f.mine, 'ixn_push', permission('git push origin main'))
    const other = await f.session('idle')
    await f.ask(other, 'ixn_buy', permission('stripe payment_intents create --amount 5'))
    const third = await f.session('idle')
    await f.ask(third, 'ixn_easy')
    // Before the look: what it will be told of, not yet with a time.
    const [before] = (await f.read<OverseerPrompts>('prompts')).yours
    expect(before).toMatchObject({ id: 'ixn_push', sessionId: f.mine })
    expect(before!.heldAt).toBeUndefined()
    await f.look()
    const { yours, held } = await f.read<OverseerPrompts>('prompts')
    expect(yours.map((one) => one.id)).toEqual(['ixn_push'])
    expect(yours[0]!.lines.join('\n')).toContain('1) Allow once  2) Refuse')
    expect(Date.parse(yours[0]!.heldAt!)).toBeGreaterThan(Date.now())
    expect(held).toMatchObject([{ promptId: 'ixn_buy', options: ['Allow once', 'Refuse'] }])
    expect(await f.read<OverseerStatus>('status')).toMatchObject({
      away: true,
      overseer: 'working',
      sessionId: f.overseer,
      prompts: 1,
      waiting: 1,
      items: [{ promptId: 'ixn_buy' }],
    })

    // With the machine away its answer waits, and the prompt is not to be decided twice.
    f.reg.gateway.detachDaemon(f.machineId)
    await f.reg.services.effects.createInUnit(f.reg.services.away.writer, {
      id: answerEffectId('overseer-answer', 'ixn_push', 0),
      kind: 'session.answer',
      target: { kind: 'session', id: f.mine },
      input: {
        via: 'interaction',
        interactionId: 'ixn_push',
        answer: { kind: 'permission', decision: 'deny' },
      },
      createdBy: f.me,
      actor: `session:${f.overseer}`,
    })
    expect((await overseerPrompts(f.ports, f.me)).yours).toMatchObject([
      { id: 'ixn_push', answered: true },
    ])
    expect((await overseerStatus(f.ports, f.me)).prompts).toBe(0)
    const [away] = await overseerAgents(f.ports, f.me, { state: 'stuck' })
    expect(away?.why).toBe('its machine is not connected')
    expect(await overseerPrompts(f.ports, OTHER)).toEqual({ yours: [], held: [] })
  })

  it('is refused to any other agent, which may read only whether its person is away', async () => {
    const f = await overseen()
    for (const proc of ['status', 'agents', 'prompts', 'log'])
      expect((await f.relay(f.mine, 'overseer', proc, {}, true)).ok).toBe(false)
    const status = await f.relay(f.mine, 'away', 'status', {})
    expect(status.result).toMatchObject({ away: true, overseer: 'working' })
    const change = await f.submit(
      f.mine,
      'records.userPreferences.edit',
      { id: f.me, patch: { 'away.enabled': false } },
      true,
    )
    expect(change.ok && (change.result as { outcome: string }).outcome === 'applied').toBe(false)
  })
})

describe('what a person sees', () => {
  it('is their own run, and after it the last one with its handover', async () => {
    const f = await awayFixture()
    await addMember(f.store, OTHER, 'member')
    expect(await personLog(f.store, f.me, {})).toBeNull()
    expect(await awayStatus(f.store, f.me)).toMatchObject({ away: false, overseer: 'none' })
    const mine = await f.session('idle')
    await f.ask(mine, 'ixn_1')
    await f.prefer('away.thisTime.policy', { questions: 'hold' })
    await f.away(true)
    await f.look()
    const overseer = await f.overseer()
    expect(await awayStatus(f.store, f.me)).toMatchObject({
      policy: { questions: 'hold', plans: 'accept' },
      thisTimePolicy: { questions: 'hold' },
      waiting: 1,
    })
    expect(await personLog(f.store, OTHER, {})).toBeNull()
    expect(await overseerStatus({ store: f.store, services: f.reg.services }, OTHER)).toMatchObject(
      { away: false, items: [], agents: { stuck: 0, idle: 0, working: 0 } },
    )
    await f.away(false)
    await f.look()
    await f.submit(overseer, 'overseer.handover', { handover: 'All done.' })
    await f.look()
    expect(await personLog(f.store, f.me, {})).toMatchObject({
      handover: 'All done.',
      endedAt: expect.any(String),
    })
  })

  it('answers a held prompt by the number or the words of an option it shows', async () => {
    for (const answer of ['1', 'Allow once']) {
      const f = await awayFixture()
      const mine = await f.session('idle')
      await f.ask(mine, 'ixn_1', permission('git push'))
      await f.prefer('away.policy.hardToUndo', 'hold')
      await f.away(true)
      await f.look()
      const [item] = (await personLog(f.store, f.me, {}))!.items
      const sent = await f.submitAsPerson('overseer.answerItem', { item: item!.entryId, answer })
      expect(sent.outcome).toBe('applied')
      expect((await f.answers(mine)).map((one) => one.input)).toMatchObject([
        { answer: { kind: 'permission', decision: 'allow-once' } },
      ])
    }
  })

  it('offers no answer to a prompt only its terminal can answer, and says where it is', async () => {
    const f = await awayFixture()
    const mine = await f.session('idle')
    await f.ask(mine, 'ixn_1', permission('git status'), 'keystroke-emulated')
    await f.away(true)
    await f.look()
    const [item] = (await personLog(f.store, f.me, {}))!.items
    expect(item).toMatchObject({ kind: 'held', needs: OVERSEER_ANSWER_IN_SESSION })
    expect(item?.options).toBeUndefined()
    const sent = await f.submitAsPerson('overseer.answerItem', {
      item: item!.entryId,
      answer: 'Allow once',
    })
    const said = JSON.stringify(sent)
    expect(said).toContain('only in the session itself')
    expect(said).toContain(mine)
    expect(said).not.toMatch(/POD-\d/)
    // It waits as before.
    expect((await personLog(f.store, f.me, {}))!.items).toHaveLength(1)
  })

  it('tells the overseer the option, not its number', async () => {
    const f = await overseen()
    const left = await f.submit(f.overseer, 'overseer.block', {
      text: 'Which domain?',
      why: 'It costs money.',
      options: ['example.com', 'example.org'],
    })
    const { item } = (left.result as { result: { item: string } }).result
    await f.submitAsPerson('overseer.answerItem', { item, answer: '2' })
    const mail = await f.store.messages.listMessagesFor({ kind: 'session', id: f.overseer })
    expect(mail.some((one) => one.body === 'About “Which domain?”: example.org')).toBe(true)
  })
})

describe('an overseer from before the update', () => {
  it('is said to be one, for as long as it is there', async () => {
    const f = await awayFixture()
    const former = await f.session('working', true)
    await f.away(true)
    const presence = async () => (await awayStatus(f.store, f.me)).overseer
    expect(await presence()).toBe('starting')
    const { issueId } = (await f.store.sessions.getSession(former))!
    await f.knows({
      overseer: { sessionId: former, issueId: issueId!, starts: 1, startedAt: Date.now() },
      reports: {},
      prompts: {},
    })
    expect(await presence()).toBe('from before the update')
    await f.exits(former)
    expect(await presence()).toBe('starting')
  })
})

describe('a time away with an end', () => {
  const END = 60 * 60_000
  const ending = async () => {
    const f = await overseen()
    const until = Date.now() + END
    await f.prefer(AWAY_UNTIL_PREFERENCE, new Date(until).toISOString())
    const at = (ms: number) => vi.spyOn(Date, 'now').mockReturnValue(ms)
    const scope = async () =>
      (await f.reg.live.sessions.capabilityForSession(f.overseer)).scope.kind
    return { ...f, until, at, scope }
  }

  it('takes the overseer’s rights at that moment, before any look', async () => {
    const f = await ending()
    f.at(f.until - 1)
    expect(await f.scope()).toBe('oversight')
    f.at(f.until)
    expect(await f.scope()).toBe('none')
    vi.restoreAllMocks()
    await f.prefer(AWAY_UNTIL_PREFERENCE, new Date(Date.now() - 1).toISOString())
    for (const [router, proc, input] of [
      ['sessions', 'sendText', { sessionId: f.mine, text: 'Go on.' }],
      ['overseer', 'prompts', {}],
    ] as const)
      expect((await f.relay(f.overseer, router, proc, input, true)).error).toContain(
        OVERSEER_RUN_OVER,
      )
    expect(await awayStatus(f.store, f.me)).toMatchObject({ away: false })
    // Nobody hears them: it is kept for the next one.
    expect(await f.submitAsPerson('overseer.write', { text: 'Hi' })).toMatchObject({
      result: { outcome: 'kept' },
    })
  })

  it('ends like any other: the switch off, the end forgotten, a handover, the log says why', async () => {
    const f = await ending()
    f.at(f.until - 1)
    await f.look()
    expect(await f.store.settings.preferenceFor(f.me, 'away.enabled')).toBe(true)
    f.at(f.until)
    await f.look()
    const chosen = await f.store.settings.userPreferences.getFor(f.me)
    expect(chosen.get('away.enabled')).toBe(false)
    expect(chosen.has(AWAY_UNTIL_PREFERENCE)).toBe(false)
    expect((await f.mail(f.overseer)).at(-1)?.body).toBe(TIME_IS_UP_BODY)
    expect((await f.log()).at(-1)).toMatchObject({
      kind: 'noted',
      body: 'Away mode ended by itself, at the time you set.',
    })
    f.at(f.until + HANDOVER_TAKES_MS + 1_000)
    await f.look()
    expect(await f.run()).toBeUndefined()
    expect(await f.job()).toBeUndefined()
  })

  it('goes on when the end is moved while the look that would end it runs', async () => {
    const f = await ending()
    f.at(f.until)
    const { settings } = f.store
    const read = settings.preferenceFor.bind(settings)
    let moved = false
    vi.spyOn(settings, 'preferenceFor').mockImplementation(async (user, key) => {
      const value = await read(user, key)
      if (key === AWAY_UNTIL_PREFERENCE && !moved) {
        moved = true
        await f.prefer(key, new Date(f.until + END).toISOString())
      }
      return value
    })
    await f.look()
    expect(moved).toBe(true)
    expect(await read(f.me, 'away.enabled')).toBe(true)
    expect(await read(f.me, AWAY_UNTIL_PREFERENCE)).toBe(new Date(f.until + END).toISOString())
    expect((await f.run())?.handoverAskedAt).toBeNull()
    expect((await f.log()).some((one) => one.body.includes('ended by itself'))).toBe(false)
    expect(await f.job()).toBeDefined()
    expect(await f.scope()).toBe('oversight')
  })

  it('goes on when the end is moved before it comes', async () => {
    const f = await ending()
    await f.prefer(AWAY_UNTIL_PREFERENCE, new Date(f.until + END).toISOString())
    f.at(f.until)
    await f.look()
    expect(await f.scope()).toBe('oversight')
    expect((await f.run())?.handoverAskedAt).toBeNull()
  })
})
