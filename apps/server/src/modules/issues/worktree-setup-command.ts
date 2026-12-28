/**
 * A NEW WORKTREE'S SETUP IS ONE MACHINE COMMAND (POD-18): the project's listed files copied from
 * the main checkout, then its setup commands (`apps/daemon/src/runtime/worktree-setup-command.ts`).
 * The machine reads the project's file and decides; the server only tells it what the person
 * approved and their overrides.
 *
 * WHOSE: the person the start is for. Their approvals decide, and nobody else's.
 *
 * WHEN THE SERVER ASKS:
 * - `planSetupBeforeRun`: with an issue's first run in a worktree it did not have, for a person
 *   who approved this project's commands before. It is stored just before the run, makes the
 *   worktree, and the run waits for it on the machine. THE FIRST TURN WAITS ONLY HERE: an agent
 *   started unattended never waits for a person.
 * - `setupMadeWorktree`: the end of a run or a `worktree.ensure` that made a worktree of a project
 *   with a command file (or of a person with overrides). Nobody waits: with nothing approved it
 *   ends `needs-approval` and the task shows it.
 * A worktree that was adopted gets neither.
 *
 * A PERSON'S CANCEL STAYS: a run whose planned setup was cancelled makes the worktree itself, and
 * its end asks for no second setup; the task offers Retry. One refused at its creation, or that
 * could not make the worktree, may still get the second. A run that ends without the worktree (its
 * start was cancelled) cancels its planned setup (`cancelSetupOfRun`). The next start finds the
 * folder there, so its plan says `unfinished` and the setup runs in it.
 *
 * WHEN A PERSON ASKS (`effects.create`, the task's Review and Retry): in the worktree the issue
 * has. `approve` names the hash the person was shown. ONLY A SIGNED-IN PERSON'S OWN REQUEST
 * APPROVES: an agent's principal, a session's capability and support are refused, and the hash must
 * be one a setup of this issue reported. A retry without `approve` may come from anyone who may
 * edit the issue, since only approved content runs.
 *
 * - Partition: the worktree's, so a setup and a removal never overlap. A removal cancels an open
 *   setup first (`cancelWorktreeSetups`).
 * - Ids: one automatic setup per run (`plannedSetupId`), and one per end that made a
 *   worktree (`madeSetupId`).
 */
import { createHash } from 'node:crypto'
import type { EffectTarget, IssueId, MachineId, RepoId, UserId } from '@podium/model'
import {
  ApprovalHash,
  definitionContent,
  type ProjectCommandsGrant,
  type ProjectCommandsReview,
  type SyncSubmitRefusal,
} from '@podium/protocol'
import { madeSetupId, plannedSetupId, worktreeSetupStatus } from '@podium/protocol/command-status'
import {
  type SessionRunCommandBody,
  WorktreeSetupCommandBody,
  WorktreeSetupCommandResult,
} from '@podium/protocol/daemon'
import { z } from 'zod'
import { type CommandPrincipal, onBehalfOfUser } from '../../command-principal'
import type { SessionStore } from '../../store'
import {
  type CommandRequestContext,
  cancelMachineCommand,
  commandIdOfEffect,
  createMachineCommand,
  defineCommandKind,
  getMachineCommand,
  MachineCommandRefusedError,
  type RequestedCommand,
} from '../machine-commands'
import type { IssueCaller } from './command-ctx'
import { type AnyIssueCommandDef, issueRegistry } from './registry'
import { issueTarget } from './sync-write'
import { worktreeMachineUseRefusal } from './worktree-access'
import { worktreePartition } from './worktree-partition'

export const WORKTREE_SETUP_KIND = 'worktree.setup' as const

/** The records of an issue looked through for the hash a person approves. */
const RECORDS_LOOKED_AT = 50

const RequestInput = z.object({ approve: ApprovalHash.optional() }).strict()

/** The person signed in themselves; an agent, a session's capability and support are not. */
function signedInPerson(principal: CommandPrincipal): UserId | undefined {
  if (principal.kind !== 'user' || principal.support) return undefined
  if (principal.capability.actorSessionId !== undefined) return undefined
  return principal.user
}

const editDef = (): AnyIssueCommandDef => {
  const def = (issueRegistry.defs as Record<string, AnyIssueCommandDef>).update
  if (def === undefined) throw new Error('worktree setup: no issue command named update')
  return def
}

