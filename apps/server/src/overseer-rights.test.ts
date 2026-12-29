/**
 * WHAT THE OVERSEER REACHES (POD-154), over the relay its CLI uses: its own person's sessions and
 * tasks while its run is open, and nothing after. The list of commands is `overseer-rules.test.ts`.
 */
import { asUserId, type IssueId, type SessionId } from '@podium/model'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OVERSEER_RUN_OVER } from './modules/away/overseer-rules'
import { deliverDue } from './modules/monitors/delivery'
import { memberFacts } from './store/fixtures/test-support'
import { awayFixture, disposeAwayFixtures, permission } from './test-support/away-fixture'
import { addMember } from './test-support/member-machine-fixture'
import { endOfStart, machineRunsStarted, runStarted } from './test-support/session-run'
import { runStewardPoll } from './test-support/steward-poll'

afterEach(async () => await disposeAwayFixtures())

const OTHER = asUserId('usr_other')

/** The person is away, their overseer runs, and they have one session on a task. */
async function overseen() {
  const f = await awayFixture()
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
  const mine = await f.session('idle', true)
  const theirs = await f.session('idle', true, OTHER)
  const issueOf = async (id: SessionId) => (await f.store.sessions.getSession(id))!.issueId!
  const task = await issueOf(mine)
  const theirTask = await issueOf(theirs)
  await f.away(true)
  await f.look()
  const overseer = await f.overseer()
  const scope = async (id: SessionId = overseer) =>
    (await f.reg.live.sessions.capabilityForSession(id)).scope
  const send = async (to: string, outsideScope = false) =>
    await f.relay(overseer, 'messages', 'send', { to, body: 'Go on with your task.' }, outsideScope)
  return { ...f, mine, theirs, task, theirTask, overseer, scope, send }
}

type Overseen = Awaited<ReturnType<typeof overseen>>

/** Refused, whether the door threw or the entry point answered. */
const refused = (reply: { ok: boolean; result?: unknown }): boolean =>
  !reply.ok || (reply.result as { outcome?: string } | undefined)?.outcome === 'rejected'

const said = (reply: { error?: string | undefined; result?: unknown }): string =>
  `${reply.error ?? ''}${JSON.stringify(reply.result ?? '')}`

/** `status` takes any reference to a session, the others its id. */
const target = (proc: string, id: SessionId) =>
  proc === 'status' ? { ref: id } : { sessionId: id }

/** Every way it acts for its person. */
const acts = (f: Overseen) => ({
  read: () => f.relay(f.overseer, 'sessions', 'read', { sessionId: f.mine }, true),
  status: () => f.relay(f.overseer, 'sessions', 'status', { ref: f.mine }, true),
  message: () => f.send(f.mine, true),
  type: () =>
    f.relay(f.overseer, 'sessions', 'sendText', { sessionId: f.mine, text: 'Go on.' }, true),
  stop: () => f.relay(f.overseer, 'sessions', 'stop', { sessionId: f.mine }, true),
  comment: () =>
    f.relay(f.overseer, 'issues', 'addComment', { id: f.task, body: 'Looks done.' }, true),
  stage: () =>
    f.relay(f.overseer, 'issues', 'update', { id: f.task, patch: { stage: 'review' } }, true),
})

const expectNoRights = async (f: Overseen) => {
  expect(await f.scope()).toEqual({ kind: 'none' })
  for (const [name, act] of Object.entries(acts(f))) {
    const reply = await act()
    expect([name, refused(reply)], said(reply)).toEqual([name, true])
  }
  expect((await f.store.sessions.getSession(f.mine))?.status).toBe('live')
}

