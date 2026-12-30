/**
 * THE HAND-OVER OF A CONFLICT (POD-14): one press of "Resolve with agent", from checking that
 * there is still something to resolve to the agent that has it.
 *
 * 1. THE MACHINE IS ASKED (`git.conflict`) whether the rebase is still stopped in the task's
 *    worktree. Finished or aborted since, on another branch, or no answer: refused, nothing starts.
 *    This is outside any transaction.
 * 2. ONE AGENT PER STOPPED REBASE, decided in one transaction. A rebase is known by its commits and
 *    when it began, so a second press, a second person and a second record of the same rebase all
 *    find the first hand-over. Its place is written on every record of the conflict against the
 *    revision that was read, so of two presses at once one wins and the other is told.
 * 3. WHOSE AGENT: a session of the person asking that is on the task (its coordinator first, then a
 *    running one, then a parked one). It gets a message for its next turn; a running turn is not
 *    interrupted. With only other people's sessions there, or none, a new agent starts under that
 *    person's own rights with the same words as its first prompt. Their agent rules choose it
 *    when the task names none: read between two transactions, as a model may answer them.
 *
 * A hand-over ends with its session: once that one exited, was archived or never started, the
 * conflict can be handed over again.
 */
import type { IssueId, SessionId, SessionMeta, UserId } from '@podium/model'
import {
  type ConflictHandedOver,
  conflictHandedOver,
  endedOnConflict,
} from '@podium/protocol/command-status'
import type { GitConflictAnswer } from '@podium/protocol/daemon'
import { derivedMessageId, derivedSessionId } from '../../message-ids'
import type { SessionStore } from '../../store'
import type { RoutedAgent } from '../agent-profiles/routing'
import { sessionLaunchOf } from '../sessions/launch-submit'
import { conflictedTask, conflictPrompt, readConflict } from './conflict-resolution'
import { IssueRefusal } from './service/refusal'
import type { IssueWriter } from './service/types'

/** The database, and the one question asked of the task's machine. */
export interface ConflictPort {
  readonly store: Pick<
    SessionStore,
    'issues' | 'effects' | 'repos' | 'messages' | 'sessions' | 'transact'
  >
  ask(machineId: string | undefined, cwd: string): Promise<GitConflictAnswer>
}

type TaskAgent = SessionMeta & { readonly activityAt: string }

export interface ConflictAsk {
  readonly issueId: IssueId
  readonly recordId: string
  /** The person asking, whose session a new hand-over goes to. */
  readonly person: UserId
  /** The effect record's run, which this is. */
  readonly writer: IssueWriter
  mayRead(id: string): boolean | Promise<boolean>
  /** Whether the person asking may send to this session: it is theirs. */
  maySendTo(sessionId: SessionId): Promise<boolean>
  /** The task's sessions, each with when it was last active. */
  members(worktreePath: string, issueId: IssueId): Promise<readonly TaskAgent[]>
  session(id: SessionId): Promise<SessionMeta | undefined>
  /** Send it to a session; the reason when that can never arrive. */
  send(to: SessionId, messageId: string, body: string): Promise<{ refused?: string }>
  /** What the person's agent rules choose for a new agent (POD-12). It may wait for a model, so
   *  never in a transaction. Null: they have nothing to say. */
  route(): Promise<RoutedAgent | null>
  /** Start an agent of the person asking on the task. */
  start(sessionId: SessionId, prompt: string, routed: RoutedAgent | null): Promise<unknown>
}

export interface ConflictAnswer {
  readonly sessionId: string
  /** It had been handed over before; nothing was sent. */
  readonly already?: true
}

/** The ends of a message no agent read. */
const UNDELIVERED: ReadonlySet<string> = new Set(['failed', 'expired', 'cancelled'])

/** Far past what anyone presses; each try before it ended with its session gone. */
const ATTEMPTS_MAX = 20

export async function handOverConflict(
  port: ConflictPort,
  ask: ConflictAsk,
): Promise<ConflictAnswer> {
  const before = await conflictedTask(port.store, ask.issueId, ask.recordId)
  const { worktreePath, branch } = before.issue
  const now = await port.ask(before.issue.machineId ?? undefined, worktreePath)
  if (now.rebase === null) {
    throw new IssueRefusal(
      'The rebase is not in progress any more: it was finished or aborted since. Nothing was started. Rebase or merge again to see where the branch stands.',
    )
  }
  const { rebase, facts } = now
  if (rebase.branch !== undefined && rebase.branch !== branch) {
    throw new IssueRefusal(
      'The worktree is in the middle of rebasing another branch, so nothing was started.',
    )
  }
  const key = [ask.issueId, rebase.from, rebase.onto, rebase.startedAt].join('\u0000')

  /** One transaction. Undefined: a new agent is needed and nobody asked which; nothing written. */
  const handOver = async (routed?: RoutedAgent | null): Promise<ConflictAnswer | undefined> => {
    // Read again: the machine took its time.
    const task = await conflictedTask(port.store, ask.issueId, ask.recordId)
    if (task.issue.worktreePath !== worktreePath) {
      throw new IssueRefusal('The task moved to another worktree. Try again.')
    }
    const { attempt, holder } = await holderOf(port, ask, key)
    if (holder !== undefined) {
      await markHandedOver(port, ask, holder)
      return { sessionId: holder, already: true }
    }
    const own = await ownAgentOn(ask, worktreePath, task.issue.coordinatorSessionId ?? null)
    if (own === undefined && routed === undefined) return undefined
    const body = conflictPrompt(
      await readConflict(port.store, task, { rebase, facts }, ask.mayRead),
    )
    const sessionId = own ?? startedSessionId(key, attempt)
    await markHandedOver(port, ask, sessionId, ask.person)
    if (own === undefined) {
      await ask.start(sessionId, body, routed ?? null)
    } else {
      const { refused } = await ask.send(own, sentMessageId(key, attempt), body)
      if (refused !== undefined) throw new IssueRefusal(refused)
    }
    return { sessionId }
  }
  const given = await port.store.transact(async () => await handOver())
  if (given !== undefined) return given
  const routed = await ask.route()
  const answer = await port.store.transact(async () => await handOver(routed))
  if (answer === undefined) throw new Error('a hand-over with its agent chosen gave no answer')
  return answer
}

