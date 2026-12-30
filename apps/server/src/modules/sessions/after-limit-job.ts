/**
 * WHAT IS SAVED FOR A SESSION WHOSE PLAN IS USED UP: THE RUN (POD-20). Why it exists and who
 * schedules it: `after-limit.ts`.
 *
 * The run judges the session's row again, so a choice never acts on a session that moved on. The
 * last write finishes the job in one transaction: a `continue` or a start is written once or not
 * at all, and its id is derived from the stop, so a second run would write nothing new. It works
 * on rows only, in the background worker.
 */
import type { SessionId, UserId } from '@podium/model'
import type { ApiServices } from '../../api-services'
import type { SessionRow, SessionStore } from '../../store'
import { type JobKind, type JobKinds, type JobRunContext, jobKinds } from '../jobs/kinds'
import { presentRowOf } from '../live-readings/session-now'
import {
  AFTER_LIMIT_JOB,
  type AfterLimitChoice,
  continueId,
  leaveNext,
  lookAgain,
  noteSent,
  PARK_RECHECK_MS,
  stopOf,
} from './after-limit'
import { sessionStartAsked, spawnThroughLaunchRecord } from './launch-submit'
import { isAccessStopBody, SESSION_PARK_KIND, sessionPartition } from './park-command'
import { conversationSummary, HANDOFF_TAIL } from './switch-credential'
import { readConversation } from './transcript-conversation'
import { storedTranscriptReader } from './transcript-read'

const isParked = (row: SessionRow): boolean =>
  row.status === 'hibernated' || row.status === 'exited'

/** The first turn of the session that goes on with another harness. */
export function afterLimitPrompt(
  from: { readonly sessionId: SessionId; readonly title?: string | null },
  tail: readonly { role: string; text: string }[],
): string {
  return [
    `You continue the work of session ${from.sessionId}${from.title ? ` ("${from.title}")` : ''}. It ran another agent, whose plan is used up, and it has stopped. Its files and uncommitted changes are in this folder.`,
    ...conversationSummary(tail),
  ].join('\n')
}

/** Whether the session's process has gone, so another may write in its folder. */
export async function processGone(
  store: SessionStore,
  row: SessionRow,
): Promise<'yes' | 'not-yet' | 'failed'> {
  if (!isParked(row)) {
    const lifecycle = row.lifecycle
    // The park still waits for the machine; otherwise it was refused, or the session was woken.
    return lifecycle?.desired === 'hibernated' && lifecycle.revision > lifecycle.observedRevision
      ? 'not-yet'
      : 'failed'
  }
  const park = await store.machineCommands.newestOfKindInPartition(
    sessionPartition(row.id),
    SESSION_PARK_KIND,
  )
  // Parked by its machine, or ended by itself: no command, and no process.
  if (!park || isAccessStopBody(park.bodyJson)) return 'yes'
  if (park.state === 'succeeded') return 'yes'
  if (park.endedAt === null) return 'not-yet'
  // A session that exited by itself left no process, whatever an earlier park answered.
  return row.status === 'exited' ? 'yes' : 'failed'
}

async function runChoice(ctx: JobRunContext<AfterLimitChoice>, services: ApiServices) {
  const store = ctx.store as SessionStore
  const sessionId = ctx.key as SessionId
  const choice = ctx.payload
  if (choice.do === 'settled') {
    if (choice.lookAgain === undefined) return 'drop'
    const next = await lookAgain(store, sessionId, choice, Date.now())
    return await ctx.commit(async () => await leaveNext(store, sessionId, next), 'done')
  }
  const row = await presentRowOf(store, sessionId)
  const stop = stopOf(row)
  // It went on, was archived or deleted, or stopped again: that stop has its own offer.
  if (!row?.ownerUserId || stop?.since !== choice.stop) return 'drop'

  if (choice.do === 'continue') {
    if (stop.menu || (row.credentialId ?? null) !== choice.credentialId) return 'drop'
    // Any wish since then was the person's: a stop, a park, a wake.
    if ((row.lifecycle?.revision ?? 0) !== choice.revision) return 'drop'
    if (isParked(row) && row.resumeValue === null) return 'drop'
    // A message already waits for this session: that is what continues it.
    if ((await store.sync.listQueuedMessages(sessionId)).length > 0) return 'drop'
    return await ctx.commit(async () => {
      await services.afterLimit.sendContinueInTransaction({
        sessionId,
        messageId: continueId(sessionId, choice.stop, choice.credentialId),
        wake: true,
      })
      await noteSent(store, sessionId, choice.stop, Date.now())
    }, 'done')
  }

  const gone = await processGone(store, row)
  if (gone === 'not-yet') return { again: { delayMs: PARK_RECHECK_MS } }
  if (gone === 'failed') return 'drop'

  if (choice.do === 'switch') {
    await services.credentialSwitch.switchCredential(
      { sessionId, credentialId: choice.credentialId, whenBusy: 'interrupt' },
      choice.by as UserId,
    )
    return await ctx.commit(async () => {
      await services.afterLimit.sendContinueInTransaction({
        sessionId,
        messageId: continueId(sessionId, choice.stop, choice.credentialId),
        wake: true,
      })
      await noteSent(store, sessionId, choice.stop, Date.now())
    }, 'done')
  }

  if (await sessionStartAsked(store, choice.sessionId)) return 'done'
  const { items } = await readConversation(storedTranscriptReader(store.chatItems), {
    sessionId,
    direction: 'before',
    limit: HANDOFF_TAIL,
  })
  const tail = items.flatMap((item) =>
    (item.role === 'user' || item.role === 'assistant') && item.text
      ? [{ role: item.role, text: item.text }]
      : [],
  )
  return await ctx.commit(
    async () =>
      await spawnThroughLaunchRecord(services.effects, services.afterLimit.writer, {
        sessionId: choice.sessionId,
        ownerUserId: row.ownerUserId as UserId,
        cwd: row.cwd,
        agentKind: choice.agentKind,
        machineId: row.machineId,
        credentialId: choice.credentialId,
        initialPrompt: afterLimitPrompt({ sessionId, title: row.title }, tail),
        ...(row.title ? { title: row.title } : {}),
        ...(row.issueId ? { issueId: row.issueId } : {}),
      }),
    'done',
  )
}

/** Declare the kind with `registry`; tests pass their own registry. */
export function defineAfterLimitJob(registry: JobKinds): JobKind<AfterLimitChoice> {
  return registry.define({
    ...AFTER_LIMIT_JOB,
    maxItems: 1,
    // A choice nobody can carry out leaves, and the offer is made again.
    atLimit: 'drop',
    run: async (ctx) => {
      const services = await ctx.services?.()
      if (!ctx.store || !services)
        throw new Error(`${ctx.kind} runs where a workspace's api services are`)
      return await runChoice(ctx, services)
    },
  })
}

/** The server's kind. */
export const AFTER_LIMIT_JOB_KIND = defineAfterLimitJob(jobKinds)