describe('a monitor of all of the person’s work', () => {
  const MINE = { event: 'session.finished', source: { kind: 'mine', ref: '' }, groupMs: 0 }
  async function watching() {
    const f = await overseen()
    // Monitors hear of a turn's end from the steward's poll, whose first run only marks its place.
    const settings = await f.store.settings.getSettings()
    await f.store.settings.setSettings({
      ...settings,
      steward: { ...settings.steward, enabled: true },
    })
    await runStewardPoll(f.store, f.reg.services)
    const add = async (as: SessionId = f.overseer) =>
      await f.relay(as, 'issues', 'subscriptionAdd', MINE)
    /** A session's turn ends, the log is read, and what is due is sent. */
    const finish = async (sessionId: SessionId) => {
      await f.store.events.appendEvent({
        ts: new Date().toISOString(),
        kind: 'session.phase',
        subject: sessionId,
        payload: { phase: 'idle', verdict: 'done' },
      })
      await runStewardPoll(f.store, f.reg.services)
    }
    const told = async () => {
      await f.commit(
        async () =>
          await deliverDue(
            f.reg.services.monitors.delivery,
            { subscriberKind: 'session', subscriberId: f.overseer },
            200,
          ),
      )
      const mail = await f.store.messages.listMessagesFor({ kind: 'session', id: f.overseer })
      return mail.filter((m) => m.fromName === 'monitor').length
    }
    const held = async () => await f.store.events.listSubscriptions({ subscriberId: f.overseer })
    const notices = async () => {
      const [monitor] = await held()
      return (await f.store.monitorNotices.recent(monitor!.id, 10)).map((n) => n.state)
    }
    return { ...f, add, finish, told, held, notices }
  }

  it('is the overseer’s to add, and no other agent’s', async () => {
    const f = await watching()
    const other = await f.add(f.mine)
    expect(refused(other)).toBe(true)
    expect(said(other)).toContain('away-mode overseer')
    const added = await f.add()
    expect(refused(added), said(added)).toBe(false)
    await f.finish(f.mine)
    expect(await f.told()).toBe(1)
    // Another member's session is not the person's work.
    await f.finish(f.theirs)
    expect(await f.told()).toBe(1)
  })

  it('is silent and refused as soon as the person is back, and gone with the run', async () => {
    const f = await watching()
    expect(refused(await f.add())).toBe(false)
    await f.finish(f.mine)
    // Saved before they came back, due after.
    expect(await f.notices()).toEqual(['pending'])
    await f.away(false)
    expect((await f.run())?.endedAt).toBeNull()
    expect(await f.told()).toBe(0)
    expect(await f.notices()).toEqual(['dropped'])
    expect(refused(await f.add())).toBe(true)

    await f.look()
    const left = await f.submit(f.overseer, 'overseer.handover', { handover: 'Done.' })
    expect(refused(left), said(left)).toBe(false)
    await f.look()
    expect(await f.run()).toBeUndefined()
    expect(await f.held()).toEqual([])
    await f.finish(f.mine)
    expect(await f.told()).toBe(0)
    expect(refused(await f.add())).toBe(true)
  })
})

