/**
 * THE COMMAND FAMILY (POD-161): a shell line run on a machine again and again, and what became of it.
 *
 * WHAT IT RUNS IS FIXED WHEN THE MONITOR IS ADDED ({@link commandSource}.started): the machine, the
 * folder, the line and the interval go into the monitor's `monitor_commands` row, and nothing changes
 * them. NOTHING RUNS WITHOUT THE PERSON'S APPROVAL of exactly that content, by its hash
 * ({@link contentHash}). The person is the owner of the monitor's session. The approval is asked for
 * through the approval broker, from the row, never from what an agent sends (`requestMonitorCommand`),
 * and is looked up again when a run is planned and when it is handed to the machine.
 *
 * The job `monitors.command`, one for each monitor, plans the runs ({@link commandStep}); the
 * machine command `monitor.run` does each one (`../command-run.ts`).
 */
import { createHash, randomUUID } from 'node:crypto'
import {
  asSessionId,
  type MachineId,
  type MonitorFacts,
  monitorDurationMs,
  monitorLine,
  type UserId,
} from '@podium/model'
import type { ApprovalOp } from '@podium/protocol'
import { spellOutUnseen } from '@podium/protocol/command-status'
import { MonitorRunCommandResult } from '@podium/protocol/daemon'
import type { SessionStore, Subscription } from '../../../store'
import type { MonitorCommandContent, MonitorCommandRow } from '../../../store/monitor-commands'
import { IssueRefusal } from '../../issues/service/refusal'
import { type JobKindRef, type JobOutcome, NO_PAYLOAD } from '../../jobs/kinds'
import { scheduleJob } from '../../jobs/schedule'
import {
  cancelMachineCommand,
  createMachineCommand,
  getMachineCommand,
  MachineCommandRefusedError,
  type MachineCommandView,
} from '../../machine-commands'
import { memberMayUseMachine } from '../../machine-queries/stored-access'
import type { MonitorEngine } from '../engine'
import { type MonitorOccurrence, type MonitorSource, PAUSED_OCCURRENCE } from '../occurrence'

export const MONITOR_RUN_KIND = 'monitor.run' as const
export const COMMAND_EVERY_DEFAULT_MS = 5 * 60_000
/** Failed runs in a row after which the monitor is paused. */
export const COMMAND_FAILURES_MAX = 5
/** Runs under way at once on one machine, over all monitors. */
export const COMMAND_RUNS_PER_MACHINE = 5
/** A person reads all of it before they approve. */
const TEXT_MAX = 1_000
/** An offline machine: the run is let go, and the next one comes with the interval. */
const START_BY_MS = 60_000
const SLOT_WAIT_MS = 5_000

/** Plans one monitor's runs; its key is the monitor's id. */
export const MONITOR_COMMAND_JOB: JobKindRef<undefined> = {
  kind: 'monitors.command',
  lane: 'worker',
  payload: NO_PAYLOAD,
}

export async function scheduleCommand(store: SessionStore, monitorId: string): Promise<void> {
  await scheduleJob(store.database, MONITOR_COMMAND_JOB, {
    workspaceId: store.workspaceId,
    key: monitorId,
    payload: undefined,
  })
}

/** Names this machine, folder, line and interval and no other. */
export const contentHash = (content: Omit<MonitorCommandContent, 'hash'>): string =>
  createHash('sha256')
    .update(JSON.stringify([content.machineId, content.folder, content.command, content.everyMs]))
    .digest('hex')

/** Whether the row's own content, hashed now, is one its person approved. */
export const isApproved = async (store: SessionStore, row: MonitorCommandRow): Promise<boolean> =>
  await store.monitorCommands.isApproved(row.userId, contentHash(row))

/** Why a monitor cannot be added. The caller's own words are the only ones in it. */
const refuse = (message: string): never => {
  throw new IssueRefusal(message)
}

/** One line that shows whole: a control character has no place in it. */
function plainText(name: string, value: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(value))
    refuse(`the ${name} must be one line without control characters`)
  if (value.length > TEXT_MAX) refuse(`the ${name} is longer than ${TEXT_MAX} characters`)
  return value
}

async function machineOf(
  store: SessionStore,
  userId: UserId,
  own: MachineId,
  asked: string | undefined,
): Promise<MachineId> {
  if (!asked) return own
  const named = (await store.machines.listMachines()).filter(
    (m) => m.id === asked || m.name === asked,
  )
  const usable: MachineId[] = []
  for (const m of named) if (await memberMayUseMachine(store, userId, m.id)) usable.push(m.id)
  // Another member's machine is an unknown one.
  if (usable.length === 0) refuse(`there is no machine '${monitorLine(asked, 80)}' you may use`)
  if (usable.length > 1) refuse('several machines have this name; use the machine’s id')
  return usable[0]!
}

