/**
 * PUTTING FILES BACK IS THE MACHINE COMMAND `checkpoint.restore` (POD-17): to a checkpoint the
 * machine took at a turn's start or end, or to the last commit ("discard").
 *
 * A person asks for it with `effects.create` on the machine. The server checks, from rows, that
 * they may use the machine and that the folder belongs to a repository registered on it; the
 * machine decides the rest at the moment it runs (`apps/daemon/src/checkpoints/`): an agent
 * mid-turn, a shared checkout, an unfinished merge.
 *
 * - ORDER: the partition is the folder, so two restores of one folder run in the order asked.
 * - TIME: one that could not be handed over within a minute expires; the files have moved on.
 * - THE AGENTS ARE TOLD. The transaction that ends the command saves a system message to every
 *   agent session of the folder, naming the files. It is an ordinary message, so it reaches every
 *   harness alike: a running agent at its next turn boundary, a parked one when it runs next; none
 *   is started for it. The conversation itself is not changed.
 * - THE FEED shows what was asked for and which files changed, never the folder.
 */
import { createHash } from 'node:crypto'
import {
  asMachineId,
  asSessionId,
  type EffectTarget,
  isMachinePathWithinRoot,
  type MachineId,
  machinePathKey,
  machinePathsEqual,
  type SessionId,
} from '@podium/model'
import {
  CHECKPOINT_PATHS_MAX,
  CheckpointId,
  CheckpointRestoreCommandBody,
  CheckpointRestoreCommandResult,
  type SyncSubmitRefusal,
} from '@podium/protocol'
import {
  CHECKPOINT_RESTORE_KIND,
  checkpointRestoreStatus,
  commandReasonText,
} from '@podium/protocol/command-status'
import { z } from 'zod'
import { privateResourceAccess } from '../../private-resources'
import type { SessionStore } from '../../store'
import { saveSystemSessionNotice } from '../../system-notices'
import { presentRows } from '../live-readings/session-now'
import { defineCommandKind, type RequestedCommand } from '../machine-commands'
import type { RecordEndAmend } from '../machine-commands/command-status'
import type { CommandEndedContext, MachineCommandView } from '../machine-commands/kinds'
import { NO_TARGET } from '../sync-write/registry'
import { registeredCheckout } from './registered-checkout'

export const CHECKPOINT_RESTORE_START_BY_MS = 60_000
/** The sender the agents see. */
export const CHECKPOINT_SENDER = 'checkpoints'
/** The most sessions one restore tells, the latest active first. */
const TOLD_MAX = 50

export const CheckpointRestoreInput = z
  .object({
    root: z.string().min(1).max(4096),
    checkpoint: CheckpointId.optional(),
    paths: z.array(z.string().min(1).max(4096)).min(1).max(CHECKPOINT_PATHS_MAX).optional(),
    whileWorking: z.literal(true).optional(),
  })
  .refine((input) => input.checkpoint !== undefined || input.paths !== undefined, {
    message: 'name a checkpoint, or the files to discard',
  })
export type CheckpointRestoreInput = z.infer<typeof CheckpointRestoreInput>

/** The partition of a folder's restores. */
export function checkpointPartition(machineId: MachineId, root: string): string {
  const path = machinePathKey(root)
  const key = `checkpoint:${machineId}:${path}`
  return key.length <= 512
    ? key
    : `checkpoint:${machineId}:#${createHash('sha256').update(path).digest('hex')}`
}

defineCommandKind<CheckpointRestoreCommandBody>({
  kind: CHECKPOINT_RESTORE_KIND,
  schema: CheckpointRestoreCommandBody,
  recheck: true,
  status: {
    view: checkpointRestoreStatus,
    about: (_body, machineId): EffectTarget => ({ kind: 'machine', id: machineId }),
    ended: tellAgents,
    request: {
      input: CheckpointRestoreInput,
      allowed: async (target, principal, context) => {
        if (target.kind !== 'machine') return undefined
        const access = privateResourceAccess(
          {
            sessionOwnerUserId: async (id) =>
              (await context.store.sessions.getSession(id))?.ownerUserId,
            machines: context.services.machines,
          },
          principal,
        )
        return (await access.mayReadMachineFiles(asMachineId(target.id))) ? NO_TARGET : undefined
      },
      build: async (
        input: CheckpointRestoreInput,
        target,
        _principal,
        context,
      ): Promise<RequestedCommand<CheckpointRestoreCommandBody> | SyncSubmitRefusal> => {
        if (target.kind !== 'machine') return { kind: 'invalid', details: ['target'] }
        const machineId = asMachineId(target.id)
        const known = await registeredCheckout(context.store, machineId, input.root)
        if (!known) {
          return {
            kind: 'conflict',
            message: commandReasonText(checkpointRestoreStatus, 'refused') ?? 'refused',
          }
        }
        const { root, ...rest } = input
        return {
          machineId,
          partition: checkpointPartition(machineId, root),
          body: { cwd: root, ...known, ...rest },
          startBy: context.now + CHECKPOINT_RESTORE_START_BY_MS,
        }
      },
    },
  },
})