/** The grant of the person a removal is for: who asked, else the issue's owner. */
export async function teardownGrant(
  store: SessionStore,
  issue: { readonly repoId?: RepoId | null; readonly ownerUserId?: UserId },
  onBehalfOf: UserId | null | undefined,
): Promise<ProjectCommandsGrant | undefined> {
  const person = onBehalfOf ?? issue.ownerUserId
  return person && issue.repoId
    ? await store.projectCommands.grant(person, issue.repoId)
    : undefined
}

/** The review with this hash that a setup of the issue reported. */
async function reviewed(
  store: SessionStore,
  issueId: string,
  hash: string,
): Promise<ProjectCommandsReview | undefined> {
  const records = await store.effects.listCommandRecords(
    { target: { kind: 'issue', id: issueId } },
    RECORDS_LOOKED_AT,
  )
  for (const record of records) {
    if (record.kind !== WORKTREE_SETUP_KIND) continue
    const result = WorktreeSetupCommandResult.safeParse(record.result)
    if (result.success && result.data.review?.hash === hash) return result.data.review
  }
  return undefined
}

const conflict = (message: string): SyncSubmitRefusal => ({ kind: 'conflict', message })

async function buildRequest(
  input: z.infer<typeof RequestInput>,
  target: EffectTarget,
  principal: CommandPrincipal,
  context: CommandRequestContext,
  now: number,
): Promise<RequestedCommand<WorktreeSetupCommandBody> | SyncSubmitRefusal> {
  const { store } = context
  const issue = await store.issues.getIssue(target.id as IssueId)
  if (!issue || issue.deletedAt) return { kind: 'target-not-found', message: 'unknown issue' }
  if (!issue.worktreePath || !issue.machineId) return conflict('The issue has no worktree.')
  if (issue.worktreePendingSince) return conflict('The worktree is still being made.')
  if (!issue.repoId) return conflict('The issue’s repository has no identity in Podium yet.')
  const access = await worktreeMachineUseRefusal(store, issue.machineId, principal)
  if (access) return access
  const person = onBehalfOfUser(principal)
  if (person === null) return { kind: 'unauthorized', message: 'Setup runs for a person.' }
  if (input.approve !== undefined) {
    const approver = signedInPerson(principal)
    if (approver === undefined) {
      return {
        kind: 'unauthorized',
        message: 'Only a person can approve a project’s commands, signed in as themselves.',
      }
    }
    const review = await reviewed(store, issue.id, input.approve)
    if (!review) {
      return conflict('These commands have changed since. Review them again.')
    }
    await store.projectCommands.approve(
      approver,
      issue.repoId,
      input.approve,
      new Date(now).toISOString(),
      {
        definition: createHash('sha256').update(definitionContent(review.commands)).digest('hex'),
        scripts: review.scripts,
      },
    )
  }
  return {
    machineId: issue.machineId,
    partition: worktreePartition(issue.worktreePath),
    body: {
      issueId: issue.id,
      repoPath: issue.repoPath,
      worktreePath: issue.worktreePath,
      grant: await store.projectCommands.grant(person, issue.repoId),
    },
  }
}

defineCommandKind<WorktreeSetupCommandBody>({
  kind: WORKTREE_SETUP_KIND,
  schema: WorktreeSetupCommandBody,
  recheck: 'use',
  status: {
    view: worktreeSetupStatus,
    about: (body): EffectTarget => ({ kind: 'issue', id: body.issueId }),
    supersede: true,
    request: {
      input: RequestInput,
      allowed: async (target, principal, context) => {
        if (target.kind !== 'issue' || principal.kind === 'system') return undefined
        return await issueTarget(context.services, editDef(), { id: target.id }, {
          capability: principal.capability,
          principal,
        } satisfies IssueCaller)
      },
      build: async (input, target, principal, context) =>
        await buildRequest(input, target, principal, context, context.now),
    },
  },
})

interface AutomaticSetup {
  readonly effectId: string
  readonly machineId: MachineId
  readonly person: UserId
  readonly body: WorktreeSetupCommandBody
}

