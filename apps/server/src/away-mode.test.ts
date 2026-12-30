/**
 * AWAY MODE (POD-121) on real rows: the `away.watch` job run by hand against a server with a fake
 * daemon. Whether an answer reaches a harness is `modules/interactions`' own test; what an overseer
 * may do is `overseer-rights.test.ts`.
 */
import { type AgentRuntimeState, AWAITING_DECISION_STAGE, type SessionMeta } from '@podium/model'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  dueReports,
  FORMER_RETURNED_BODY,
  HANDOVER_TAKES_MS,
  HOLD_AFTER_MS,
  IDLE_AFTER_MS,
  REMIND_AFTER_MS,
  REPEAT_AFTER_MS,
  REPORT_GAP_MS,
  RETURNED_BODY,
  START_TAKES_MS,
  stoppedWithWorkLeft,
} from './modules/away/away-mode'
import type { PresentRow } from './modules/live-readings/session-now'
import type { SessionRow } from './store'
import { newForm } from './test-support/agent-state-body'
import {
  disposeAwayFixtures,
  awayFixture as fixture,
  LONG_AGO,
  permission,
  state,
} from './test-support/away-fixture'
import { reportToServer } from './test-support/machine-reports'
import { expectReactionsSettle, scheduledReactions } from './test-support/reactions'
import { runStarted } from './test-support/session-run'

afterEach(async () => {
  vi.restoreAllMocks()
  await disposeAwayFixtures()
})

const ORDINARY = [{ label: 'Add tests', prompt: 'Add the missing tests' }]

