/**
 * THE OVERSEER'S LOG, ITEMS, PUSH AND MESSAGES (POD-163) on real rows, each command sent as the
 * agent's CLI or the person's app sends it.
 */
import { asUserId, type SessionId } from '@podium/model'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { overseerHoldsPushes } from './modules/away/oversight'
import { createJobKinds } from './modules/jobs/kinds'
import { defineOverseerPushJob } from './modules/overseer/job'
import { NOTE_PREFERENCE } from './modules/overseer/person'
import { OVERSEER_PUSH_JOB, PUSH_GAP_MS } from './modules/overseer/push'
import { STARTING_MONITORS } from './modules/overseer/starting-monitors'
import { awayFixture, disposeAwayFixtures, state } from './test-support/away-fixture'
import { runJobNow } from './test-support/jobs'
import { reportToServer } from './test-support/machine-reports'
import { addMember } from './test-support/member-machine-fixture'

const OTHER = asUserId('mem_other')
afterEach(async () => {
  vi.restoreAllMocks()
  await disposeAwayFixtures()
})

type Reply = { ok: boolean; error?: string; result?: unknown }
const said = (reply: Reply) => `${reply.error ?? ''}${JSON.stringify(reply.result ?? '')}`
const resultOf = <T>(reply: Reply): T => {
  const answer = reply.result as { outcome?: string; result?: T } | undefined
  if (!reply.ok || answer?.outcome !== 'applied') throw new Error(said(reply))
  return answer.result as T
}
const refused = (reply: Reply) =>
  !reply.ok || (reply.result as { outcome?: string })?.outcome === 'rejected'

interface Told {
  ok: boolean
  told: { to: string; ok: boolean; sessionId?: string; reason?: string }[]
}

async function overseen(onTask = true) {
  const f = await awayFixture()
  const mine = await f.session('idle', onTask)
  await f.away(true)
  await f.look()
  const overseer = await f.overseer()
  await f.react()
  const pushKinds = createJobKinds()
  defineOverseerPushJob(pushKinds)
  const pushJob = async () =>
    await f.store.database.jobs.get(f.store.workspaceId, OVERSEER_PUSH_JOB.kind, f.me)
  return {
    ...f,
    mine,
    overseer,
    /** The run's session now, once it runs. */
    current: f.overseer,
    does: async <T = { item: string }>(name: string, input: unknown) =>
      resultOf<T>(await f.submit(overseer, `overseer.${name}`, input)),
    tells: async (to: string[], text = 'Go on.', more: object = {}) =>
      resultOf<Told>(await f.submit(overseer, 'overseer.tell', { to, text, ...more })),
    says: async (name: string, input: unknown) => {
      const reply = await f.submitAsPerson(`overseer.${name}`, input)
      if (reply.outcome !== 'applied') throw new Error(JSON.stringify(reply))
      return reply.result as Record<string, unknown>
    },
    entry: async (id: string) => (await f.store.overseer.entriesByIds([id]))[0]!,
    held: async (promptId: string | null = null, sessionId: SessionId = mine) => {
      const { result } = await f.commit(
        async () =>
          await f.store.overseer.append(
            (await f.run())!,
            { kind: 'held', body: 'Buy a domain?', state: 'open', sessionId, promptId },
            new Date().toISOString(),
          ),
      )
      return result
    },
    pushJob,
    push: async () =>
      await runJobNow(f.store.database, pushKinds, {
        kind: OVERSEER_PUSH_JOB.kind,
        workspace: f.store.workspaceId,
        key: f.me,
      }),
    notices: async () =>
      (await f.store.notices.listOpen(f.me, { limit: 50 })).filter(
        (one) => one.kind === 'overseer-blocked',
      ),
    received: async (id: SessionId) =>
      await f.store.messages.listMessagesFor({ kind: 'session', id }),
  }
}

