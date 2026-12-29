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
  IDLE_AFTER_MS,
  REPEAT_AFTER_MS,
  REPORT_GAP_MS,
  RETURNED_BODY,
  STANDING_INSTRUCTIONS_PREFERENCE,
  START_TAKES_MS,
  stoppedWithWorkLeft,
} from './modules/away/away-mode'
import type { SessionRow } from './store'
import {
  disposeAwayFixtures,
  awayFixture as fixture,
  LONG_AGO,
  state,
} from './test-support/away-fixture'
import { expectReactionsSettle, scheduledReactions } from './test-support/reactions'

afterEach(async () => {
  vi.restoreAllMocks()
  await disposeAwayFixtures()
})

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
    await f.offer(sessionId)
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
    await f.offer(sessionId)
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
    // The setting itself comes with POD-156; until then nothing can be saved under its name.
    const read = f.store.settings.preferenceFor.bind(f.store.settings)
    vi.spyOn(f.store.settings, 'preferenceFor').mockImplementation(async (userId, key) =>
      key === STANDING_INSTRUCTIONS_PREFERENCE
        ? 'Never touch the billing project.'
        : await read(userId, key),
    )
    await f.away(true)
    await f.look()
    const { initialPrompt } = await f.launchInput((await f.run())!.sessionId!)
    expect(initialPrompt).toContain('Never touch the billing project.')
  })

  it('lets an overseer from before runs finish as it began', async () => {
    const f = await fixture()
    const former = await f.session('working', true)
    const issueId = (await f.store.sessions.getSession(former))!.issueId!
    await f.away(true)
    const known = {
      overseer: { sessionId: former, issueId, starts: 1, startedAt: Date.now() },
      reports: {},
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
    await f.offer(sessionId)
    await f.away(true)
    await f.look()
    await f.look()
    const sent = await f.mail(sessionId)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ fromKind: 'system' })
    expect(sent[0]!.body).toContain('Merge it now')
    expect(await f.store.sessions.offersOf([sessionId])).toEqual({})
    expect(await f.log()).toEqual([
      expect.objectContaining({
        kind: 'accepted',
        sessionId,
        body: 'Offer “Login screen ready to merge”: Merge',
      }),
    ])
  })

  it("leaves a monitor's command for the person, though it accepts a prompt and an offer", async () => {
    const f = await fixture()
    const asking = await f.session('needs_user')
    await f.ask(asking)
    const offering = await f.session('idle')
    await f.offer(offering)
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

describe('what the overseer hears about', () => {
  const row = (agentState: AgentRuntimeState) =>
    ({ id: 's1', status: 'live' satisfies SessionMeta['status'], agentState }) as SessionRow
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