describe('away mode', () => {
  it('starts one overseer, a session of its own kind on no task, and keeps it', async () => {
    const f = await fixture()
    await f.session()
    await f.away(false)
    expect(await f.job()).toBeUndefined()

    const before = (await f.store.issues.listIssueRows()).length
    await f.away(true)
    await f.look()
    const overseer = await f.overseer()
    expect(await f.run()).toMatchObject({ starts: 1, endedAt: null, handoverAskedAt: null })
    expect(await f.store.sessions.getSession(overseer)).toMatchObject({
      role: 'overseer',
      ownerUserId: f.me,
      issueId: null,
      refLetter: null,
    })
    expect((await f.store.issues.listIssueRows()).length).toBe(before)

    await f.look()
    expect(await f.run()).toMatchObject({ starts: 1, sessionId: overseer })
  })

  it('asks for the handover when the person is back, keeps it, and parks the overseer', async () => {
    const f = await fixture()
    await f.session()
    await f.away(true)
    await f.look()
    const overseer = await f.overseer()
    await f.away(false)
    await f.look()
    expect((await f.mail(overseer)).map((m) => m.body)).toEqual([RETURNED_BODY])
    // It waits for the answer.
    await f.look()
    expect(await f.job()).toBeDefined()
    expect(await f.mail(overseer)).toHaveLength(1)

    const left = await f.submit(overseer, 'overseer.handover', { handover: 'Login is done.' })
    expect(left).toMatchObject({ ok: true, result: { outcome: 'applied' } })
    await f.look()
    expect(await f.job()).toBeUndefined()
    expect(await f.run()).toBeUndefined()
    expect(await f.store.overseer.lastHandover(f.me)).toMatchObject({
      handover: 'Login is done.',
      handoverSource: 'overseer',
    })
    expect((await f.store.sessions.getSession(overseer))?.lifecycle?.desired).toBe('hibernated')

    // The next time away is a new run and a new agent, which is given that handover.
    await f.away(true)
    await f.look()
    const next = (await f.run())!
    expect(next.sessionId).not.toBe(overseer)
    expect((await f.launchInput(next.sessionId!)).initialPrompt).toContain('Login is done.')
  })

  it('writes the handover from the log when none comes in three minutes', async () => {
    const f = await fixture()
    const sessionId = await f.session('idle')
    await f.offer(sessionId, ORDINARY)
    await f.away(true)
    await f.look()
    await f.overseer()
    await f.away(false)
    await f.look()
    const later = Date.now() + HANDOVER_TAKES_MS + 1_000
    vi.spyOn(Date, 'now').mockReturnValue(later)
    await f.look()
    vi.restoreAllMocks()
    expect(await f.job()).toBeUndefined()
    const last = await f.store.overseer.lastHandover(f.me)
    expect(last).toMatchObject({ handoverSource: 'log' })
    expect(last!.handover).toContain('Login screen ready to merge')
  })

  it('parks an overseer whose session appears only after the person is back', async () => {
    const f = await fixture()
    await f.session()
    await f.away(true)
    const { run, late } = await f.starting()
    await f.away(false)
    await f.look()
    await f.look()
    // It has no session to ask yet, so the run waits for the start.
    expect(await f.job()).toBeDefined()
    expect(await f.run()).toMatchObject({ id: run.id, sessionId: late, endedAt: null })
    expect((await f.run())!.handoverAskedAt).not.toBeNull()

    await f.appears(late)
    await f.look()
    expect(await f.job()).toBeUndefined()
    expect(await f.run()).toBeUndefined()
    expect((await f.store.sessions.getSession(late))?.lifecycle?.desired).toBe('hibernated')
    expect(await f.mail(late)).toEqual([])
    expect(await f.store.overseer.lastHandover(f.me)).toMatchObject({ handoverSource: 'log' })
  })

  it('closes the run of a start that never comes', async () => {
    const f = await fixture()
    await f.session()
    await f.away(true)
    const { late } = await f.starting()
    await f.away(false)
    await f.look()
    expect(await f.run()).toMatchObject({ sessionId: late })
    const later = Date.now() + START_TAKES_MS + 1_000
    vi.spyOn(Date, 'now').mockReturnValue(later)
    await f.look()
    vi.restoreAllMocks()
    expect(await f.job()).toBeUndefined()
    expect(await f.run()).toBeUndefined()
    expect(await f.store.sessions.getSession(late)).toBeUndefined()
  })

  it('ends the monitors of an overseer it replaces', async () => {
    const f = await fixture()
    await f.session()
    await f.away(true)
    await f.look()
    const first = await f.overseer()
    const source = { kind: 'mine', ref: '' }
    const added = await f.relay(first, 'issues', 'subscriptionAdd', {
      event: 'session.finished',
      source,
    })
    expect(added).toMatchObject({ ok: true })
    const held = async () => await f.store.events.listSubscriptions({ subscriberId: first })
    expect(await held()).toHaveLength(1)
    await f.exits(first)
    await f.look()
    expect(await f.overseer()).not.toBe(first)
    expect(await held()).toEqual([])
  })

  it('replaces an overseer that ends, three starts in all, and gives it the log', async () => {
    const f = await fixture()
    const sessionId = await f.session('idle')
    await f.offer(sessionId, ORDINARY)
    await f.away(true)
    await f.look()
    const seen = [await f.overseer()]
    for (const start of [2, 3]) {
      await f.exits(seen.at(-1)!)
      await f.look()
      expect(await f.run()).toMatchObject({ starts: start })
      const next = await f.overseer()
      expect(seen).not.toContain(next)
      expect((await f.launchInput(next)).initialPrompt).toContain('Login screen ready to merge')
      seen.push(next)
    }
    await f.exits(seen.at(-1)!)
    await f.look()
    expect(await f.run()).toMatchObject({ starts: 3, sessionId: seen[2] })
  })

  it('gives the overseer the standing instructions', async () => {
    const f = await fixture()
    await f.session()
    await f.prefer('away.instructions', 'Never touch the billing project.')
    await f.prefer('away.thisTime.instructions', 'The release waits for me.')
    await f.away(true)
    await f.look()
    const { initialPrompt } = await f.launchInput((await f.run())!.sessionId!)
    expect(initialPrompt).toContain('Never touch the billing project.')
    expect(initialPrompt).toContain('The release waits for me.')
  })

  it('lets an overseer from before runs finish as it began', async () => {
    const f = await fixture()
    const former = await f.session('working', true)
    const issueId = (await f.store.sessions.getSession(former))!.issueId!
    await f.away(true)
    const known = {
      overseer: { sessionId: former, issueId, starts: 1, startedAt: Date.now() },
      reports: {},
      prompts: {},
    }
    await f.knows(known)
    await f.look()
    expect(await f.run()).toBeUndefined()
    expect((await f.known()).overseer).toEqual(known.overseer)
    await f.away(false)
    await f.look()
    expect(await f.job()).toBeUndefined()
    expect((await f.mail(former)).map((m) => m.body)).toEqual([FORMER_RETURNED_BODY])
  })

  it('answers a prompt with its recommended option once, and not as the person', async () => {
    const f = await fixture()
    const sessionId = await f.session('needs_user')
    await f.ask(sessionId)
    await f.away(true)
    await f.look()
    await f.look()
    const answers = await f.answers(sessionId)
    expect(answers).toHaveLength(1)
    expect(answers[0]).toMatchObject({
      createdBy: f.me,
      actor: 'system:away-mode',
      input: {
        via: 'interaction',
        answer: { kind: 'question', selections: [{ optionIndices: [2] }] },
      },
    })
    expect(await f.log()).toEqual([
      expect.objectContaining({
        kind: 'accepted',
        sessionId,
        promptId: 'ixn_1',
        body: '“Which store?”: Postgres (Recommended)',
      }),
    ])
  })

  it('takes the recommended action of an offer once, in its own name', async () => {
    const f = await fixture()
    const sessionId = await f.session('idle')
    await f.offer(sessionId, ORDINARY)
    await f.away(true)
    await f.look()
    await f.look()
    const sent = await f.mail(sessionId)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ fromKind: 'system' })
    expect(sent[0]!.body).toContain('Add the missing tests')
    expect(await f.store.sessions.offersOf([sessionId])).toEqual({})
    expect(await f.log()).toEqual([
      expect.objectContaining({
        kind: 'accepted',
        sessionId,
        body: 'Offer “Login screen ready to merge”: Add tests',
      }),
    ])
  })

  it("leaves a monitor's command for the person, though it accepts a prompt and an offer", async () => {
    const f = await fixture()
    const asking = await f.session('needs_user')
    await f.ask(asking)
    const offering = await f.session('idle')
    await f.offer(offering, ORDINARY)
    const request = await f.monitorCommand(asking)
    await f.away(true)
    await f.look()
    await f.look()
    expect(await f.answers(asking)).toHaveLength(1)
    expect(await f.mail(offering)).toHaveLength(1)
    const waiting = (await f.store.effects.get(request))!
    expect(waiting).toMatchObject({ kind: 'approval', stage: AWAITING_DECISION_STAGE })
    expect([waiting.decision, waiting.decidedBy]).toEqual(['awaiting', undefined])
  })

  it('leaves everything alone while the person is there', async () => {
    const f = await fixture()
    const sessionId = await f.session('needs_user')
    await f.ask(sessionId)
    await f.offer(sessionId)
    await f.look()
    expect(await f.answers(sessionId)).toEqual([])
    expect(await f.mail(sessionId)).toEqual([])
  })

  it('names an idle session with an unfinished task to the overseer', async () => {
    const f = await fixture()
    const sessionId = await f.session('idle', true)
    await f.away(true)
    await f.look()
    expect(Object.keys((await f.known()).reports)).toEqual([sessionId])
    const { initialPrompt } = await f.launchInput((await f.run())!.sessionId!)
    expect(initialPrompt).toContain(sessionId)
  })
})