describe('the log', () => {
  it('takes lines about the person’s own sessions and tasks, and is read back', async () => {
    const f = await overseen()
    await addMember(f.store, OTHER, 'member')
    const { item } = await f.does('note', { text: 'The build is green.' })
    await f.does('decided', { text: 'Took Postgres.', sessionId: f.mine })
    await f.does('moved', { text: 'Sent it on.' })
    await f.does('say', { text: 'Will do.' })
    const lines = (await f.log()).filter((one) => one.kind !== 'accepted')
    expect(lines.map((one) => one.kind)).toEqual(['noted', 'decided', 'moved', 'said'])
    const { issueId } = (await f.store.sessions.getSession(f.mine))!
    expect(lines[1]).toMatchObject({ sessionId: f.mine, issueId })

    const log = await f.relay(f.overseer, 'overseer', 'log', { since: item })
    expect((log.result as { entries: { kind: string }[] }).entries.map((e) => e.kind)).toEqual([
      'decided',
      'moved',
      'said',
    ])
    expect(
      refused(await f.submit(f.overseer, 'overseer.note', { text: 'x', sessionId: 'no' })),
    ).toBe(true)
    expect(refused(await f.submit(f.overseer, 'overseer.note', { text: 'x', issue: 'no' }))).toBe(
      true,
    )
  })

  it('is no other agent’s, no person’s, and closed once the person is back', async () => {
    const f = await overseen()
    expect(refused(await f.submit(f.mine, 'overseer.note', { text: 'Me too' }))).toBe(true)
    expect((await f.relay(f.mine, 'overseer', 'log', {})).ok).toBe(false)
    expect((await f.submitAsPerson('overseer.note', { text: 'Me' })).outcome).toBe('rejected')
    expect(refused(await f.submit(f.overseer, 'overseer.write', { text: 'Me' }))).toBe(true)
    await f.away(false)
    for (const [name, input] of [
      ['note', { text: 'Late' }],
      ['block', { text: 'Late', why: 'Late' }],
      ['tell', { to: [f.mine], text: 'Late' }],
    ] as const)
      expect(refused(await f.submit(f.overseer, `overseer.${name}`, input))).toBe(true)
  })
})

describe('what is blocked on the person', () => {
  const need = (text: string) => ({ text, why: 'Only you have it.' })

  it('pushes once, then what came in between as one, fifteen minutes later', async () => {
    const f = await overseen()
    const { item: key } = await f.does('block', need('A key'))
    await f.react()
    expect((await f.push())?.error).toBeUndefined()
    expect(await f.notices()).toMatchObject([
      {
        title: 'Needs you: A key',
        body: 'Only you have it.',
        subjectId: f.overseer,
        subjectAnchor: key,
      },
    ])
    const [first] = await f.notices()

    const { item: payment } = await f.does('block', need('A payment'))
    await f.does('block', need('A sign-in'))
    await f.react()
    const waiting = (await f.pushJob())!
    expect(waiting.dueAt! - Date.now()).toBeGreaterThan(PUSH_GAP_MS - 60_000)
    expect((await f.notices()).map((one) => one.id)).toEqual([first!.id])

    await f.push()
    const [second, ...more] = await f.notices()
    expect(more).toEqual([])
    expect(second).toMatchObject({ title: '3 things need you', subjectAnchor: payment })
    expect(second!.id).not.toBe(first!.id)
    // The gap runs out with nothing new.
    await f.push()
    expect(await f.pushJob()).toBeUndefined()
    expect((await f.notices()).map((one) => one.id)).toEqual([second!.id])
  })

  it('never pushes what is held, until it is raised', async () => {
    const f = await overseen()
    const held = await f.held()
    await f.react()
    expect(await f.pushJob()).toBeUndefined()
    await f.does('block', { item: held.id })
    expect(await f.entry(held.id)).toMatchObject({ kind: 'blocked', state: 'open' })
    await f.react()
    await f.push()
    expect(await f.notices()).toMatchObject([{ title: 'Needs you: Buy a domain?' }])
    expect(refused(await f.submit(f.overseer, 'overseer.block', { item: held.id }))).toBe(true)
  })

  it('takes its notice away once nothing is blocked, and when the person is back', async () => {
    const f = await overseen()
    const { item } = await f.does('block', need('A key'))
    await f.react()
    await f.push()
    await f.does('clear', { item })
    await f.react()
    expect(await f.entry(item)).toMatchObject({ state: 'cleared' })
    expect(await f.notices()).toEqual([])
    expect(refused(await f.submit(f.overseer, 'overseer.clear', { item }))).toBe(true)

    await f.does('block', need('A payment'))
    await f.react()
    await f.push()
    expect(await f.notices()).toHaveLength(1)
    await f.away(false)
    await f.look()
    await f.react()
    expect(await f.notices()).toEqual([])
  })
})