/** What the new monitor runs, from its settings and its session. */
async function contentOf(
  store: SessionStore,
  monitor: Subscription,
): Promise<MonitorCommandContent & { readonly userId: UserId }> {
  // A task can pass to another person, and what a command printed must not pass with it.
  if (monitor.subscriberKind !== 'session')
    refuse('a command monitor belongs to a session, not to a task')
  const session = await store.sessions.getSession(asSessionId(monitor.subscriberId))
  if (!session?.ownerUserId || !session.machineId)
    return refuse('only a session with an owner can have a command monitor')
  const { run = '', machine, folder: asked, every } = monitor.filter ?? {}
  const userId = session.ownerUserId
  const command = plainText('command', run)
  const machineId = await machineOf(store, userId, session.machineId, machine)
  if (!asked && machineId !== session.machineId)
    refuse('name the folder on that machine: --folder <path>')
  const folder = plainText('folder', asked ?? session.cwd)
  if (!/^(\/|\\\\|[A-Za-z]:[\\/])/.test(folder)) refuse('the folder must be a full path')
  const everyMs = every === undefined ? COMMAND_EVERY_DEFAULT_MS : monitorDurationMs(every)!
  const content = { machineId, folder, command, everyMs }
  return { ...content, hash: contentHash(content), userId }
}

export const commandSource: MonitorSource = {
  family: 'command',
  // A call for a monitor that has its row changes nothing: the job keeps to the interval.
  started: async (store, monitor) => {
    if (!(await store.monitorCommands.get(monitor.id)))
      await store.monitorCommands.add({
        monitorId: monitor.id,
        ...(await contentOf(store, monitor)),
      })
    await scheduleCommand(store, monitor.id)
  },
}

export interface CommandStepDeps {
  readonly store: SessionStore
  readonly engine: Pick<MonitorEngine, 'active' | 'raise'>
  /** Turn the monitor off. */
  pause(monitorId: string): Promise<unknown>
  /** File the approval request; answers its id. */
  request(
    op: Extract<ApprovalOp, { kind: 'monitor-command' }>,
    monitor: Subscription,
  ): Promise<string>
  now(): number
}

/** One pass over a monitor, in the job's transaction: handle the run that ended, plan the next. */
export async function commandStep(deps: CommandStepDeps, monitorId: string): Promise<JobOutcome> {
  const { store } = deps
  const row = await store.monitorCommands.get(monitorId)
  if (!row) return 'done'
  const monitor = await deps.engine.active(monitorId)
  const run = row.commandId === null ? undefined : await getMachineCommand(store, row.commandId)
  const open = run !== undefined && run.endedAt === null
  if (!monitor) {
    // Off, over or its session exited: the run stops, and what it finds is not told later.
    if (open) await cancelMachineCommand(store, run.id, { now: deps.now() })
    await store.monitorCommands.save(monitorId, {
      ...row,
      ...FROM_NOW,
      commandId: null,
      // Turned on again, it still keeps its distance from the last run.
      nextAt: row.commandId === null ? row.nextAt : (run?.endedAt ?? deps.now()) + row.everyMs,
    })
    return 'done'
  }
  // Its end schedules the job again.
  if (open) return 'done'
  let current = row
  if (row.commandId !== null) {
    const handled = await handleEnd(deps, monitor, row, run)
    current = handled.row
    await store.monitorCommands.save(monitorId, current)
    if (handled.paused) {
      await deps.pause(monitorId)
      return 'done'
    }
  }
  const now = deps.now()
  // A `once` monitor whose one notice waits to be sent runs no more, unless the notice is dropped.
  if (monitor.once && (await store.monitorNotices.windows([monitor.subscriberId])).has(monitorId))
    return { again: { at: Math.max(current.nextAt ?? 0, now + current.everyMs) } }
  // Before the interval: a monitor turned on after a revocation asks at once.
  if (!(await isApproved(store, current))) {
    // Asked once: a person who said no is not asked again by the same monitor.
    if (current.requestId === null) {
      const { userId, machineId, folder, command, everyMs } = current
      const machineName = (await store.machines.getMachine(machineId))?.name ?? machineId
      const op = { kind: 'monitor-command', userId, machineId, machineName } as const
      const requestId = await deps.request({ ...op, folder, command, everyMs }, monitor)
      await store.monitorCommands.save(monitorId, { ...current, requestId })
    }
    return 'done'
  }
  if (current.nextAt !== null && current.nextAt > now) return { again: { at: current.nextAt } }
  if (
    (await store.machineCommands.openOfKind(current.machineId, MONITOR_RUN_KIND)).length >=
    COMMAND_RUNS_PER_MACHINE
  )
    return { again: { at: now + SLOT_WAIT_MS } }
  return await startRun(store, current, now)
}