it('starts watching when the preference is saved', async () => {
  const f = await fixture()
  await f.save(true)
  const owed = await scheduledReactions(f.store)
  expect(owed.map((job) => [job.kind, job.key])).toEqual([['reaction.away.watch', f.me]])
  await expectReactionsSettle(f.store)
  expect(await f.job()).toBeDefined()
})

it('forgets the choices for one time away when the person is back', async () => {
  const f = await fixture()
  await f.prefer('away.policy.plans', 'hold')
  await f.prefer('away.thisTime.policy', { questions: 'hold' })
  await f.save(true)
  await expectReactionsSettle(f.store)
  const chosen = async () => [...(await f.store.settings.userPreferences.getFor(f.me)).keys()]
  expect(await chosen()).toContain('away.thisTime.policy')
  await f.save(false)
  await expectReactionsSettle(f.store)
  await f.look()
  expect((await chosen()).sort()).toEqual(['away.enabled', 'away.policy.plans'])
  expect(await f.job()).toBeUndefined()

  // Chosen while they are there, they are for no time away.
  await f.prefer('away.thisTime.instructions', 'Hurry')
  await expectReactionsSettle(f.store)
  await f.look()
  expect((await chosen()).sort()).toEqual(['away.enabled', 'away.policy.plans'])
})