describe('while the run is open', () => {
  it('reads, messages and stops its person’s sessions without a confirmation', async () => {
    const f = await overseen()
    expect(await f.scope()).toEqual({ kind: 'oversight', userId: f.me })
    for (const proc of ['status', 'read']) {
      const reply = await f.relay(f.overseer, 'sessions', proc, target(proc, f.mine))
      expect([proc, reply.ok, reply.error]).toEqual([proc, true, undefined])
    }
    const typed = await f.relay(f.overseer, 'sessions', 'sendText', {
      sessionId: f.mine,
      text: 'Go on.',
    })
    expect(refused(typed), said(typed)).toBe(false)
    const sent = await f.send(f.mine)
    expect(refused(sent), said(sent)).toBe(false)
    const stopped = await f.relay(f.overseer, 'sessions', 'stop', { sessionId: f.mine })
    expect(refused(stopped), said(stopped)).toBe(false)
  })

  it('comments on and moves its person’s task, and never closes it', async () => {
    const f = await overseen()
    const patch = async (stage: string, confirmed = false) =>
      await f.relay(f.overseer, 'issues', 'update', { id: f.task, patch: { stage } }, confirmed)
    const comment = await f.relay(f.overseer, 'issues', 'addComment', {
      id: f.task,
      body: 'Tests pass; moving to review.',
    })
    expect(refused(comment), said(comment)).toBe(false)
    const moved = await patch('review')
    expect(refused(moved), said(moved)).toBe(false)
    expect(refused(await patch('done', true))).toBe(true)
    for (const proc of ['close', 'archive', 'delete'])
      expect(refused(await f.relay(f.overseer, 'issues', proc, { id: f.task }, true))).toBe(true)
    expect(await f.store.issues.getIssue(f.task)).toMatchObject({
      stage: 'review',
      archived: false,
    })
  })

  it('leaves proposals to people', async () => {
    const f = await overseen()
    await f.commit(async (scope) => {
      const row = (await f.store.issues.getIssue(f.task))!
      await f.store.issues.upsertIssue(scope, { ...row, stage: 'proposed' })
    })
    for (const [proc, input] of [
      ['update', { id: f.task, patch: { stage: 'in_progress' } }],
      ['promote', { id: f.task }],
    ] as const)
      expect([proc, refused(await f.relay(f.overseer, 'issues', proc, input, true))]).toEqual([
        proc,
        true,
      ])
    // A start answers with its record; the run of that record refuses it.
    const start = await f.relay(f.overseer, 'issues', 'start', { id: f.task }, true)
    const { effectId } = start.result as { effectId: string }
    const ended = await endOfStart(f.reg, effectId)
    expect(ended).toMatchObject({ status: 'failed', error: { code: 'FORBIDDEN' } })
    expect((await f.store.issues.getIssue(f.task))?.stage).toBe('proposed')
  })

  it('works on no task that is not the person’s, confirmed or not', async () => {
    const f = await overseen()
    const sessions = async () => (await f.store.sessions.loadSessions()).length
    const before = await sessions()
    const stageOf = async () => (await f.store.issues.getIssue(f.theirTask))?.stage
    const stage = await stageOf()
    // Every task has an owner; the model's rule test covers one without.
    for (const confirmed of [false, true])
      for (const [router, proc, input] of [
        ['issues', 'update', { id: f.theirTask, patch: { stage: 'review' } }],
        ['issues', 'addComment', { id: f.theirTask, body: 'Go on.' }],
        ['issues', 'start', { id: f.theirTask }],
        ['messages', 'spawnAgent', { issue: f.theirTask, prompt: 'Do it.' }],
      ] as const) {
        const reply = await f.relay(f.overseer, router, proc, input, confirmed)
        expect([confirmed, proc, refused(reply)], said(reply)).toEqual([confirmed, proc, true])
      }
    expect(await stageOf()).toBe(stage)
    expect(await sessions()).toBe(before)
  })

  it('reaches no session of another member, confirmed or not', async () => {
    const f = await overseen()
    for (const confirmed of [false, true]) {
      for (const proc of ['status', 'read', 'stop']) {
        const input = target(proc, f.theirs)
        const reply = await f.relay(f.overseer, 'sessions', proc, input, confirmed)
        expect([proc, refused(reply)], said(reply)).toEqual([proc, true])
      }
      expect(refused(await f.send(f.theirs, confirmed))).toBe(true)
      expect(refused(await f.send(f.theirTask, confirmed))).toBe(true)
    }
    expect(await f.store.messages.listMessagesFor({ kind: 'session', id: f.theirs })).toEqual([])
    expect((await f.store.sessions.getSession(f.theirs))?.status).toBe('live')
  })

  it('cannot write its own log, instructions, policy or role', async () => {
    const f = await overseen()
    const tries = [
      f.submit(f.overseer, 'records.userPreferences.edit', {
        id: f.me,
        patch: { 'away.enabled': false },
      }),
      f.submit(f.overseer, 'records.session.edit', { id: f.overseer, patch: { role: null } }),
      f.submit(f.overseer, 'records.overseerEntry.create', { kind: 'said', body: 'Hello' }),
      f.submit(f.overseer, 'overseer.handover', { handover: 'Too early.' }),
    ]
    for (const reply of await Promise.all(tries)) expect(refused(reply), said(reply)).toBe(true)
    expect((await f.run())?.handover).toBeNull()
  })

  it('gives a child it starts the rights of the child’s task only', async () => {
    const f = await overseen()
    const spawned = await f.relay(f.overseer, 'messages', 'spawnAgent', {
      issue: f.task,
      prompt: 'Finish the task.',
    })
    expect(refused(spawned), said(spawned)).toBe(false)
    const { sessionId } = spawned.result as { sessionId: SessionId }
    await runStarted(f.reg, sessionId)
    expect((await f.store.sessions.getSession(sessionId))?.role ?? null).toBeNull()
    expect(await f.store.sessions.getSession(sessionId)).toMatchObject({
      spawnedBy: `session:${f.overseer}`,
    })
    expect(await f.scope(sessionId)).toEqual({ kind: 'subtree', rootId: f.task as IssueId })
    const capability = await f.reg.live.sessions.capabilityForSession(sessionId)
    expect(capability.overseer).toBeUndefined()
  })
})