/** No comparison with, and no count from, a time when the monitor was off. */
const FROM_NOW = { resultHash: null, matched: false, failures: 0 } as const

async function startRun(
  store: SessionStore,
  row: MonitorCommandRow,
  now: number,
): Promise<JobOutcome> {
  const { monitorId, folder, command } = row
  const commandId = `monitor:${monitorId}:${randomUUID()}`
  try {
    await createMachineCommand(
      store,
      {
        id: commandId,
        machineId: row.machineId,
        kind: MONITOR_RUN_KIND,
        partition: `monitor:${monitorId}`,
        body: { monitorId, folder, command },
        onBehalfOf: row.userId,
        startBy: now + START_BY_MS,
      },
      { now },
    )
  } catch (error) {
    if (!(error instanceof MachineCommandRefusedError)) throw error
    const outcome = `the run was not started (${error.refusal})`
    const nextAt = now + row.everyMs
    await store.monitorCommands.save(monitorId, { ...row, outcome, nextAt })
    return { again: { at: nextAt } }
  }
  await store.monitorCommands.save(monitorId, { ...row, commandId })
  return 'done'
}

/** How a run ended; `undefined` when it said nothing about the command. */
interface Ended {
  readonly failed: boolean
  readonly outcome: string
  /** Absent: the line did not come to an end of its own, so there is nothing to compare. */
  readonly result?: string
  readonly output: string
}

/** Reasons that say something of the monitor or the server, not of the command. */
const NO_RUN: ReadonlySet<string> = new Set(['monitor-off', 'not-approved', 'prepare-failed'])

function endOf(run: MachineCommandView | undefined): Ended | undefined {
  if (run?.state === 'failed' && !NO_RUN.has(run.reason ?? '')) {
    const why =
      run.reason === 'no-folder'
        ? 'the folder is not there'
        : run.reason === 'access-ended'
          ? 'you may no longer use this machine'
          : `it could not run (${monitorLine(run.reason ?? 'unknown', 80)})`
    return { failed: true, outcome: why, output: '' }
  }
  // Offline, cancelled, or cut off by a restart: the machine did not say how the command is.
  const read = MonitorRunCommandResult.safeParse(run?.state === 'succeeded' ? run.result : null)
  if (!read.success) return undefined
  const { exitCode, timedOut, output, sha256 } = read.data
  if (timedOut) return { failed: true, outcome: 'stopped after 60 seconds', output }
  return {
    failed: exitCode !== 0,
    outcome: exitCode === undefined ? 'ended by a signal' : `exit code ${exitCode}`,
    result: `${exitCode ?? 'signal'}:${sha256}`,
    output,
  }
}

async function handleEnd(
  deps: CommandStepDeps,
  monitor: Subscription,
  row: MonitorCommandRow,
  run: MachineCommandView | undefined,
): Promise<{ readonly row: MonitorCommandRow; readonly paused: boolean }> {
  const endedAt = run?.endedAt ?? deps.now()
  const next = { ...row, commandId: null, nextAt: endedAt + row.everyMs }
  const end = endOf(run)
  if (!end) return { row: next, paused: false }
  const failures = end.failed ? row.failures + 1 : 0
  const paused = failures >= COMMAND_FAILURES_MAX
  const wanted = monitor.filter?.match
  const line = wanted ? end.output.split('\n').find((l) => l.includes(wanted)) : undefined
  const matched = line !== undefined
  const happened =
    monitor.event === 'command.failed'
      ? end.failed && row.failures === 0
      : monitor.event === 'command.matched'
        ? matched && !row.matched
        : end.result !== undefined && row.resultHash !== null && end.result !== row.resultHash
  if (paused || happened)
    await deps.engine.raise([
      await occurrenceOf(deps.store, monitor, row, {
        key: `${paused ? PAUSED_OCCURRENCE : ''}run:${run!.id}`,
        at: new Date(endedAt).toISOString(),
        facts: {
          outcome: end.outcome,
          output: quotable(line ?? lastLine(end.output)),
          ...(paused ? { paused: String(failures) } : {}),
        },
      }),
    ])
  return {
    row: {
      ...next,
      // Turned on again, it starts anew.
      ...(paused ? FROM_NOW : { failures, matched, resultHash: end.result ?? row.resultHash }),
      outcome: end.outcome,
      output: end.output,
      ranAt: new Date(endedAt).toISOString(),
    },
    paused,
  }
}