/** The agent sessions that work in the checkout at `root`, and not in one inside it. */
async function sessionsIn(
  store: SessionStore,
  machineId: MachineId,
  roots: readonly string[],
): Promise<SessionId[]> {
  const inner = (await store.checkouts.ofMachine(machineId))
    .map((checkout) => checkout.path)
    .filter((path) => !roots.some((root) => machinePathsEqual(path, root)))
  const found = new Map<string, { id: SessionId; at: string }>()
  for (const root of roots) {
    const nested = inner.filter((path) => isMachinePathWithinRoot(root, path))
    for (const row of await presentRows(store, await store.sessions.sessionsUnderPath(root))) {
      if (
        row.machineId === machineId &&
        row.agentKind !== 'shell' &&
        row.status !== 'exited' &&
        !row.archived &&
        isMachinePathWithinRoot(root, row.cwd) &&
        !nested.some((path) => isMachinePathWithinRoot(path, row.cwd))
      )
        found.set(row.id, { id: asSessionId(row.id), at: row.activityAt })
    }
  }
  return [...found.values()]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, TOLD_MAX)
    .map((session) => session.id)
}

/** A file name as text for an agent: one with a line break in it cannot add lines of its own. */
const named = (path: string): string =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: exactly the characters to find.
  /[\u0000-\u001f\u007f\u2028\u2029]/.test(path) ? JSON.stringify(path) : path

/** What the agents are told; undefined when no file changed. */
export function restoreNotice(
  command: Pick<MachineCommandView, 'state' | 'reason'>,
  body: CheckpointRestoreCommandBody,
  result: CheckpointRestoreCommandResult,
): string | undefined {
  const folder = named(result.root ?? body.cwd)
  const readAgain =
    'What you remember of these files may be out of date: read them again before you use or change them. Do not put the old content back unless you are asked to. No reply is needed.'
  if (command.state === 'succeeded') {
    if (!result.total) return undefined
    const files = result.files ?? []
    const more = result.total - files.length
    const what = body.checkpoint
      ? `A person restored files in ${folder} to the checkpoint of ${result.at ?? body.checkpoint}.`
      : `A person discarded the uncommitted changes of files in ${folder}; they are as in the last commit.`
    return [
      `${what} The conversation was not changed.`,
      '',
      'Files changed, deleted or brought back:',
      ...files.map((path) => `- ${named(path)}`),
      ...(more > 0 ? [`- and ${more} more`] : []),
      '',
      readAgain,
    ].join('\n')
  }
  // It began, and how far it came is not known.
  if (command.reason === 'git-failed' || command.reason === 'check-files') {
    return `A person began to restore files in ${folder}, and it did not finish. Some files may have changed. ${readAgain}`
  }
  return undefined
}

/** The end of a restore: tell the agents, and keep the folder off the record. */
async function tellAgents(
  command: MachineCommandView,
  { store, ledger }: CommandEndedContext,
): Promise<RecordEndAmend | undefined> {
  const body = CheckpointRestoreCommandBody.safeParse(command.body)
  if (!body.success) return undefined
  const parsed = CheckpointRestoreCommandResult.safeParse(command.result ?? {})
  const result = parsed.success ? parsed.data : {}
  const text = restoreNotice(command, body.data, result)
  if (text !== undefined) {
    // The machine answers the real path; a session's row may spell it through a link.
    const roots = [
      ...new Set([result.root, body.data.worktreeRoot ?? body.data.cwd].filter((r) => !!r)),
    ] as string[]
    const told = await sessionsIn(store, command.machineId, roots)
    for (const sessionId of told) {
      await saveSystemSessionNotice(
        store,
        ledger.writes.system('messages.server'),
        CHECKPOINT_SENDER,
        sessionId,
        text,
      )
    }
    // Handed on now: a saved notice has no attempt of its own, and the job's safety net is 30
    // seconds away. A prompt the person sends before then would reach the agent first.
    await store.messages.scheduleDelivery(
      told.map((id) => ({ kind: 'session' as const, id })),
      { delayMs: 0 },
    )
  }
  if (!parsed.success || result.root === undefined) return undefined
  const { root: _root, ...shown } = result
  return { state: command.state, reason: command.reason, result: shown }
}