describe('a prompt it decides', () => {
  const PUSH = permission('git push origin main')
  const answer = async (f: Overseen, id: string, input: object, as = f.overseer) =>
    await f.submit(as, 'overseer.answer', { id, ...input }, true)
  const hold = async (f: Overseen, id: string, as = f.overseer) =>
    await f.submit(as, 'overseer.hold', { id, why: 'Only you know.' }, true)
  const expectRefused = async (reply: ReturnType<typeof answer>, words = '') => {
    const got = await reply
    expect(refused(got), said(got)).toBe(true)
    expect(said(got)).toContain(words)
  }
  const expectApplied = async (reply: ReturnType<typeof answer>) => {
    const got = await reply
    expect(refused(got), said(got)).toBe(false)
  }

  it('is answered as the overseer’s, never as the person’s', async () => {
    const f = await overseen()
    await f.ask(f.mine, 'ixn_push', PUSH)
    await expectApplied(answer(f, 'ixn_push', { options: [2] }))
    const [effect] = await f.answers(f.mine)
    expect(effect).toMatchObject({
      actor: `session:${f.overseer}`,
      input: { interactionId: 'ixn_push', answer: { kind: 'permission', decision: 'deny' } },
    })
    await vi.waitFor(async () =>
      expect(await f.store.interactions.get('ixn_push')).toMatchObject({ answeredBy: 'agent' }),
    )
    expect((await f.log()).at(-1)).toMatchObject({
      kind: 'decided',
      promptId: 'ixn_push',
      body: 'Refused: Bash: git push origin main',
    })
  })

  it('is not another member’s, nor its own, and looks like one that is not there', async () => {
    const f = await overseen()
    await f.ask(f.theirs, 'ixn_theirs', PUSH)
    await f.offer(f.theirs)
    const offer = Object.values(await f.store.sessions.offersOf([f.theirs]))[0]!
    for (const id of ['ixn_theirs', `offer:${f.theirs}:${offer.createdAt}`, 'ixn_none']) {
      await expectRefused(answer(f, id, { options: [1] }), 'no open prompt or offer')
      await expectRefused(hold(f, id), 'no open prompt or offer')
    }
    expect(await f.answers(f.theirs)).toEqual([])
    expect(Object.keys(await f.store.sessions.offersOf([f.theirs]))).toEqual([f.theirs])
    await f.ask(f.overseer, 'ixn_own', PUSH)
    await expectRefused(answer(f, 'ixn_own', { options: [1] }), 'its own prompts')
  })

  it('is only one the policy leaves to it', async () => {
    const f = await overseen()
    await f.ask(f.mine, 'ixn_question')
    await expectRefused(answer(f, 'ixn_question', { options: [1] }), 'Podium accepts')
    await f.prefer('away.policy.questions', 'hold')
    await expectRefused(answer(f, 'ixn_question', { options: [1] }), 'waits for the person')
    await f.prefer('away.policy.questions', 'overseer')
    await expectRefused(answer(f, 'ixn_question', { options: [7] }), 'no option 7')
    await expectApplied(hold(f, 'ixn_question'))
    await expectRefused(answer(f, 'ixn_question', { options: [1] }), 'it is held')

    await f.ask(f.mine, 'ixn_login', permission('gh auth login'))
    await expectRefused(answer(f, 'ixn_login', { options: [1] }), 'waits for the person')
    // A lasting grant is nobody's to give for them.
    await f.ask(f.mine, 'ixn_push', PUSH)
    await expectRefused(answer(f, 'ixn_push', { text: 'always' }), 'allow it once')
    expect(await f.answers(f.mine)).toEqual([])
  })

  it('is an offer, whose action it takes in its own name, once', async () => {
    const f = await overseen()
    await f.offer(f.mine)
    const offer = Object.values(await f.store.sessions.offersOf([f.mine]))[0]!
    const id = `offer:${f.mine}:${offer.createdAt}`
    await expectRefused(answer(f, id, { options: [1] }), 'needs your words')
    await expectApplied(answer(f, id, { options: [2] }))
    await expectRefused(answer(f, id, { options: [2] }), 'no open prompt or offer')
    const mail = await f.store.messages.listMessagesFor({ kind: 'session', id: f.mine })
    expect(mail).toHaveLength(1)
    expect(mail[0]).toMatchObject({ fromKind: 'agent', fromSession: f.overseer })
    expect(mail[0]!.body).toContain('Merge it now')
    expect(mail[0]!.body).toContain('not the person')
  })

  it('is no other agent’s to answer', async () => {
    const f = await overseen()
    await f.ask(f.mine, 'ixn_push', PUSH)
    await expectRefused(answer(f, 'ixn_push', { options: [1] }, f.mine), 'overseer session')
    await expectRefused(hold(f, 'ixn_push', f.mine), 'overseer session')
  })

  it('is the person’s again when they are back, an answer on its way included', async () => {
    const f = await overseen()
    await f.ask(f.mine, 'ixn_push', PUSH)
    await f.ask(f.mine, 'ixn_late', PUSH)
    await f.away(false)
    // As the command writes it: its run comes after the person did.
    const { id } = await f.reg.services.effects.createInUnit(f.reg.services.away.writer, {
      id: 'eff_overseer_late',
      kind: 'session.answer',
      target: { kind: 'session', id: f.mine },
      input: {
        via: 'interaction',
        interactionId: 'ixn_push',
        answer: { kind: 'permission', decision: 'allow-once' },
      },
      createdBy: f.me,
      actor: `session:${f.overseer}`,
    })
    expect(await endOfStart(f.reg, id)).toMatchObject({
      status: 'failed',
      error: { code: 'unauthorized' },
    })
    expect(await f.store.interactions.get('ixn_push')).toMatchObject({ status: 'asked' })
    await expectRefused(answer(f, 'ixn_late', { options: [1] }), OVERSEER_RUN_OVER)
    await expectRefused(hold(f, 'ixn_late'), OVERSEER_RUN_OVER)
    await f.look()
    await f.submit(f.overseer, 'overseer.handover', { handover: 'Done.' })
    await f.look()
    expect(await f.run()).toBeUndefined()
    await expectRefused(answer(f, 'ixn_late', { options: [1] }), OVERSEER_RUN_OVER)
  })
})

