/**
 * WHAT THE OVERSEER MAY DO (POD-154).
 *
 * The overseer runs while its person is away, with nobody watching, so it is held to a list. This
 * is the second half of its rights: `oversight` in `authorize` says WHOSE things it reaches, this
 * says WHICH commands it may use at all. Nothing here can be confirmed away (`--outside-scope`).
 *
 * DEFAULT DENY. A command the relay serves and this table does not name is refused, so one added
 * later is closed to the overseer until somebody decides otherwise; `overseer-rules.test.ts` walks
 * the relay's allowlist and fails on any without a row and on any row that names nothing.
 *
 * AFTER THE RUN the capability has scope `none` but still says `overseer`, which keeps it to this
 * list: it may read what every member may read and leave its handover, and nothing else. An ordinary
 * agent with no task could still write with a confirmation; this one may not.
 *
 * ENFORCED at every front door an agent's call can come through: the relay dispatch, the issue
 * dispatcher (relay and MCP), the sync write entry point and the plain command entry point. The
 * inner commands a listed one submits have rows of their own (`records.session.edit` for a stop,
 * `effects.create` for a start). Work it asked for earlier is checked against the same capability
 * when it runs (`agentCommandPrincipal`, `assertMayCommandSession`).
 */
import { TRPCError } from '@trpc/server'
import type { Capability } from '../../issue-authz'

/**
 * `read`: at any time. `handover`: at any time, its handler finds the run. `run`: while the run is
 * open. `never`: refused. A function: while the run is open, and what is wrong with this input.
 */
type Rule = 'read' | 'handover' | 'run' | 'never' | ((input: unknown) => string | undefined)

export const OVERSEER_RUN_OVER =
  'away mode is off and this overseer run is over; only `podium overseer handover` still works'

const fieldsOf = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

/** Move a task between open stages. Anything else in the patch, and `done`, is refused. */
const stageOnly = (input: unknown): string | undefined => {
  const patch = fieldsOf(fieldsOf(input).patch)
  const named = Object.keys(patch).filter((key) => patch[key] !== undefined)
  if (named.some((key) => key !== 'stage')) return 'the overseer may change only a task’s stage'
  return patch.stage === 'done' || patch.stage === 'proposed'
    ? 'the overseer may not close a task or make it a proposal'
    : undefined
}

/** A child works on a task that exists: new work is the person's to accept. It runs where the task
 *  is: a cloud sandbox costs money, which is the person's to spend. */
const onExistingTask = (input: unknown): string | undefined => {
  const { issue, newTitle, teammate, cloud } = fieldsOf(input)
  if (cloud !== undefined) return 'the overseer may not start agents in the cloud'
  return issue === undefined || newTitle !== undefined || teammate !== undefined
    ? 'the overseer may start agents only on tasks that exist'
    : undefined
}

/** The stop behind `sessions.stop`; no other edit of a session. */
const stopOnly = (input: unknown): string | undefined => {
  const patch = fieldsOf(fieldsOf(input).patch)
  const other = Object.keys(patch).some((key) => key !== 'desired' && key !== 'force')
  return other || patch.desired !== 'stopped'
    ? 'the overseer may stop a session, not edit it'
    : undefined
}

/** The start behind `issues.start`; no other effect. */
const startOnly = (input: unknown): string | undefined =>
  fieldsOf(input).kind === 'issue.begin' ? undefined : 'the overseer may not run this command'

const rows = (rule: Rule, router: string, procs: readonly string[]): [string, Rule][] =>
  procs.map((proc) => [`${router}.${proc}`, rule])

