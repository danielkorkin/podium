/**
 * A TASK'S TESTS ARE RUN BY ONE MACHINE COMMAND (POD-13): the project's test command, once the
 * person approved exactly it (`../project-commands/definition.ts`), in the task's worktree, and
 * then the result files the project declares.
 *
 * WHAT A RESULT MAY SAY. Only what this run showed: the exit code, and the files it wrote. With no
 * declared file the exit code alone decides, and there are no counts. A run that was stopped, ran
 * out of time, or left a declared file unwritten is `incomplete`, unless a test is known to have
 * failed.
 *
 * WHICH CODE IT WAS. The commit and the git tree of the files are taken just before the command
 * starts; the git state probe compares that tree later. Files that changed while the tests ran are
 * named, because the result then belongs to neither state for certain.
 *
 * Commands of one worktree run one at a time (the partition), so setup and a removal never overlap
 * a run. No lock is held while the tests run. AFTER A DAEMON RESTART it ends `interrupted` and is
 * not run again by itself.
 */
import { stat } from 'node:fs/promises'
import {
  type IssueTestIncompleteReason,
  type IssueTestRun,
  TEST_CHANGED_FILES_MAX,
} from '@podium/model'
import {
  TestsRunCommandBody,
  type TestsRunCommandResult,
  type TestsRunFailure,
} from '@podium/protocol/daemon'
import { checkoutOf, type FilesAtStart, filesAtStart } from '../checkpoints/store'
import { cutGitOutput } from '../git/output'
import { runGit } from '../git/run-git'
import type {
  CommandKindDefinition,
  CommandRunContext,
  CommandRunOutcome,
} from '../machine-commands/kinds'
import { copiedSecrets, withoutSecrets } from '../project-commands/copy'
import { linesHere, resolveProjectCommands } from '../project-commands/definition'
import { type RunLinesOutcome, runLines } from '../project-commands/run-lines'
import {
  fittingFailures,
  markResults,
  type ReadResults,
  readResults,
} from '../project-commands/test-results'

/** The project file has no field for it; a person can stop a run at any time. */
export const TESTS_TIMEOUT_MS = 60 * 60_000
const OUTPUT_KEEP_BYTES = 8 * 1024

export interface TestsRunCommandDeps {
  /** The environment of the project's commands. */
  env(folders: { repoPath: string; worktreePath: string }): Promise<NodeJS.ProcessEnv>
  readonly timeoutMs?: number
  readonly now?: () => number
}

const failed = (
  reason: TestsRunFailure,
  result: TestsRunCommandResult = {},
): CommandRunOutcome => ({
  state: 'failed',
  reason,
  result,
})

/** What a run comes to, from how its command ended and the files it wrote. */
export function testOutcome(
  ran: RunLinesOutcome,
  read: ReadResults,
): Pick<IssueTestRun, 'outcome' | 'incomplete'> {
  const incomplete: IssueTestIncompleteReason | undefined =
    ran.state === 'cancelled'
      ? 'stopped'
      : ran.state === 'timed-out'
        ? 'timed-out'
        : read.missing.length > 0
          ? 'results-missing'
          : undefined
  if ((read.counts?.failed ?? 0) > 0) {
    return { outcome: 'failed', ...(incomplete ? { incomplete } : {}) }
  }
  if (incomplete) return { outcome: 'incomplete', incomplete }
  // An empty or all-skipped report tested nothing, whatever the exit code says.
  if (read.counts?.passed === 0 && ran.state !== 'failed') {
    return { outcome: 'incomplete', incomplete: 'none-ran' }
  }
  // Every declared file is there with no failed test, and yet the command failed: a check that
  // reports to no file, or a runner that broke. Either way this is no pass.
  return { outcome: ran.state === 'failed' ? 'failed' : 'passed' }
}