describe('its rights end', () => {
  it('the moment the person turns away mode off', async () => {
    const f = await overseen()
    await f.away(false)
    await expectNoRights(f)
    expect(said(await acts(f).comment())).toContain(OVERSEER_RUN_OVER)
  })

  it('when the handover is asked for, though the preference is on again', async () => {
    const f = await overseen()
    await f.away(false)
    await f.look()
    await f.save(true)
    await expectNoRights(f)
  })

  it('when the run is over', async () => {
    const f = await overseen()
    const run = (await f.run())!
    await f.commit(async () => await f.store.overseer.endRun(run.id, new Date().toISOString()))
    await expectNoRights(f)
  })

  it('when another session is the run’s overseer', async () => {
    const f = await overseen()
    const run = (await f.run())!
    await f.commit(
      async () => await f.store.overseer.startSession(run.id, f.mine, new Date().toISOString()),
    )
    await expectNoRights(f)
    // Being named by a run gives an ordinary session nothing: it has no role.
    expect(await f.scope(f.mine)).toEqual({ kind: 'subtree', rootId: f.task })
  })

  it.each(['disabled', 'removed'] as const)('when the person is %s', async (how) => {
    const f = await overseen()
    const members = memberFacts(f.store)
    if (how === 'disabled') await members.disable(f.me)
    else await members.removeMember(f.me, OTHER)
    await expectNoRights(f)
  })

  it('and only its handover is still taken, once', async () => {
    const f = await overseen()
    await f.away(false)
    await f.look()
    const leave = async (handover: string) =>
      await f.submit(f.overseer, 'overseer.handover', { handover })
    // Nobody else's: an ordinary session has no run.
    expect(refused(await f.submit(f.mine, 'overseer.handover', { handover: 'Me' }))).toBe(true)
    const first = await leave('Login is done.')
    expect(refused(first), said(first)).toBe(false)
    expect(refused(await leave('Something else.'))).toBe(true)
    expect((await f.run())?.handover).toBe('Login is done.')
  })
})

