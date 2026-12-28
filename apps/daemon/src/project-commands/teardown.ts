/**
 * A PROJECT'S TEARDOWN BEFORE ITS WORKTREE IS REMOVED (POD-18). It is asked for only once every
 * check of the removal passed, with no lock held, and the removal checks everything again after
 * it. Whatever happens here the removal goes on: a teardown that is not approved, does not read,
 * fails or runs out of time is reported and never keeps a worktree.
 */
import { stat } from 'node:fs/promises'
import type { ProjectCommandsGrant } from '@podium/protocol'
import { changedScriptLines } from '@podium/protocol/command-status'
import type { WorktreeTeardownReport } from '@podium/protocol/daemon'
import { cutGitOutput } from '../git/output'
import { copiedSecrets, withoutSecrets } from './copy'
import { linesHere, resolveProjectCommands } from './definition'
import { runLines } from './run-lines'

const OUTPUT_KEEP_BYTES = 2_000

export interface TeardownInput {
  readonly repoPath: string
  readonly worktreePath: string
  readonly grant: ProjectCommandsGrant
  readonly signal: AbortSignal
  env(folders: { repoPath: string; worktreePath: string }): Promise<NodeJS.ProcessEnv>
}

/** `undefined`: the project has no teardown here, or the removal was cancelled meanwhile. */
export async function runTeardown(
  input: TeardownInput,
): Promise<WorktreeTeardownReport | undefined> {
  const { worktreePath, grant, signal } = input
  try {
    if (!(await stat(worktreePath).catch(() => undefined))?.isDirectory()) return undefined
    const resolved = await resolveProjectCommands({ worktreePath, grant })
    if (resolved.state === 'none') return undefined
    if (resolved.state === 'invalid') return { state: 'invalid', output: resolved.error }
    const { commands } =
      resolved.state === 'approved' ? resolved : { commands: resolved.review.commands }
    const lines = linesHere(commands.teardown)
    if (lines.length === 0) return undefined
    if (resolved.state !== 'approved') {
      const changed = changedScriptLines(resolved.review)
      return {
        state: 'not-approved',
        ...(changed.length
          ? {
              output: ['Different since you allowed them:', ...changed]
                .join('\n')
                .slice(0, OUTPUT_KEEP_BYTES),
            }
          : {}),
      }
    }
    const ran = await runLines({
      lines,
      cwd: worktreePath,
      env: await input.env(input),
      timeoutMs: commands.teardownTimeoutSeconds * 1000,
      signal,
    })
    if (ran.state === 'cancelled') return undefined
    if (ran.state === 'done') return { state: 'done' }
    const secrets = await copiedSecrets(
      worktreePath,
      commands.copy.map((path) => ({ path, state: 'kept' as const })),
    )
    return {
      state: ran.state,
      command: ran.line.slice(0, 2000),
      output: cutGitOutput(withoutSecrets(ran.output, secrets), OUTPUT_KEEP_BYTES).output,
    }
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    return { state: 'failed', output: text.slice(0, OUTPUT_KEEP_BYTES) }
  }
}
