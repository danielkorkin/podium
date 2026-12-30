/**
 * WHAT AN ALERT MAY SAY NEEDS YOU (POD-251): the server's one answer for the browser, ntfy and
 * e-mail, by the rule of the app's "Needs you" list (`seat-attention.ts`, `state-word.ts` and the
 * client's `worklist/needs-you.ts`), read from the rows at the moment it is asked.
 *
 *  - An agent under a live coordinator asks only with an error or a prompt only a person can
 *    answer. The coordinator itself, and an agent with none above it, ask with everything.
 *  - An offer counts as a question does. A snoozed agent and a finished task ask nothing.
 *  - A task asks for itself (a review, a decision, a task marked as needing a person) only when no
 *    agent of it asks: one need is one alert.
 *
 * Two of the list's entries send no alert on purpose: a finished task whose branch is not merged,
 * and an agent whose process crashed without reporting an error.
 */
import {
  type AgentRuntimeState,
  asIssueId,
  asSessionId,
  coordinatedSeat,
  coordinatorLive,
  type IssueId,
  isIssueClosed,
  isIssueDeferred,
  isSnoozed,
  machinePathBasename,
  type SeatRole,
  type SessionId,
  seatRoleUnder,
  sessionWorkingFact,
  taskOwnAsks,
  type UserId,
} from '@podium/model'
import { type AttentionNotice, attentionNotice } from '../../notify'
import type { SessionStore } from '../../store'
import type { AlertTaskRow } from '../../store/needs-you'

const ISSUE = 'issue:'
/** What an alert is about, as one text: a session's id, or `issue:<id>`. */
export const issueSource = (id: IssueId): string => `${ISSUE}${id}`
export const issueOfSource = (source: string): IssueId | undefined =>
  source.startsWith(ISSUE) ? asIssueId(source.slice(ISSUE.length)) : undefined

const BODY = 200
function firstLine(text: string): string {
  const line = (text.split('\n').find((part) => part.trim() !== '') ?? '').trim()
  return line.length > BODY ? `${line.slice(0, BODY - 1)}…` : line
}

export interface PersonNeed {
  readonly source: string
  /** Changes when the agent or the task asks for something new. */
  readonly event: string
  readonly kind: 'state' | 'offer' | 'task'
  readonly ownerUserId: UserId
  readonly notice: AttentionNotice
  /** Set while the person snoozed the agent: until then (null: until its next message). */
  readonly snoozedUntil?: string | null
  /** The offer standing beside a question in the agent's own state. */
  readonly offerEvent?: string
}

/** These tasks and every task above them, with the live coordinators over each. */
export async function tasksAbove(store: SessionStore, ids: readonly IssueId[]) {
  const edges = ids.length > 0 ? await store.issues.listIssueAncestorEdges(ids) : []
  const tasks = new Map(
    (await store.needsYou.tasksOf(edges.map((edge) => edge.id))).map((row) => [row.id, row]),
  )
  const claimed = [...new Set([...tasks.values()].flatMap((r) => r.coordinatorSessionId ?? []))]
  const live = new Set(
    (await store.needsYou.coordinatorsOf(claimed)).filter(coordinatorLive).map((row) => row.id),
  )
  const line = (id: IssueId | null | undefined): AlertTaskRow[] => {
    const out: AlertTaskRow[] = []
    const seen = new Set<IssueId>()
    for (let task = id ? tasks.get(id) : undefined; task && !seen.has(task.id); ) {
      seen.add(task.id)
      out.push(task)
      task = task.parentId ? tasks.get(task.parentId) : undefined
    }
    return out
  }
  return {
    tasks,
    /** The task itself first, then each one above it. */
    line,
    role: (sessionId: SessionId, issueId: IssueId | null | undefined): SeatRole =>
      seatRoleUnder(
        sessionId,
        line(issueId).flatMap(({ coordinatorSessionId: id }) => (id && live.has(id) ? [id] : [])),
      ),
  }
}

export interface AgentNeedOptions {
  readonly now?: number
  /** A state just reported, in place of the saved one. */
  readonly state?: AgentRuntimeState
  /** What to call the agent. Default: its own name. */
  readonly name?: string
}

/** What this agent needs from its person right now, or undefined. */
export async function agentNeed(
  store: SessionStore,
  sessionId: SessionId,
  { now = Date.now(), state: given, name: called }: AgentNeedOptions = {},
): Promise<PersonNeed | undefined> {
  const session = await store.sessions.getSession(sessionId)
  if (!session?.ownerUserId || session.deletedAt || session.archived) return undefined
  const { ownerUserId } = session
  const issueId = session.issueId ? asIssueId(session.issueId) : null
  const [offers, tree] = await Promise.all([
    store.sessions.offersOf([sessionId]),
    tasksAbove(store, issueId ? [issueId] : []),
  ])
  const offer = offers[sessionId]
  const state = given ?? session.agentState ?? undefined
  const task = issueId ? tree.tasks.get(issueId) : undefined
  const seat = coordinatedSeat(
    { status: session.status, offer, agentState: state },
    tree.role(sessionId, issueId),
    undefined,
    !task || !isIssueClosed(task),
    false,
  )
  if (!seat.asks) return undefined
  const name = called ?? (session.name || session.title || machinePathBasename(session.cwd))
  const asked =
    state && session.status !== 'exited' ? attentionNotice(name || 'agent', undefined, state) : null
  const offerEvent = offer ? `offer:${offer.createdAt}` : undefined
  const overlay = (await store.sessions.userStateOf(ownerUserId, [sessionId], now)).get(sessionId)
  const snooze =
    overlay && 'snoozedUntil' in overlay && isSnoozed(overlay, now)
      ? { snoozedUntil: overlay.snoozedUntil ?? null }
      : {}
  if (asked && state)
    return {
      source: sessionId,
      event: `${state.phase}:${state.since}`,
      kind: 'state',
      ownerUserId,
      notice: asked,
      ...snooze,
      ...(offerEvent ? { offerEvent } : {}),
    }
  if (!offer || !offerEvent) return undefined
  return {
    source: sessionId,
    event: offerEvent,
    kind: 'offer',
    ownerUserId,
    notice: { title: `${name || 'agent'} has an offer for you`, body: firstLine(offer.message) },
    ...snooze,
  }
}