describe('who decides a prompt', () => {
  /** Away with an overseer that runs; time moves by hand. */
  async function decided() {
    const f = await fixture()
    const sessionId = await f.session()
    await f.away(true)
    await f.look()
    const overseer = await f.overseer()
    const start = Date.now()
    const at = async (ms: number) => {
      // It works on: one that did nothing with messages waiting would count as stuck (POD-247).
      await reportToServer(f.reg, f.machineId, 'sessionAgentState', {
        sessionId: overseer,
        state: state('working', new Date(start + ms).toISOString()),
      })
      vi.spyOn(Date, 'now').mockReturnValue(start + ms)
      await f.look()
      vi.restoreAllMocks()
    }
    const told = async () =>
      (await f.mail(overseer)).map((m) => m.body).filter((body) => body.includes('overseer answer'))
    const held = async () => (await f.log()).filter((entry) => entry.kind === 'held')
    return { ...f, sessionId, overseer, at, told, held }
  }

  it('is the overseer for a step that is hard to undo: reminded once, then held, never accepted', async () => {
    const f = await decided()
    await f.ask(f.sessionId, 'ixn_push', permission('git push origin main'))
    await f.at(0)
    await f.at(REMIND_AFTER_MS - 1_000)
    const first = await f.told()
    expect(first).toHaveLength(1)
    expect(first[0]).toContain('ixn_push: Tool permission: Bash: git push origin main')
    expect(first[0]).toContain('1) Allow once  2) Refuse')

    await f.at(REMIND_AFTER_MS)
    await f.at(HOLD_AFTER_MS - 1_000)
    expect(await f.told()).toHaveLength(2)
    expect((await f.told()).filter((body) => body.includes('Reminder'))).toHaveLength(1)
    expect(await f.held()).toEqual([])

    await f.at(HOLD_AFTER_MS)
    await f.at(3 * HOLD_AFTER_MS)
    expect(await f.held()).toEqual([
      expect.objectContaining({
        state: 'open',
        sessionId: f.sessionId,
        promptId: 'ixn_push',
        body: 'Tool permission: Bash: git push origin main',
        optionsJson: JSON.stringify(['Allow once', 'Refuse']),
      }),
    ])
    expect(await f.told()).toHaveLength(2)
    expect(await f.answers(f.sessionId)).toEqual([])
  })

  it('is the overseer for an offer to merge, and nobody else takes it', async () => {
    const f = await decided()
    await f.offer(f.sessionId)
    await f.at(0)
    expect((await f.told())[0]).toContain(`offer:${f.sessionId}:${LONG_AGO}`)
    await f.at(REMIND_AFTER_MS)
    await f.at(HOLD_AFTER_MS)
    expect(await f.held()).toHaveLength(1)
    expect(await f.mail(f.sessionId)).toEqual([])
    expect(Object.keys(await f.store.sessions.offersOf([f.sessionId]))).toEqual([f.sessionId])
  })

  it('is the overseer for a question with nothing to accept', async () => {
    const f = await decided()
    const payload = {
      v: 1,
      questions: [
        { question: 'What is it called?', multiSelect: false, previewLayout: false, options: [] },
      ],
    }
    await f.ask(f.sessionId, 'ixn_open', { kind: 'question', payload })
    await f.at(0)
    expect((await f.told())[0]).toContain('What is it called?')
  })

  it('is Podium for the overseer’s own: it may run podium, and is refused what is hard to undo', async () => {
    const f = await decided()
    await f.ask(f.overseer, 'ixn_read', permission('podium session read s1'))
    await f.ask(f.overseer, 'ixn_push', permission('git push'))
    await f.at(0)
    const answers = (await f.answers(f.overseer)).map(
      (effect) => effect.input as { interactionId: string; answer: { decision: string } },
    )
    expect(answers.map((a) => [a.interactionId, a.answer.decision]).sort()).toEqual([
      ['ixn_push', 'deny'],
      ['ixn_read', 'allow-once'],
    ])
    expect(await f.told()).toEqual([])
  })

  it('is the person for payments and sign-ins, whatever the policy', async () => {
    const f = await decided()
    for (const kind of ['questions', 'plans', 'permissions', 'offers', 'hardToUndo'])
      await f.prefer(`away.policy.${kind}`, 'accept')
    await f.ask(f.sessionId, 'ixn_login', permission('gh auth login'))
    await f.ask(f.sessionId, 'ixn_pay', {
      kind: 'question',
      payload: {
        v: 1,
        questions: [
          {
            question: 'Buy more credits to go on?',
            multiSelect: false,
            previewLayout: false,
            options: [{ label: 'Yes' }, { label: 'No' }],
          },
        ],
      },
    })
    await f.at(0)
    expect((await f.held()).map((entry) => entry.promptId).sort()).toEqual(['ixn_login', 'ixn_pay'])
    expect(await f.told()).toEqual([])
    expect(await f.answers(f.sessionId)).toEqual([])
  })

  it('is whom the person chose for this time, over what they chose for every time', async () => {
    const f = await decided()
    await f.prefer('away.policy.questions', 'overseer')
    await f.prefer('away.thisTime.policy', { questions: 'hold' })
    await f.ask(f.sessionId)
    await f.at(0)
    expect(await f.held()).toEqual([
      expect.objectContaining({ promptId: 'ixn_1', why: 'You keep questions for yourself.' }),
    ])
    expect(await f.told()).toEqual([])
  })

  it('is the person when no overseer is left', async () => {
    const f = await decided()
    for (const _ of [2, 3]) {
      const { sessionId } = (await f.run())!
      await runStarted(f.reg, sessionId!)
      await f.exits(sessionId!)
      await f.look()
    }
    await runStarted(f.reg, (await f.run())!.sessionId!)
    await f.exits((await f.run())!.sessionId!)
    await f.ask(f.sessionId, 'ixn_push', permission('git push'))
    await f.at(0)
    expect((await f.held()).map((entry) => entry.promptId)).toEqual(['ixn_push'])
  })

  it('no longer waits for the person once it is closed', async () => {
    const f = await decided()
    await f.prefer('away.policy.questions', 'hold')
    await f.ask(f.sessionId, 'ixn_a')
    await f.ask(f.sessionId, 'ixn_b')
    await f.at(0)
    expect((await f.held()).map((entry) => entry.state)).toEqual(['open', 'open'])
    await f.commit(
      async () =>
        await f.store.interactions.answer({
          id: 'ixn_a',
          answer: { kind: 'question', selections: [{ optionIndices: [1] }] },
          answeredBy: 'human',
          deliveredVia: 'menu',
          at: new Date().toISOString(),
        }),
    )
    await f.at(1_000)
    const states = Object.fromEntries((await f.held()).map((e) => [e.promptId, e.state]))
    expect(states).toEqual({ ixn_a: 'answered', ixn_b: 'open' })
  })
})