async function occurrenceOf(
  store: SessionStore,
  monitor: Subscription,
  row: MonitorCommandRow,
  said: Pick<MonitorOccurrence, 'key' | 'at'> & { readonly facts: Partial<MonitorFacts> },
): Promise<MonitorOccurrence> {
  const machine = (await store.machines.getMachine(row.machineId))?.name ?? row.machineId
  return {
    event: monitor.event,
    key: said.key,
    at: said.at,
    monitorId: monitor.id,
    ownerUserId: row.userId,
    facts: { ...said.facts, name: `"${quotable(row.command, 50)}" on ${quotable(machine, 30)}` },
  }
}

const lastLine = (output: string): string => output.trimEnd().split('\n').at(-1) ?? ''

/** Another's words for inside double quotes: one line, nothing hidden, no quote that ends them. */
const quotable = (text: string, max = 110): string =>
  monitorLine(spellOutUnseen(monitorLine(text, max)).replaceAll('"', "'"), max)

/**
 * The person approved a request ({@link commandStep} filed it): exactly this content is allowed, for
 * them, and their monitors of it start. Called only by the approval broker, after the decision.
 */
export async function approveMonitorCommand(
  store: SessionStore,
  op: Extract<ApprovalOp, { kind: 'monitor-command' }>,
  now: number,
): Promise<string> {
  const { userId, machineId, folder, command, everyMs } = op
  const content = { machineId, folder, command, everyMs }
  const hash = contentHash(content)
  await store.transact(async () => {
    await store.monitorCommands.approve(userId, { ...content, hash }, new Date(now).toISOString())
    for (const id of await store.monitorCommands.monitorsOf(userId, hash))
      await scheduleCommand(store, id)
  })
  return 'the monitor may run this command'
}

/**
 * The person takes back what they approved for one of their monitors. Their approval of its content
 * goes, and every monitor of theirs that lives by it is paused and its run stopped, all in the
 * caller's transaction; answers those monitors. Turned on again, a monitor asks again. What the
 * stopped run printed is dropped.
 */
export async function revokeMonitorCommand(
  deps: Pick<CommandStepDeps, 'store' | 'pause'> & { readonly now: number },
  person: UserId,
  monitorId: string,
): Promise<string[]> {
  const asked = await deps.store.monitorCommands.get(monitorId)
  if (asked?.userId !== person) return refuse('this monitor runs no command you approved')
  return (
    (await withdrawMonitorCommand(deps, person, contentHash(asked))) ??
    refuse('there is no approval to revoke: this command is not approved')
  )
}

/** The same by content, also when no monitor of it is left; `undefined`: it is not approved. */
export async function withdrawMonitorCommand(
  { store, now, pause }: Pick<CommandStepDeps, 'store' | 'pause'> & { readonly now: number },
  person: UserId,
  hash: string,
): Promise<string[] | undefined> {
  if (!(await store.monitorCommands.revoke(person, hash))) return undefined
  const ids = await store.monitorCommands.monitorsOf(person, hash)
  for (const id of ids) {
    const row = (await store.monitorCommands.get(id))!
    if (row.commandId !== null) await cancelMachineCommand(store, row.commandId, { now })
    await store.monitorCommands.save(id, {
      ...row,
      ...FROM_NOW,
      requestId: null,
      commandId: null,
      nextAt: row.commandId === null ? row.nextAt : now + row.everyMs,
    })
    await pause(id)
  }
  return ids
}

/** What the person approved, newest first, and how many of their monitors live by each. */
export async function approvedCommandsOf(store: SessionStore, person: UserId) {
  // Sorted here: the key's index reads one person's few approvals in the order of their content.
  const approvals = (await store.monitorCommands.approvalsOf(person)).sort((a, b) =>
    b.approvedAt.localeCompare(a.approvedAt),
  )
  const counts = await store.monitorCommands.countsByContent(person)
  const names = new Map((await store.machines.listMachines()).map((m) => [m.id, m.name]))
  return approvals.map(({ machineId, ...approval }) => ({
    ...approval,
    machineId,
    machineName: names.get(machineId) ?? machineId,
    monitors: counts.get(approval.hash) ?? 0,
  }))
}

/** What `podium monitor show` says of a command monitor. */
export async function commandStateOf(store: SessionStore, monitorId: string) {
  const row = await store.monitorCommands.get(monitorId)
  if (!row) return undefined
  const approved = await isApproved(store, row)
  const request =
    approved || row.requestId === null ? undefined : await store.effects.get(row.requestId)
  return {
    machineId: row.machineId,
    machineName: (await store.machines.getMachine(row.machineId))?.name ?? row.machineId,
    folder: row.folder,
    command: row.command,
    everyMs: row.everyMs,
    approval: approved
      ? ('approved' as const)
      : request?.decision === 'deny'
        ? ('refused' as const)
        : ('waiting' as const),
    ...(row.outcome === null ? {} : { outcome: row.outcome }),
    ...(row.ranAt === null ? {} : { ranAt: row.ranAt }),
    ...(row.output ? { output: row.output } : {}),
  }
}