const STARTED = new Set(['planning', 'in_progress', 'review', 'verifying'])

/** What this task needs from its person while no agent of it asks, or undefined. */
export async function taskNeed(
  store: SessionStore,
  issueId: IssueId,
  now: number = Date.now(),
): Promise<PersonNeed | undefined> {
  const issue = await store.issues.getIssueLive(issueId)
  if (!issue?.ownerUserId || issue.deletedAt || issue.archived || issue.draft) return undefined
  if (isIssueClosed(issue) || isIssueDeferred(issue, now)) return undefined
  const requests = taskOwnAsks(issue)
  const review = issue.stage === 'review'
  if (!requests && !review) return undefined
  const { ownerUserId } = issue
  const [deps, dependents, tree, sessions] = await Promise.all([
    store.issues.depsFromIssues([issueId]),
    store.issues.depsToIssues([issueId]),
    tasksAbove(store, [issueId]),
    store.sessions.findSessionsByIssueIds([issueId]),
  ])
  const blockerIds = deps.filter((dep) => dep.type === 'blocked-by').map((dep) => dep.toId)
  const blockers = blockerIds.length > 0 ? await store.needsYou.tasksOf(blockerIds) : []
  if (blockers.some((row) => !isIssueClosed(row))) return undefined
  const above = tree.line(issueId).slice(1)
  const own = sessions.filter((s) => !s.archived && s.agentKind !== 'shell')
  // One need is one alert: an agent of the task that asks its person says it, snoozed or not.
  const offers = await store.sessions.offersOf(own.map((session) => session.id))
  for (const session of own)
    if (session.status !== 'exited' || offers[session.id])
      if (await agentNeed(store, session.id, { now })) return undefined
  const need = (event: string, notice: AttentionNotice): PersonNeed => ({
    source: issueSource(issueId),
    event,
    kind: 'task',
    ownerUserId,
    notice,
  })
  if (requests) {
    // A task parked in the backlog asks once the work it belongs to is under way.
    if (issue.stage === 'proposed') return undefined
    if (issue.stage === 'backlog' && !above.some((row) => STARTED.has(row.stage))) return undefined
    const byAgent = issue.needsHuman
      ? Boolean(issue.humanQuestionAskedBy)
      : issue.createdByActor?.startsWith('session:') === true
    // The person's own mark or decision task is no news to them.
    if (!byAgent) return undefined
    return need(`decide:${issue.humanQuestionAskedAt ?? issue.createdAt}`, {
      title: `${issue.title} needs a decision`,
      body: firstLine(issue.humanQuestion ?? '') || 'The task waits for you to decide.',
    })
  }
  // The rest is a review: a live coordinator above the task looks at it.
  const probe = asSessionId('')
  if (above.length > 0 && tree.role(probe, above[0]?.id) === 'delegate') return undefined
  const running = own.filter((session) => session.status !== 'exited')
  if (running.some((session) => sessionWorkingFact(session, false))) return undefined
  if (issue.supersededBy || issue.duplicateOf) return undefined
  if (running.length === 0) {
    // The work went on in a task that came out of this one.
    const next = dependents.filter((dep) => dep.type === 'discovered-from').map((dep) => dep.fromId)
    const spunOff = next.length > 0 ? await store.needsYou.tasksOf(next) : []
    if (spunOff.some((row) => row.stage !== 'proposed' && row.stage !== 'backlog')) return undefined
  }
  const moved = await store.needsYou.latestStageChange(issueId)
  if (moved?.byPerson && (moved.userId === undefined || moved.userId === ownerUserId))
    return undefined
  return need(`review:${moved?.id ?? issue.createdAt}`, {
    title: `${issue.title} is ready for review`,
    body: 'No agent is asking about it. Open the task to look.',
  })
}

/** What `source` needs from its person right now, or undefined. */
export async function needOf(
  store: SessionStore,
  source: string,
  options: AgentNeedOptions = {},
): Promise<PersonNeed | undefined> {
  const issueId = issueOfSource(source)
  return issueId
    ? await taskNeed(store, issueId, options.now)
    : await agentNeed(store, asSessionId(source), options)
}

/** How long an alert is remembered, so that one need alerts once. */
const TOLD_MS = 30 * 24 * 60 * 60_000
const toldKey = (event: string): string => `needs-you:${event}`

/** Remember that `source` was told of; false when it already was. */
export async function claimTold(
  store: SessionStore,
  source: string,
  event: string,
  now: number = Date.now(),
): Promise<boolean> {
  return await store.notificationFacts.claim({
    factKey: toldKey(event),
    target: source,
    source: 'notify',
    issueId: issueOfSource(source) ?? null,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + TOLD_MS).toISOString(),
  })
}

/** An offer the person was alerted to makes the question it ends its turn with no news. */
export async function offerAlreadyTold(store: SessionStore, need: PersonNeed): Promise<boolean> {
  return (
    need.offerEvent !== undefined &&
    need.event.startsWith('idle:') &&
    (await store.notificationFacts.hasActive(
      toldKey(need.offerEvent),
      need.source,
      new Date().toISOString(),
    ))
  )
}
