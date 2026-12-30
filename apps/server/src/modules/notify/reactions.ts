/** The saved changes after which something may need its person (POD-251, `needs-you.ts`). */
import {
  asIssueId,
  asSessionId,
  isIssueClosed,
  parseSessionUserStateRowId,
  type SessionId,
} from '@podium/model'
import { issues, offers, sessions, snoozes } from '../../migrations/schema'
import type { SessionStore } from '../../store'
import type { AlertTaskRow } from '../../store/needs-you'
import type { JobRunContext } from '../jobs/kinds'
import { scheduleJob } from '../jobs/schedule'
import { defineReaction, type ReactionChange } from '../reactions/define'
import { issueSource, tasksAbove } from './needs-you'
import { NEEDS_YOU, type NeedsYouPayload, needsYouKey } from './needs-you-job'

/** An agent posts its offer, moves its task and ends its turn within seconds: one look after all. */
export const NEEDS_YOU_SETTLE_MS = 5_000

type Ctx = Pick<JobRunContext<unknown>, 'database' | 'commit' | 'kind'>

async function look(ctx: Ctx, store: SessionStore, payloads: readonly NeedsYouPayload[]) {
  if (payloads.length === 0) return 'done' as const
  return await ctx.commit(async () => {
    for (const payload of payloads)
      await scheduleJob(ctx.database, NEEDS_YOU, {
        workspaceId: store.workspaceId,
        key: needsYouKey(payload),
        payload,
        ...(payload.until ? { due: { at: payload.until } } : {}),
      })
  }, 'done')
}

const required = (store: SessionStore | undefined): SessionStore => {
  if (!store) throw new Error('an alert requires a workspace')
  return store
}

const record = (change: ReactionChange) =>
  change.op === 'remove' ? undefined : ((change.value ?? {}) as Record<string, unknown>)

/** A stopped agent, or one that holds an offer. A running one's turn is {@link lookAfterTurn}'s. */
function mayAsk(change: ReactionChange): boolean {
  const row = record(change)
  if (!row) return false
  if (row.offer) return true
  return row.status !== 'live' && row.status !== 'starting'
}

export const needsYouAfterTurn = defineReaction({
  id: 'notify.after-turn',
  description: 'Tell a person of a new offer, or of a task to review once its agent stopped.',
  when: mayAsk,
  on: {
    kind: 'session',
    sources: [
      { table: offers, ops: ['i', 'u'], columns: [offers.createdAt] },
      { table: sessions, ops: ['u'], columns: [sessions.status] },
    ],
  },
  delayMs: NEEDS_YOU_SETTLE_MS,
  maxItems: 2,
  retry: { limit: 2 },
  atLimit: 'drop',
  run: async (ctx) => {
    const store = required(ctx.store)
    const id = asSessionId(ctx.recordId)
    const session = await store.sessions.getSession(id)
    if (!session) return 'done'
    const payloads: NeedsYouPayload[] = []
    if ((await store.sessions.offersOf([id]))[id]) payloads.push({ source: id, cause: 'new' })
    const issueId = session.issueId ? asIssueId(session.issueId) : undefined
    const [task] = issueId ? await store.needsYou.tasksOf([issueId]) : []
    if (task?.stage === 'review' && !isIssueClosed(task))
      payloads.push({ source: issueSource(task.id), cause: 'new' })
    return await look(ctx, store, payloads)
  },
})

/**
 * A live report took an agent out of its work: the same look, for the offer or the
 * review its turn may have ended with. The state is a saved reading and no record, so no reaction
 * sees it. In the report's transaction.
 */
export async function lookAfterTurn(store: SessionStore, sessionId: SessionId): Promise<void> {
  await scheduleJob(store.database, needsYouAfterTurn.jobKind, {
    workspaceId: store.workspaceId,
    key: sessionId,
    payload: { recordKind: 'session', recordId: sessionId, seq: 0, op: 'upsert', depth: 0 },
    due: { delayMs: NEEDS_YOU_SETTLE_MS },
  })
}

