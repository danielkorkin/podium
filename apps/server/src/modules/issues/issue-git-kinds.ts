/**
 * The names of an issue's git actions, apart from the commands that define them
 * (`issue-git-commands.ts`): those import the issue registry, and the registry's own conflict
 * hand-over needs the names.
 */
import type { MachineCommandKind } from '@podium/protocol/daemon'

export type IssueGitAction = 'merge' | 'rebase' | 'pr'

/** The machine command (and effect record) kind of each git action. */
export const ISSUE_GIT_KIND = {
  merge: 'issue.merge',
  rebase: 'issue.rebase',
  pr: 'issue.pr',
} as const satisfies Readonly<Record<IssueGitAction, MachineCommandKind>>