describe('what the overseer hears about', () => {
  const row = (agentState: AgentRuntimeState) =>
    ({
      id: 's1',
      status: 'live' satisfies SessionMeta['status'],
      agentState: newForm(agentState),
    }) as PresentRow
  const now = Date.parse(LONG_AGO) + IDLE_AFTER_MS

  it('is a stop that lasts, and never a plan that is used up', () => {
    expect(stoppedWithWorkLeft(row(state('idle')), now)).toMatchObject({ stop: LONG_AGO })
    expect(stoppedWithWorkLeft(row(state('idle')), now - 1)).toBeUndefined()
    expect(stoppedWithWorkLeft(row(state('working')), now)).toBeUndefined()
    expect(
      stoppedWithWorkLeft(
        row({ ...state('errored'), error: { class: 'usage_limit', retryable: false } }),
        now,
      ),
    ).toBeUndefined()
  })

  it('is told twice of one stop, and of a session that keeps stopping only now and then', () => {
    const at = (stop: string) => [{ row: row(state('idle')), stop, why: '' }]
    const running = new Set(['s1'])
    const first = dueReports(at('a'), {}, running, 0)
    expect(first.due).toHaveLength(1)
    // It stops again at once: a nudge that changed nothing must not loop.
    expect(dueReports(at('b'), first.reports, running, REPORT_GAP_MS - 1).due).toEqual([])
    expect(dueReports(at('b'), first.reports, running, REPORT_GAP_MS).due).toHaveLength(1)
    const again = dueReports(at('a'), first.reports, running, REPEAT_AFTER_MS)
    expect(again.due).toHaveLength(1)
    expect(dueReports(at('a'), again.reports, running, 9 * REPEAT_AFTER_MS).due).toEqual([])
    expect(dueReports([], again.reports, new Set(), 0).reports).toEqual({})
  })
})