export const needsYouAfterTaskChange = defineReaction({
  id: 'notify.after-task-change',
  description: 'Tell a person of a task that now waits for their review or decision.',
  on: {
    kind: 'issueProjection',
    sources: [
      {
        table: issues,
        columns: [issues.stage, issues.closedReason, issues.needsHuman, issues.type],
      },
    ],
  },
  delayMs: NEEDS_YOU_SETTLE_MS,
  maxItems: 100,
  retry: { limit: 2 },
  atLimit: 'drop',
  run: async (ctx) => {
    const store = required(ctx.store)
    const id = asIssueId(ctx.recordId)
    const [task] = await store.needsYou.tasksOf([id])
    if (task && !isIssueClosed(task))
      return await look(ctx, store, [{ source: issueSource(id), cause: 'new' }])
    // It blocks nothing any more: a decision or a review that waited for it may be next.
    const waiting = (await store.issues.depsToIssues([id]))
      .filter((dep) => dep.type === 'blocked-by')
      .slice(0, ctx.maxItems)
    return await look(
      ctx,
      store,
      waiting.map((dep) => ({ source: issueSource(dep.fromId), cause: 'new' as const })),
    )
  },
})

export const needsYouAfterSnooze = defineReaction({
  id: 'notify.after-snooze',
  description: 'Tell a person once when a timed snooze ends and the agent still waits.',
  on: { kind: 'sessionUserState', sources: [{ table: snoozes }] },
  maxItems: 1,
  retry: { limit: 2 },
  atLimit: 'drop',
  run: async (ctx) => {
    const store = required(ctx.store)
    const { userId, sessionId } = parseSessionUserStateRowId(ctx.recordId)
    const state = (await store.sessions.userStateOf(userId, [sessionId])).get(sessionId)
    const until = Date.parse(state?.snoozedUntil ?? '')
    // Lifted, or until the next message: a waiting look has nothing left to say.
    return await look(ctx, store, [
      { source: sessionId, cause: 'snooze', until: Number.isFinite(until) ? until : 0 },
    ])
  },
})

/** The questions that waited for a coordinator of `held` tasks: one look at each. */
async function released(
  ctx: Ctx & { readonly maxItems: number },
  store: SessionStore,
  held: (task: AlertTaskRow) => boolean,
) {
  const asking = await store.needsYou.asking()
  const tree = await tasksAbove(store, [...new Set(asking.flatMap((row) => row.issueId ?? []))])
  const freed = asking.filter(
    (row) => tree.line(row.issueId).some(held) && tree.role(row.id, row.issueId) === 'coordinator',
  )
  return await look(
    ctx,
    store,
    freed.slice(0, ctx.maxItems).map((row) => ({ source: row.id, cause: 'coordinator' as const })),
  )
}

function ended(change: ReactionChange): boolean {
  const row = record(change)
  return !row || row.status === undefined || row.status === 'exited' || row.archived === true
}

export const needsYouAfterCoordinatorEnd = defineReaction({
  id: 'notify.after-coordinator-end',
  description: 'Tell a person of the questions an ended coordinator left open.',
  when: ended,
  on: {
    kind: 'session',
    sources: [
      {
        table: sessions,
        ops: ['u', 'd'],
        columns: [sessions.status, sessions.archived, sessions.deletedAt],
      },
    ],
  },
  maxItems: 200,
  retry: { limit: 2 },
  atLimit: 'drop',
  run: async (ctx) => {
    const id: SessionId = asSessionId(ctx.recordId)
    return await released(ctx, required(ctx.store), (task) => task.coordinatorSessionId === id)
  },
})

export const needsYouAfterCoordinatorChange = defineReaction({
  id: 'notify.after-coordinator-change',
  description: 'Tell a person of the questions open on a task whose coordinator stepped down.',
  on: {
    kind: 'issueProjection',
    sources: [{ table: issues, ops: ['u'], columns: [issues.coordinatorSessionId] }],
  },
  maxItems: 200,
  retry: { limit: 2 },
  atLimit: 'drop',
  run: async (ctx) => {
    const id = asIssueId(ctx.recordId)
    return await released(ctx, required(ctx.store), (task) => task.id === id)
  },
})