const sentMessageId = (key: string, attempt: number): string =>
  derivedMessageId(`conflict-resolution\u0000${key}\u0000${attempt}`)
const startedSessionId = (key: string, attempt: number): SessionId =>
  derivedSessionId(`conflict-resolution\u0000${key}\u0000${attempt}`)

/** The session that has this rebase's conflict, or the first attempt nobody made. */
async function holderOf(
  port: ConflictPort,
  ask: ConflictAsk,
  key: string,
): Promise<{ attempt: number; holder?: SessionId }> {
  for (let attempt = 0; attempt < ATTEMPTS_MAX; attempt++) {
    const message = await port.store.messages.getMessage(sentMessageId(key, attempt))
    if (message?.toKind === 'session' && message.toId) {
      // Delivery starts another agent when that one could not be woken after all.
      const to = (message.deliveredTo ?? message.toId) as SessionId
      if (!UNDELIVERED.has(message.deliveryStatus) && isThere(await ask.session(to))) {
        return { attempt, holder: to }
      }
      continue
    }
    const started = startedSessionId(key, attempt)
    const session = await ask.session(started)
    if (session !== undefined) {
      if (isThere(session)) return { attempt, holder: started }
      continue
    }
    const launchId = await sessionLaunchOf(port.store, started)
    if (launchId === undefined) return { attempt }
    const launch = await port.store.effects.get(launchId)
    if (launch?.status === 'pending' || launch?.status === 'running') {
      return { attempt, holder: started }
    }
  }
  throw new IssueRefusal(
    'This conflict was handed over many times already. Write to an agent on the task instead.',
  )
}

const isThere = (session: SessionMeta | undefined): boolean =>
  session !== undefined && !session.archived && session.status !== 'exited'

/** The agent of the person asking that works on the task, if one does. */
async function ownAgentOn(
  ask: ConflictAsk,
  worktreePath: string,
  coordinatorId: string | null,
): Promise<SessionId | undefined> {
  const agents = (await ask.members(worktreePath, ask.issueId)).filter(
    (session) =>
      session.agentKind !== 'shell' &&
      isThere(session) &&
      // A parked one that kept nothing to resume from cannot be woken.
      (session.status !== 'hibernated' || session.resume !== undefined),
  )
  const own: TaskAgent[] = []
  for (const session of agents) if (await ask.maySendTo(session.sessionId)) own.push(session)
  const rank = (session: TaskAgent): number =>
    session.sessionId === coordinatorId ? 0 : session.status === 'hibernated' ? 2 : 1
  return own.sort((a, b) => rank(a) - rank(b) || b.activityAt.localeCompare(a.activityAt))[0]
    ?.sessionId
}

/** Say on the task's conflict records who has it, each against the revision read here. */
async function markHandedOver(
  port: ConflictPort,
  ask: ConflictAsk,
  sessionId: SessionId,
  owner?: UserId,
): Promise<void> {
  const { effects } = port.store
  const live = await effects.liveOnTargets([{ kind: 'issue', id: ask.issueId }])
  const records = (await effects.getMany(live.map((record) => record.id)))
    .filter(endedOnConflict)
    // One order for every writer, so two of them wait for each other instead of deadlocking.
    .sort((a, b) => a.id.localeCompare(b.id))
  const at = Date.now()
  // Found again, by anyone: its owner is on the record of the first hand-over.
  const by =
    owner ??
    records
      .map((record) => conflictHandedOver(record.result))
      .find((handed) => handed?.sessionId === sessionId)?.by
  for (const record of records) {
    if (conflictHandedOver(record.result)?.sessionId === sessionId) continue
    const handedOver: ConflictHandedOver = {
      sessionId,
      at: new Date(at).toISOString(),
      ...(by === undefined ? {} : { by }),
    }
    const saved = await ask.writer.commit({
      write: async (scope) =>
        await effects.amendFailed(
          scope,
          record.id,
          record.revision,
          { ...(record.result as object | undefined), handedOver },
          at,
        ),
    })
    if (saved.result === undefined) {
      throw new IssueRefusal('Someone handed this conflict over at the same moment. Try again.')
    }
  }
}
