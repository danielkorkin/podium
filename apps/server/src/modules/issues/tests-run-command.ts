/**
 * A TASK'S TESTS ARE RUN BY ONE MACHINE COMMAND (POD-13), asked for by a person or an agent
 * (`effects.create`, the task's Run tests, `podium issue test`). The machine reads the project's
 * test command, runs it only when the person it runs for approved exactly it, and reports what it
 * saw (`apps/daemon/src/runtime/tests-run-command.ts`). Nothing starts one by itself.
 *
 * - `approve` names the hash the person was shown (`./project-approval.ts`). Anyone who may edit
 *   the issue may run without it, since only approved content runs.
 * - WHOSE APPROVALS: those of the person who asks, and for an agent of its person; the record says
 *   that an agent asked.
 * - NOTHING ELSE WRITES A RESULT: the request takes no other field, and no client command names the
 *   record (`issueTestState` is "never" in `packages/commands/src/records/kinds.ts`).
 * - THE RESULT is stored on the issue in the transaction that ends the command
 *   (`./test-state.ts`). A command that ran no tests leaves the last result as it was.
 * - Partition: the worktree's, so a run never overlaps a setup or a removal. A removal cancels an
 *   open run first (`cancelWorktreeRuns`). One run of a worktree at a time.
 */
import { asIssueId, type EffectTarget, type IssueId } from '@podium/model'
import { ApprovalHash, type SyncSubmitRefusal } from '@podium/protocol'
import { testsRunStatus } from '@podium/protocol/command-status'
import { TestsRunCommandBody, TestsRunCommandResult } from '@podium/protocol/daemon'
import { z } from 'zod'
import { type CommandPrincipal, onBehalfOfUser } from '../../command-principal'
import {
  type CommandBuildContext,
  defineCommandKind,
  type RequestedCommand,
} from '../machine-commands'
import type { IssueCaller } from './command-ctx'
import { approveShownCommands } from './project-approval'
import { type AnyIssueCommandDef, issueRegistry } from './registry'
import { issueTarget } from './sync-write'
import { saveTestRun } from './test-state'
import { worktreeMachineUseRefusal } from './worktree-access'
import { worktreePartition } from './worktree-partition'

export const TESTS_RUN_KIND = 'tests.run' as const

const RequestInput = z.object({ approve: ApprovalHash.optional() }).strict()

const editDef = (): AnyIssueCommandDef => {
  const def = (issueRegistry.defs as Record<string, AnyIssueCommandDef>).update
  if (def === undefined) throw new Error('tests run: no issue command named update')
  return def
}

/** A session's own capability asked, for its person. */
const byAgent = (principal: CommandPrincipal): boolean =>
  principal.kind === 'user' && principal.capability.actorSessionId !== undefined

const conflict = (message: string): SyncSubmitRefusal => ({ kind: 'conflict', message })

async function buildRequest(
  input: z.infer<typeof RequestInput>,
  target: EffectTarget,
  principal: CommandPrincipal,
  { store, now }: CommandBuildContext,
): Promise<RequestedCommand<TestsRunCommandBody> | SyncSubmitRefusal> {
  const issue = await store.issues.getIssue(target.id as IssueId)
  if (!issue || issue.deletedAt) return { kind: 'target-not-found', message: 'unknown issue' }
  const { repoId, worktreePath, machineId } = issue
  if (!worktreePath || !machineId) return conflict('The issue has no worktree to test.')
  if (issue.worktreePendingSince) return conflict('The worktree is still being made.')
  if (!repoId) return conflict('The issue’s repository has no identity in Podium yet.')
  const access = await worktreeMachineUseRefusal(store, machineId, principal)
  if (access) return access
  const person = onBehalfOfUser(principal)
  if (person === null) return { kind: 'unauthorized', message: 'Tests run for a person.' }
  const partition = worktreePartition(worktreePath)
  if (await store.machineCommands.openOfKindInPartition(partition, TESTS_RUN_KIND)) {
    return conflict('The tests are already running, or waiting to run.')
  }
  if (input.approve !== undefined) {
    const refusal = await approveShownCommands(
      store,
      principal,
      { id: issue.id, repoId },
      input.approve,
      now,
    )
    if (refusal) return refusal
  }
  const wrote = (await store.issues.tests.get(issue.id))?.run?.wrote
  return {
    machineId,
    partition,
    body: {
      issueId: issue.id,
      repoPath: issue.repoPath,
      worktreePath,
      grant: await store.projectCommands.grant(person, repoId),
      ...(byAgent(principal) ? { byAgent: true as const } : {}),
      ...(wrote?.length ? { wrote } : {}),
    },
  }
}

defineCommandKind<TestsRunCommandBody>({
  kind: TESTS_RUN_KIND,
  schema: TestsRunCommandBody,
  recheck: 'use',
  status: {
    view: testsRunStatus,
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
        await buildRequest(input, target, principal, context),
    },
    ended: async (command, ctx) => {
      const body = TestsRunCommandBody.safeParse(command.body)
      const result = TestsRunCommandResult.safeParse(command.result)
      if (!body.success || !result.success || !result.data.run) return undefined
      const { byAgent: _said, ...ran } = result.data.run
      const run = { ...ran, ...(body.data.byAgent ? { byAgent: true } : {}) }
      const issue = await ctx.store.issues.getIssue(asIssueId(body.data.issueId))
      if (!issue || issue.deletedAt) return undefined
      await ctx.ledger.writes.system('issues.server').commit({
        write: async (scope) =>
          await saveTestRun(ctx.store, scope, issue.id, run, new Date().toISOString()),
      })
      return undefined
    },
  },
})