export const OVERSEER_RULES: ReadonlyMap<string, Rule> = new Map<string, Rule>([
  // The envelope; the command inside it has its own row.
  ['sync.submit', 'read'],

  // ---- its own run ----
  ['overseer.handover', 'handover'],
  // Only what the policy leaves to it, of its own person's sessions (`prompt-sync-write.ts`).
  ...rows('run', 'overseer', ['answer', 'hold']),
  ['overseer.log', 'read'],
  ...rows('run', 'overseer', ['status', 'agents', 'prompts']),
  // Everything else of `podium away` is the person's own and not on the relay.
  ['away.status', 'read'],
  ...rows('run', 'overseer', ['block', 'clear', 'decided', 'moved', 'note', 'say', 'tell']),
  ['sessions.title', 'run'],

  // ---- the person's sessions ----
  ...rows('run', 'sessions', ['status', 'read', 'sendText', 'resumeAndSend', 'continue', 'stop']),
  ['records.session.edit', stopOnly],
  // To a session only: mail to a task can reach another member's (`handlers/send.ts`).
  ...rows('run', 'messages', ['send', 'reply', 'inbox', 'pendingReminders', 'awaitAgent']),
  ...rows('run', 'mail', ['send', 'reply', 'inboxConsume', 'pendingReminders', 'awaitObserved']),
  ...rows('read', 'messages', ['show', 'status']),
  ['messages.spawnAgent', onExistingTask],
  ['mail.spawnAgent', onExistingTask],

  // ---- tasks: every read, and three writes on the person's own ----
  ...rows('read', 'issues', [
    'artifactRead',
    'blocked',
    'children',
    'closeEligibleEpics',
    'collaborators',
    'comments',
    'count',
    'deck',
    'depReport',
    'doctor',
    'epicStatus',
    'events',
    'findDuplicates',
    'get',
    'graph',
    'labelList',
    'list',
    'mailPending',
    'orphans',
    'preflight',
    'prime',
    'ready',
    'resolveRefs',
    'search',
    'searchNormalized',
    'seat',
    'stale',
    'stats',
    'subscriptionList',
    'textRevisions',
    'tree',
  ]),
  ['issues.addComment', 'run'],
  ['issues.update', stageOnly],
  ['issues.start', 'run'],
  ['effects.create', startOnly],
  // Its own monitors only (`ownMonitorOrRefuse`).
  ...rows('run', 'issues', ['subscriptionAdd', 'monitorShow', 'monitorTest']),
  ...rows('run', 'records', ['subscription.edit', 'subscription.remove']),

  // ---- other reads ----
  ...rows('read', 'effects', ['wait', 'list']),
  ['repos.inferFromPath', 'read'],
  ['features.state', 'read'],
  ['quota.summary', 'read'],
  ...rows('read', 'machines', ['list', 'listWithRepos']),
  ['lock.status', 'read'],
  ...rows('read', 'workflows', ['list', 'get', 'bindings', 'runs', 'prime', 'status']),
  ...rows('read', 'memory', ['recall', 'show']),

  // ---- never, whatever the policy ----
  ...rows('never', 'issues', [
    'action',
    'addSession',
    'addShell',
    'answerQuestion',
    'applySuggestion',
    'archive',
    'attachSession',
    'claim',
    'cleanup',
    'clearNeedsHuman',
    'close',
    'create',
    'defer',
    'delete',
    'deleteComment',
    'depAdd',
    'depRemove',
    'dismissAssignment',
    'dismissSuggestion',
    'duplicate',
    'editComment',
    'join',
    'linearSearch',
    'mailClaim',
    'mailInbox',
    'mailSend',
    'markRead',
    'markUnread',
    // A person's alone (POD-161).
    'monitorRevoke',
    'move',
    'panelApply',
    'promote',
    'refreshAssistant',
    'reparent',
    'resolveConflict',
    'restore',
    'restoreTextRevision',
    'setCoordinator',
    'setLabels',
    'setNeedsHuman',
    'setPlacement',
    'setPullAutoFix',
    'setState',
    'setTucked',
    'share',
    'stop',
    'supersede',
    'undefer',
    'unshare',
  ]),
  ['effects.cancel', 'never'],
  ['sessions.handoff', 'never'],
  ['machines.reprobe', 'never'],
  ...rows('never', 'approvals', ['request', 'get']),
  ...rows('never', 'workspace', ['fetch', 'clean']),
  ...rows('never', 'offer', ['set', 'clear']),
  ...rows('never', 'concertmaster', ['say', 'ack', 'ask', 'update', 'resolve', 'retract', 'list']),
  ['desktop.act', 'never'],
  ...rows('never', 'memory', ['write', 'forget', 'correction']),
  ...rows('never', 'records', ['pin.create', 'pin.remove', 'workflowBinding.edit']),
  ...rows('never', 'lock', ['acquire', 'cancel', 'release', 'renew', 'steal']),
  ...rows('never', 'workflows', [
    'create',
    'revise',
    'fork',
    'publish',
    'checkpoint',
    'assignStep',
    'skip',
    'retry',
    'adopt',
  ]),
])

/** Why this caller may not use `command` with this input, or undefined. Only an overseer is asked. */
export function overseerRefusal(
  capability: Pick<Capability, 'scope' | 'overseer'>,
  command: string,
  input: unknown,
): string | undefined {
  if (capability.overseer !== true && capability.scope.kind !== 'oversight') return undefined
  const rule = OVERSEER_RULES.get(command)
  if (rule === 'read' || rule === 'handover') return undefined
  if (rule === undefined || rule === 'never') return `the overseer may not use ${command}`
  if (capability.scope.kind !== 'oversight') return OVERSEER_RUN_OVER
  return typeof rule === 'function' ? rule(input) : undefined
}

/** {@link overseerRefusal}, thrown: the doors that answer with an error. */
export function assertOverseerMay(
  capability: Pick<Capability, 'scope' | 'overseer'>,
  command: string,
  input: unknown,
): void {
  const message = overseerRefusal(capability, command, input)
  if (message !== undefined) throw new TRPCError({ code: 'FORBIDDEN', message })
}
