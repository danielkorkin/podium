/** What a person reads of a project's teardown beside a removed worktree (POD-18). */
import type { WorktreeTeardownReport } from '../messages/machine-commands'

const SAID: Readonly<Record<WorktreeTeardownReport['state'], string>> = {
  done: 'teardown ran',
  'not-approved': 'teardown was not run, its commands are not approved',
  invalid: 'teardown was not run, the project’s command file does not read',
  failed: 'teardown failed',
  'timed-out': 'teardown ran out of time and was stopped',
}

/** `line` with how the teardown went, when the project has one. */
export const withTeardown = (line: string, teardown: WorktreeTeardownReport | undefined): string =>
  teardown ? `${line}; ${SAID[teardown.state]}` : line

/** Whether a person should hear of the teardown although the worktree was removed. */
export const teardownFellShort = (teardown: WorktreeTeardownReport | undefined): boolean =>
  teardown !== undefined && teardown.state !== 'done'

/** The end of a teardown's output that did not go well. */
export const teardownDetail = (
  teardown: WorktreeTeardownReport | undefined,
): readonly string[] | undefined => {
  const lines = [
    ...(teardown?.command ? [`Teardown stopped at: ${teardown.command}`] : []),
    ...(teardown?.output
      ?.split('\n')
      .filter((line) => line.trim() !== '')
      .slice(-12) ?? []),
  ]
  return lines.length > 0 ? lines : undefined
}