describe('the role', () => {
  it('cannot be asked for by any payload', async () => {
    const f = await overseen()
    const launch = {
      id: 'eff_role',
      kind: 'session.launch',
      target: { kind: 'session', id: '00000000-0000-4000-8000-000000000154' },
      input: {
        agentKind: 'claude-code',
        cwd: '/r',
        role: 'overseer',
        spawnAgent: { ownerUserId: f.me, spawnedBy: 'user', role: 'overseer' },
      },
    }
    for (const [command, input] of [
      ['effects.create', launch],
      ['records.session.edit', { id: f.mine, patch: { role: 'overseer' } }],
    ] as const) {
      const reply = await f.submit(f.mine, command, input, true)
      expect([command, refused(reply)], said(reply)).toEqual([command, true])
    }
    // One the schema drops: the child starts, without a role.
    const child = await f.relay(f.mine, 'messages', 'spawnAgent', {
      prompt: 'go',
      issue: f.task,
      role: 'overseer',
    })
    expect(refused(child), said(child)).toBe(false)
    await machineRunsStarted(f.reg, f.machineId)
    const roles = await Promise.all(
      (await f.store.sessions.sessionsWithStatuses(['starting', 'live'])).map(
        async (row) => [row.id, row.role ?? null] as const,
      ),
    )
    expect(roles.filter(([, role]) => role !== null).map(([id]) => id)).toEqual([f.overseer])
  })

  it('keeps the session off every task', async () => {
    const f = await overseen()
    for (const proc of ['join', 'attachSession', 'claim'])
      expect(
        refused(
          await f.relay(f.overseer, 'issues', proc, { id: f.task, sessionId: f.overseer }, true),
        ),
      ).toBe(true)
    // The person cannot put it on one either.
    await expect(
      f.commit(async (scope) =>
        f.reg.services.sessionRows.setIssue(scope, f.overseer, f.task as IssueId),
      ),
    ).rejects.toThrow()
    expect((await f.store.sessions.getSession(f.overseer))?.issueId ?? null).toBeNull()
  })
})