describe('the overseer’s messages', () => {
  it('reach a session or a task’s, wake it, and name the overseer and the person', async () => {
    const f = await overseen()
    const { issueId } = (await f.store.sessions.getSession(f.mine))!
    const sent = await f.tells([issueId!, 'nothing-here'], 'Run the tests.', { expectReply: true })
    expect(sent.ok).toBe(false)
    expect(sent.told).toMatchObject([
      { ok: true, sessionId: f.mine },
      { to: 'nothing-here', ok: false, reason: 'there is no such session or task' },
    ])
    const message = (await f.received(f.mine)).find((one) => one.body === 'Run the tests.')!
    expect(message).toMatchObject({ fromName: 'overseer', lifecycle: 'wake', urgency: 'next-turn' })
    const name = (await f.store.users.get(f.me))!.displayName
    expect(await f.reg.services.messages.fromLabel(message)).toBe(
      `the overseer, for ${name}, who is away`,
    )
  })

  it('refuse a third with nothing done since, and go on after activity', async () => {
    const f = await overseen()
    expect((await f.tells([f.mine], 'One')).ok).toBe(true)
    expect((await f.tells([f.mine], 'Two')).ok).toBe(true)
    const third = await f.tells([f.mine], 'Three')
    expect(third.told[0]).toMatchObject({ ok: false })
    expect(third.told[0]!.reason).toContain('nothing since')
    await reportToServer(f.reg, f.machineId, 'sessionAgentState', {
      sessionId: f.mine,
      state: state('working', new Date(Date.now() + 1_000).toISOString()),
    })
    expect((await f.tells([f.mine], 'Four')).ok).toBe(true)
  })

  it('reach no session of another member', async () => {
    const f = await overseen()
    await addMember(f.store, OTHER, 'admin')
    await f.commit(
      async () =>
        await f.store.grants.upsert({
          resourceKind: 'machine',
          resourceId: f.machineId,
          grantee: OTHER,
          verb: 'use',
          owner: f.me,
          visibility: 'owned-compute',
          createdAt: '2026-12-01T00:00:00.000Z',
          actorKind: 'user',
          actorId: f.me,
          onBehalfOf: f.me,
        }),
    )
    const theirs = await f.session('idle', true, OTHER)
    expect((await f.tells([theirs])).ok).toBe(false)
    expect((await f.received(theirs)).length).toBe(0)
  })

  it('are woken by an answer', async () => {
    const f = await overseen()
    await f.tells([f.mine], 'Is it done?', { expectReply: true })
    const asked = (await f.received(f.mine)).find((one) => one.body === 'Is it done?')!
    const reply = await f.relay(f.mine, 'messages', 'reply', { id: asked.id, body: 'Yes.' })
    expect(reply.ok, said(reply)).toBe(true)
    const back = (await f.received(f.overseer)).find((one) => one.body === 'Yes.')
    expect(back).toMatchObject({ lifecycle: 'wake', urgency: 'next-turn' })
  })
})

describe('the person’s words', () => {
  it('reach the working overseer at once, as theirs, and stay in the log', async () => {
    const f = await overseen()
    expect(await f.says('write', { text: 'Leave billing alone.' })).toMatchObject({
      outcome: 'heard',
    })
    const got = (await f.received(f.overseer)).find((one) => one.body === 'Leave billing alone.')
    expect(got).toMatchObject({ fromKind: 'operator', lifecycle: 'wake' })
    expect((await f.log()).at(-1)).toMatchObject({ kind: 'asked', body: 'Leave billing alone.' })
  })

  it('wait for an overseer that is starting', async () => {
    const f = await awayFixture()
    await f.session()
    await f.away(true)
    const { late } = await f.starting()
    const reply = await f.submitAsPerson('overseer.write', { text: 'Start with login.' })
    expect(reply).toMatchObject({ outcome: 'applied', result: { outcome: 'kept' } })
    await f.appears(late)
    await f.look()
    await f.look()
    const got = await f.store.messages.listMessagesFor({ kind: 'session', id: late })
    expect(got.filter((one) => one.body === 'Start with login.')).toHaveLength(1)
  })

  it('no overseer heard before the person was back are kept for the next one', async () => {
    const f = await awayFixture()
    await f.session()
    await f.away(true)
    const { late } = await f.starting()
    await f.submitAsPerson('overseer.write', { text: 'Start with login.' })
    await f.away(false)
    await f.look()
    await f.appears(late)
    await f.look()
    expect(await f.run()).toBeUndefined()
    expect(await f.store.settings.preferenceFor(f.me, NOTE_PREFERENCE)).toBe('Start with login.')
  })

  it('written while present are the next run’s', async () => {
    const f = await awayFixture()
    await f.session()
    await f.submitAsPerson('overseer.write', { text: 'First login.' })
    await f.submitAsPerson('overseer.write', { text: 'Then billing.' })
    await f.away(true)
    await f.look()
    const overseer = await f.overseer()
    await f.look()
    // In its first message, and not once more as one of their own.
    const { initialPrompt } = await f.launchInput(overseer)
    expect(initialPrompt).toContain('First login.\n\nThen billing.')
    const got = await f.store.messages.listMessagesFor({ kind: 'session', id: overseer })
    expect(got.filter((one) => one.body === 'First login.\n\nThen billing.')).toEqual([])
    expect(await f.store.settings.preferenceFor(f.me, NOTE_PREFERENCE)).toBe('')
  })
})