/** A refused setup (a full backlog, a machine that is gone) never refuses what asked for it. */
async function createSetup(store: SessionStore, input: AutomaticSetup): Promise<void> {
  try {
    await createMachineCommand(store, {
      effectId: input.effectId,
      machineId: input.machineId,
      kind: WORKTREE_SETUP_KIND,
      partition: worktreePartition(input.body.worktreePath),
      body: input.body,
      onBehalfOf: input.person,
    })
  } catch (error) {
    if (!(error instanceof MachineCommandRefusedError)) throw error
  }
}

/** The issue's last setup began in the worktree at `path` and did not finish. */
async function leftUnfinished(
  store: SessionStore,
  issueId: string,
  path: string,
): Promise<boolean> {
  const records = await store.effects.listCommandRecords(
    { target: { kind: 'issue', id: issueId } },
    RECORDS_LOOKED_AT,
  )
  const last = records.find((record) => record.kind === WORKTREE_SETUP_KIND)
  if (!last || last.startedAt === undefined || last.status === 'succeeded') return false
  const command = await getMachineCommand(store, commandIdOfEffect(last.id))
  const body = WorktreeSetupCommandBody.safeParse(command?.body)
  return body.success && body.data.worktreePath === path
}

/** Before an issue's first run, in its transaction: the setup that run waits for, if any. */
export async function planSetupBeforeRun(
  store: SessionStore,
  input: {
    readonly machineId: MachineId
    readonly runId: string
    readonly run: SessionRunCommandBody
    readonly person: UserId | undefined
  },
): Promise<void> {
  const { run, person } = input
  const plan = run.wish.firstStart?.workFolder
  const write = run.wish.issueWorktree
  if (!plan || !person || !write || write.before.worktreePath !== null) return
  const issue = await store.issues.getIssue(plan.issueId as IssueId)
  if (!issue?.repoId) return
  const grant = await store.projectCommands.grant(person, issue.repoId)
  if (grant.approved.length === 0) return
  await createSetup(store, {
    effectId: plannedSetupId(input.runId),
    machineId: input.machineId,
    person,
    body: {
      issueId: plan.issueId,
      repoPath: plan.repoPath,
      worktreePath: plan.path,
      plan,
      ...((await leftUnfinished(store, plan.issueId, plan.path)) ? { unfinished: true } : {}),
      grant,
    },
  })
}

/** At the end of a command that made an issue's worktree: ask for its setup. */
export async function setupMadeWorktree(
  store: SessionStore,
  input: {
    readonly madeBy: string
    readonly machineId: MachineId
    readonly issueId: string
    readonly path: string
    readonly person: UserId | null | undefined
    readonly projectFile: boolean
  },
): Promise<void> {
  const planned = await getMachineCommand(store, commandIdOfEffect(plannedSetupId(input.madeBy)))
  if (planned && (planned.state === 'cancelled' || planned.cancelRequested)) return
  const issue = await store.issues.getIssue(input.issueId as IssueId)
  const person = input.person ?? issue?.ownerUserId
  if (!issue || issue.deletedAt || !issue.repoId || !person) return
  const grant = await store.projectCommands.grant(person, issue.repoId)
  if (!input.projectFile && !grant.overrides) return
  await createSetup(store, {
    effectId: madeSetupId(input.madeBy),
    machineId: input.machineId,
    person,
    body: {
      issueId: issue.id,
      repoPath: issue.repoPath,
      worktreePath: input.path,
      grant,
    },
  })
}

/** At the end of a run that left its issue without the planned worktree: its setup stops. */
export async function cancelSetupOfRun(
  store: SessionStore,
  run: { readonly id: string; readonly issueId: string; readonly path: string },
): Promise<void> {
  const issue = await store.issues.getIssue(run.issueId as IssueId)
  if (issue && !issue.deletedAt && issue.worktreePath === run.path) return
  await cancelMachineCommand(store, commandIdOfEffect(plannedSetupId(run.id)))
}

/** A removal of the worktree is being asked for: an open setup of it stops first. */
export async function cancelWorktreeSetups(
  store: SessionStore,
  worktreePath: string,
): Promise<void> {
  const open = await store.machineCommands.openAllOfKindInPartition(
    worktreePartition(worktreePath),
    WORKTREE_SETUP_KIND,
  )
  for (const setup of open) await cancelMachineCommand(store, setup.id)
}