export function testsRunCommand(
  deps: TestsRunCommandDeps,
): CommandKindDefinition<TestsRunCommandBody> {
  const now = deps.now ?? Date.now
  const iso = (): string => new Date(now()).toISOString()

  const run = async (
    body: TestsRunCommandBody,
    context: CommandRunContext,
  ): Promise<CommandRunOutcome> => {
    const { worktreePath, repoPath, grant } = body
    const { signal } = context
    if (signal.aborted) return { state: 'cancelled' }
    if (!(await stat(worktreePath).catch(() => undefined))?.isDirectory()) {
      return failed('no-worktree', { error: `${worktreePath} is not on this machine` })
    }
    const checkout = await checkoutOf(worktreePath)
    if (!checkout) return failed('no-worktree', { error: `${worktreePath} is not a git checkout` })
    const env = await deps.env({ repoPath, worktreePath })

    const first = await resolveProjectCommands({ worktreePath, grant })
    const results =
      first.state === 'approved' ? [...new Set(first.commands.test?.results ?? [])] : []
    let files: FilesAtStart | undefined
    try {
      if (first.state === 'approved') {
        context.progress('reading')
        files = await filesAtStart(checkout, { without: results, signal })
      }
      // The commit, and the tree it holds: the same tree as the files' means nothing uncommitted.
      const head = await runGit(['rev-parse', 'HEAD', 'HEAD^{tree}'], worktreePath)
      const marks = await markResults(worktreePath, results)
      if (signal.aborted) return { state: 'cancelled' }

      // READ AGAIN IMMEDIATELY BEFORE RUNNING: what runs is what was hashed a moment ago.
      const resolved = await resolveProjectCommands({ worktreePath, grant })
      if (resolved.state === 'none') return failed('no-tests')
      if (resolved.state === 'invalid') {
        return failed('invalid-file', { error: resolved.error.slice(0, 2000) })
      }
      const { commands } =
        resolved.state === 'approved' ? resolved : { commands: resolved.review.commands }
      const lines = linesHere(commands.test)
      // Before the approval: with no tests there is nothing to ask a person about.
      if (lines.length === 0) return failed('no-tests')
      if (resolved.state === 'needs-approval') {
        return failed('needs-approval', { review: resolved.review })
      }
      if (first.state !== 'approved' || first.review.hash !== resolved.review.hash) {
        return failed('not-run', { error: 'The project’s commands changed as the tests started.' })
      }

      context.progress('running')
      const startedAt = iso()
      const ran = await runLines({
        lines,
        cwd: worktreePath,
        env,
        timeoutMs: deps.timeoutMs ?? TESTS_TIMEOUT_MS,
        signal,
      })
      const endedAt = iso()
      const read = await readResults(worktreePath, marks)
      const changed = (await files?.changed().catch(() => undefined)) ?? []
      const secrets = await copiedSecrets(
        worktreePath,
        commands.copy.map((path) => ({ path, state: 'kept' as const })),
      )
      const clean = (text: string): string => withoutSecrets(text, secrets)
      const output = clean(ran.output).trimEnd()
      const [commit, committed] = head.ok ? head.stdout.trim().split('\n') : []
      const report: IssueTestRun = {
        id: context.commandId,
        ...testOutcome(ran, read),
        ...(read.counts ? { counts: read.counts } : {}),
        failures: fittingFailures(
          read.failures.map((failure) => ({
            name: clean(failure.name),
            ...(failure.suite ? { suite: clean(failure.suite) } : {}),
            ...(failure.message ? { message: clean(failure.message) } : {}),
          })),
        ),
        results,
        ...(read.missing.length ? { missing: [...read.missing] } : {}),
        ...(ran.state === 'failed' && ran.exitCode !== undefined ? { exitCode: ran.exitCode } : {}),
        ...(commit ? { commit } : {}),
        ...(files ? { tree: files.tree, uncommitted: files.tree !== committed } : {}),
        ...(changed.length ? { changed: changed.slice(0, TEST_CHANGED_FILES_MAX) } : {}),
        startedAt,
        endedAt,
      }
      const result: TestsRunCommandResult = {
        run: report,
        ...('line' in ran ? { command: ran.line.slice(0, 2000) } : {}),
        ...(output ? cutGitOutput(output, OUTPUT_KEEP_BYTES) : {}),
      }
      return { state: 'succeeded', result }
    } finally {
      await files?.done().catch(() => undefined)
    }
  }

  return {
    schema: TestsRunCommandBody,
    run: async (body, context) => {
      try {
        return await run(body, context)
      } catch (error) {
        if (context.signal.aborted) return { state: 'cancelled' }
        const text = error instanceof Error ? error.message : String(error)
        return failed('not-run', { error: text.slice(0, 2000) })
      }
    },
    onRestart: {
      check: async (_body, context) => ({
        state: 'succeeded',
        result: {
          run: {
            id: context.commandId,
            outcome: 'incomplete',
            incomplete: 'interrupted',
            failures: [],
            results: [],
            endedAt: iso(),
          },
        } satisfies TestsRunCommandResult,
      }),
    },
  }
}