describe('answering an item', () => {
  it('answers its prompt as the person, and the overseer otherwise', async () => {
    const f = await overseen()
    await f.ask(f.mine, 'ixn_held')
    const held = await f.held('ixn_held')
    const answered = await f.says('answerItem', { item: held.id, answer: 'Redis' })
    expect(answered).toMatchObject({ to: 'prompt' })
    const [effect] = await f.answers(f.mine)
    expect(effect).toMatchObject({
      actor: f.me,
      input: { answer: { kind: 'question', selections: [{ optionIndices: [1] }] } },
    })
    expect(await f.entry(held.id)).toMatchObject({ state: 'answered', answer: 'Redis' })

    const { item } = await f.does('block', { text: 'Which domain?', why: 'It costs money.' })
    expect(await f.says('answerItem', { item, answer: 'example.com' })).toEqual({ to: 'overseer' })
    const got = (await f.received(f.overseer)).find((one) => one.body.includes('example.com'))
    expect(got).toMatchObject({ fromKind: 'operator', body: 'About “Which domain?”: example.com' })
    const again = await f.submitAsPerson('overseer.answerItem', { item, answer: 'other.com' })
    expect(again.outcome).toBe('rejected')
  })

  it('takes the action of an offer it stands for', async () => {
    const f = await overseen()
    await f.offer(f.mine)
    const at = await f.store.sessions.offerCreatedAt(f.mine)
    const held = await f.held(`offer:${f.mine}:${at}`)
    await f.says('answerItem', { item: held.id, answer: 'merge' })
    const got = (await f.received(f.mine)).filter((one) => one.body.includes('Merge it now'))
    expect(got).toMatchObject([{ fromKind: 'operator' }])
  })

  it('is refused to another member, and changes nothing', async () => {
    const f = await overseen()
    await addMember(f.store, OTHER, 'admin')
    const held = await f.held()
    const input = { item: held.id, answer: 'Yes' }
    expect((await f.submitAsPerson('overseer.answerItem', input, OTHER)).outcome).toBe('rejected')
    expect(await f.entry(held.id)).toMatchObject({ state: 'open' })
  })
})

describe('what an overseer starts with', () => {
  it('has its monitors at every start, once', async () => {
    const f = await overseen()
    const events = async (id: SessionId) =>
      (await f.store.events.listSubscriptions({ subscriberId: id })).map((one) => one.event).sort()
    const all = STARTING_MONITORS.map((one) => one.event).sort()
    expect(await events(f.overseer)).toEqual(all)
    await f.react()
    expect(await events(f.overseer)).toEqual(all)
    expect(await events(f.mine)).toEqual([])
    await f.exits(f.overseer)
    await f.look()
    const next = await f.current()
    await f.react()
    expect(next).not.toBe(f.overseer)
    expect(await events(next)).toEqual(all)
    expect(await events(f.overseer)).toEqual([])
  })
})

describe('the ordinary pushes about the person’s agents', () => {
  it('are held only while an overseer works for that person', async () => {
    const f = await overseen()
    const holds = async (user = f.me) => await overseerHoldsPushes(f.store, user)
    expect(await holds()).toBe(true)
    expect(await holds(OTHER)).toBe(false)
    const reports = async (phase: 'errored' | 'working') =>
      await reportToServer(f.reg, f.machineId, 'sessionAgentState', {
        sessionId: f.overseer,
        state: state(phase, new Date().toISOString()),
      })
    await reports('errored')
    expect(await holds()).toBe(false)
    await reports('working')
    expect(await holds()).toBe(true)
    // Its plan is used up and the harness shows its menu: it is no error, and nobody hears.
    await reportToServer(f.reg, f.machineId, 'sessionAgentState', {
      sessionId: f.overseer,
      state: {
        ...state('needs_user', new Date().toISOString()),
        need: { kind: 'question', summary: "You've hit your usage limit" },
      },
    })
    expect(await holds()).toBe(false)
    await reports('working')
    expect(await holds()).toBe(true)
    await f.exits(f.overseer)
    expect(await holds()).toBe(false)
  })

  it('go out once the person is back, and when none could start', async () => {
    const f = await overseen()
    await f.away(false)
    expect(await overseerHoldsPushes(f.store, f.me)).toBe(false)
    const g = await awayFixture()
    await g.session()
    await g.away(true)
    expect(await overseerHoldsPushes(g.store, g.me)).toBe(false)
    await g.starting()
    expect(await overseerHoldsPushes(g.store, g.me)).toBe(false)
  })
})
